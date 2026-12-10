import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { getPersistentDataDir, getSupabaseAdminClient, withStoreMutex } from "../storage/persistentStore.ts";
import { getMimeTypeFor3DFormat } from "./meshValidation.ts";
import {
  ADI_ASTRA_3D_ENGINE_IDENTITY,
  type StoredThreeDModel,
  type ThreeDFileFormat,
  type ThreeDProjectRecord,
  type ThreeDSceneSettings,
} from "./types.ts";

const BUCKET_NAME = "adi-media";
const LOCAL_INDEX_FILENAME = "models_index.json";
const LOCAL_PROJECTS_FILENAME = "projects_index.json";

function getLocal3DRootDir(): string {
  return path.join(getPersistentDataDir(), "adi_3d_store");
}

let ephemeralThreeDSigningSecret: string | null = null;

export function getThreeDSigningSecret(): string {
  const configured = String(
    process.env.ADI_VAULT_SECRET ||
      process.env.OAUTH_STATE_SECRET ||
      process.env.CODEX_PREVIEW_SECRET ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      ""
  ).trim();
  if (configured) {
    return configured;
  }
  if (!ephemeralThreeDSigningSecret) {
    ephemeralThreeDSigningSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralThreeDSigningSecret;
}

export function create3DFileAccessToken(modelId: string, userId: string, ttlSeconds = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ id: modelId, uid: userId, exp }), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getThreeDSigningSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verify3DFileAccessToken(token: string): { modelId: string; userId: string } | null {
  try {
    const [payload, sig] = String(token || "").split(".");
    if (!payload || !sig) return null;
    const expected = crypto
      .createHmac("sha256", getThreeDSigningSecret())
      .update(payload)
      .digest("base64url");
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed?.id || !parsed?.uid || typeof parsed?.exp !== "number") return null;
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    return { modelId: String(parsed.id), userId: String(parsed.uid) };
  } catch {
    return null;
  }
}

export function isSupabase3DStorageConfigured(): boolean {
  return Boolean(getSupabaseAdminClient());
}

async function ensurePrivateBucketExists(admin: any): Promise<void> {
  try {
    const { data, error } = await admin.storage.getBucket(BUCKET_NAME);
    if (!error && data) return;
    await admin.storage.createBucket(BUCKET_NAME, {
      public: false,
      fileSizeLimit: 104857600,
    });
  } catch {
    // Non-fatal if bucket already exists
  }
}

function buildProtectedModelUrls(
  modelId: string,
  userId: string,
  format: ThreeDFileFormat,
  hasBlenderScript = false
): {
  modelUrl: string;
  downloadUrl: string;
  multiFormats: StoredThreeDModel["availableFormats"];
} {
  const token = create3DFileAccessToken(modelId, userId, 6 * 3600);
  const encodedId = encodeURIComponent(modelId);
  const encodedToken = encodeURIComponent(token);
  const baseDownload = `/api/3d/models/${encodedId}/file?access=${encodedToken}&download=1`;

  const multiFormats: StoredThreeDModel["availableFormats"] =
    format === "glb"
      ? {
          glb: `${baseDownload}&format=glb&ext=.glb`,
          gltf: `${baseDownload}&format=gltf&ext=.gltf`,
          obj: `${baseDownload}&format=obj&ext=.obj`,
          stl: `${baseDownload}&format=stl&ext=.stl`,
          ...(hasBlenderScript ? { bpy: `${baseDownload}&format=bpy&ext=.py` } : {}),
        }
      : {
          [format]: `${baseDownload}&ext=.${format}`,
          ...(hasBlenderScript ? { bpy: `${baseDownload}&format=bpy&ext=.py` } : {}),
        };

  return {
    modelUrl: `/api/3d/models/${encodedId}/file?access=${encodedToken}&ext=.${format}`,
    downloadUrl: `${baseDownload}&ext=.${format}`,
    multiFormats,
  };
}

export async function uploadReferenceImageToStorage(options: {
  userId: string;
  buffer: Buffer;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  extension: "jpg" | "png" | "webp";
}): Promise<{ storagePath: string; publicSignedUrl?: string; size: number }> {
  const admin = getSupabaseAdminClient();
  const fileId = crypto.randomUUID();
  const storagePath = `${options.userId}/3d-refs/${Date.now()}_${fileId}.${options.extension}`;

  if (admin) {
    await ensurePrivateBucketExists(admin);
    const { error } = await admin.storage.from(BUCKET_NAME).upload(storagePath, options.buffer, {
      contentType: options.mimeType,
      upsert: true,
    });
    if (!error) {
      const { data: signed } = await admin.storage.from(BUCKET_NAME).createSignedUrl(storagePath, 3600);
      return {
        storagePath,
        publicSignedUrl: signed?.signedUrl || undefined,
        size: options.buffer.length,
      };
    }
  }

  const localDir = path.join(getLocal3DRootDir(), "refs", options.userId.replace(/[^a-zA-Z0-9_-]/g, "_"));
  await fs.mkdir(localDir, { recursive: true });
  const localPath = path.join(localDir, `${fileId}.${options.extension}`);
  await fs.writeFile(localPath, options.buffer);
  return {
    storagePath: localPath,
    size: options.buffer.length,
  };
}

export async function uploadSourceMeshForEnhancement(options: {
  userId: string;
  buffer: Buffer;
  format: ThreeDFileFormat;
}): Promise<{ storagePath: string; signedUrl?: string; size: number }> {
  const admin = getSupabaseAdminClient();
  const fileId = crypto.randomUUID();
  const safeUid = options.userId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const storagePath = `${safeUid}/3d-enhance-inputs/${Date.now()}_${fileId}.${options.format}`;
  const mimeType = getMimeTypeFor3DFormat(options.format);

  if (admin) {
    await ensurePrivateBucketExists(admin);
    const { error } = await admin.storage.from(BUCKET_NAME).upload(storagePath, options.buffer, {
      contentType: mimeType,
      upsert: true,
    });
    if (error) {
      throw new Error(`Failed to upload source 3D mesh to Supabase Storage: ${error.message}`);
    }
    const { data: signed } = await admin.storage.from(BUCKET_NAME).createSignedUrl(storagePath, 3600);
    return {
      storagePath,
      signedUrl: signed?.signedUrl || undefined,
      size: options.buffer.length,
    };
  }

  return {
    storagePath,
    size: options.buffer.length,
  };
}

export async function getSignedMeshUrlForSavedModel(options: {
  modelId: string;
  userId: string;
}): Promise<{ signedUrl: string; title: string; format: ThreeDFileFormat; prompt: string } | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  let storagePath = "";
  let title = "3D Asset";
  let format: ThreeDFileFormat = "glb";
  let prompt = "";

  const { data: dedicated } = await admin
    .from("adi_3d_models")
    .select("storage_path, title, format, prompt")
    .eq("id", options.modelId)
    .eq("user_id", options.userId)
    .maybeSingle();

  if (dedicated?.storage_path) {
    storagePath = dedicated.storage_path;
    title = dedicated.title || title;
    format = (dedicated.format || "glb") as ThreeDFileFormat;
    prompt = dedicated.prompt || "";
  } else {
    const { data: media } = await admin
      .from("media_assets")
      .select("storage_path, metadata")
      .eq("id", options.modelId)
      .eq("user_id", options.userId)
      .maybeSingle();
    if (media?.storage_path) {
      storagePath = media.storage_path;
      title = media.metadata?.title || title;
      format = (media.metadata?.format || "glb") as ThreeDFileFormat;
      prompt = media.metadata?.prompt || "";
    }
  }

  if (!storagePath) return null;
  const { data: signed, error } = await admin.storage.from(BUCKET_NAME).createSignedUrl(storagePath, 3600);
  if (error || !signed?.signedUrl) return null;
  return {
    signedUrl: signed.signedUrl,
    title,
    format,
    prompt,
  };
}

async function readLocalModelsIndex(): Promise<StoredThreeDModel[]> {
  const indexFile = path.join(getLocal3DRootDir(), LOCAL_INDEX_FILENAME);
  try {
    const raw = await fs.readFile(indexFile, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeLocalModelsIndex(items: StoredThreeDModel[]): Promise<void> {
  const root = getLocal3DRootDir();
  await fs.mkdir(root, { recursive: true });
  const indexFile = path.join(root, LOCAL_INDEX_FILENAME);
  await fs.writeFile(indexFile, JSON.stringify(items.slice(0, 200), null, 2), "utf8");
}

/**
 * Persists a validated 3D mesh binary + metadata into private Supabase Storage & Postgres
 * (using dedicated adi_3d_models table with automatic fallback to media_assets),
 * or local persistent storage when Supabase service role credentials are not configured.
 */
export async function saveGenerated3DModel(options: {
  id?: string;
  userId: string;
  title: string;
  prompt: string;
  enhancedPrompt: string;
  provider: string;
  modelId: string;
  quality: StoredThreeDModel["quality"];
  mode: StoredThreeDModel["mode"];
  format: ThreeDFileFormat;
  meshBuffer: Buffer;
  thumbnailBuffer?: Buffer | null;
  vertexCount?: number;
  faceCount?: number;
  availableFormats?: StoredThreeDModel["availableFormats"];
  geminiSpec?: StoredThreeDModel["geminiSpec"];
  pipelineTelemetry?: StoredThreeDModel["pipelineTelemetry"];
  inspectionReport?: StoredThreeDModel["inspectionReport"];
  semanticValidation?: StoredThreeDModel["semanticValidation"];
  suggestedProviders?: StoredThreeDModel["suggestedProviders"];
  blenderScript?: string;
}): Promise<StoredThreeDModel> {
  const id = options.id || crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const safeUidFolder = options.userId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const storagePath = `${safeUidFolder}/3d-models/${id}.${options.format}`;
  const mimeType = getMimeTypeFor3DFormat(options.format);

  const admin = getSupabaseAdminClient();
  let thumbnailPath: string | undefined;
  let thumbnailUrl: string | undefined;
  let directSignedModelUrl = "";

  if (admin) {
    await ensurePrivateBucketExists(admin);
    const { error: uploadErr } = await admin.storage.from(BUCKET_NAME).upload(storagePath, options.meshBuffer, {
      contentType: mimeType,
      upsert: true,
    });
    if (uploadErr) {
      throw new Error(`Failed to persist 3D model binary to Supabase Storage: ${uploadErr.message}`);
    }

    const { data: signed } = await admin.storage.from(BUCKET_NAME).createSignedUrl(storagePath, 24 * 3600);
    if (signed?.signedUrl) {
      directSignedModelUrl = signed.signedUrl;
    }

    if (options.thumbnailBuffer && options.thumbnailBuffer.length > 0) {
      const thumbPath = `${safeUidFolder}/3d-models/${id}_thumb.png`;
      const { error: tErr } = await admin.storage.from(BUCKET_NAME).upload(thumbPath, options.thumbnailBuffer, {
        contentType: "image/png",
        upsert: true,
      });
      if (!tErr) {
        thumbnailPath = thumbPath;
        const { data: thumbSigned } = await admin.storage.from(BUCKET_NAME).createSignedUrl(thumbPath, 24 * 3600);
        thumbnailUrl = thumbSigned?.signedUrl || undefined;
      }
    }
  } else {
    const localModelDir = path.join(getLocal3DRootDir(), "binaries", safeUidFolder);
    await fs.mkdir(localModelDir, { recursive: true });
    await fs.writeFile(path.join(localModelDir, `${id}.${options.format}`), options.meshBuffer);
    if (options.thumbnailBuffer && options.thumbnailBuffer.length > 0) {
      await fs.writeFile(path.join(localModelDir, `${id}_thumb.png`), options.thumbnailBuffer);
      thumbnailPath = path.join(localModelDir, `${id}_thumb.png`);
    }
  }

  const protectedUrls = buildProtectedModelUrls(
    id,
    options.userId,
    options.format,
    Boolean(options.blenderScript)
  );
  const mergedAvailableFormats = {
    ...(options.availableFormats || {}),
    ...(protectedUrls.multiFormats || {}),
  };

  const record: StoredThreeDModel = {
    id,
    userId: options.userId,
    engineId: ADI_ASTRA_3D_ENGINE_IDENTITY.id,
    title: options.title,
    prompt: options.prompt,
    enhancedPrompt: options.enhancedPrompt,
    provider: options.provider,
    modelId: options.modelId,
    quality: options.quality,
    mode: options.mode,
    format: options.format,
    storagePath,
    modelUrl: protectedUrls.modelUrl,
    downloadUrl: protectedUrls.downloadUrl,
    thumbnailPath,
    thumbnailUrl,
    fileSize: options.meshBuffer.length,
    vertexCount: options.vertexCount,
    faceCount: options.faceCount ?? options.inspectionReport?.totalTriangles,
    availableFormats: mergedAvailableFormats,
    geminiSpec: options.geminiSpec || null,
    pipelineTelemetry: options.pipelineTelemetry || null,
    inspectionReport: options.inspectionReport || null,
    semanticValidation: options.semanticValidation || null,
    suggestedProviders: options.suggestedProviders || undefined,
    blenderScript: options.blenderScript,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (admin) {
    // 1. Try dedicated adi_3d_models table
    const { error: dedicatedErr } = await admin.from("adi_3d_models").upsert({
      id,
      user_id: options.userId,
      title: options.title,
      prompt: options.prompt,
      enhanced_prompt: options.enhancedPrompt,
      provider: options.provider,
      model_id: options.modelId,
      quality: options.quality,
      mode: options.mode,
      format: options.format,
      storage_path: storagePath,
      thumbnail_path: thumbnailPath || null,
      file_size: options.meshBuffer.length,
      vertex_count: options.vertexCount || null,
      face_count: record.faceCount || null,
      gemini_spec: options.geminiSpec || {},
      metadata: {
        availableFormats: mergedAvailableFormats,
        pipelineTelemetry: options.pipelineTelemetry || null,
        inspectionReport: options.inspectionReport || null,
        semanticValidation: options.semanticValidation || null,
        suggestedProviders: options.suggestedProviders || null,
        blenderScript: options.blenderScript || null,
      },
      created_at: nowIso,
      updated_at: nowIso,
    });

    if (dedicatedErr) {
      // 2. Graceful fallback to media_assets table (already provisioned in existing schema)
      const { error: mediaErr } = await admin.from("media_assets").insert({
        id,
        user_id: options.userId,
        storage_path: storagePath,
        public_url: directSignedModelUrl || protectedUrls.modelUrl,
        file_name: `${id}.${options.format}`,
        mime_type: mimeType,
        file_size: options.meshBuffer.length,
        media_type: "3d_model",
        metadata: {
          title: options.title,
          prompt: options.prompt,
          enhancedPrompt: options.enhancedPrompt,
          provider: options.provider,
          modelId: options.modelId,
          quality: options.quality,
          mode: options.mode,
          format: options.format,
          thumbnailPath: thumbnailPath || null,
          vertexCount: options.vertexCount || null,
          faceCount: record.faceCount || null,
          availableFormats: mergedAvailableFormats,
          geminiSpec: options.geminiSpec || null,
          pipelineTelemetry: options.pipelineTelemetry || null,
          inspectionReport: options.inspectionReport || null,
          semanticValidation: options.semanticValidation || null,
          suggestedProviders: options.suggestedProviders || null,
          blenderScript: options.blenderScript || null,
        },
        created_at: nowIso,
        updated_at: nowIso,
      });
      if (mediaErr) {
        console.warn("[3D Storage] Could not insert metadata row into Supabase:", mediaErr.message);
      }
    }
  } else {
    await withStoreMutex("3d-local-index", async () => {
      const items = await readLocalModelsIndex();
      const filtered = items.filter((item) => item.id !== record.id);
      filtered.unshift(record);
      await writeLocalModelsIndex(filtered);
    });
  }

  return record;
}

export async function listUser3DModels(userId: string): Promise<StoredThreeDModel[]> {
  const admin = getSupabaseAdminClient();
  if (admin) {
    const { data: dedicatedRows, error: dErr } = await admin
      .from("adi_3d_models")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(60);

    if (!dErr && Array.isArray(dedicatedRows)) {
      return await Promise.all(
        dedicatedRows.map(async (row: any) => {
          const fmt = (row.format || "glb") as ThreeDFileFormat;
          const hasBpy = Boolean(row.metadata?.blenderScript);
          const urls = buildProtectedModelUrls(row.id, userId, fmt, hasBpy);
          let thumbUrl: string | undefined;
          if (row.thumbnail_path) {
            const { data: ts } = await admin.storage.from(BUCKET_NAME).createSignedUrl(row.thumbnail_path, 3600);
            thumbUrl = ts?.signedUrl || undefined;
          }
          return {
            id: row.id,
            userId: row.user_id,
            engineId: ADI_ASTRA_3D_ENGINE_IDENTITY.id,
            title: row.title || row.prompt?.slice(0, 48) || "3D Asset",
            prompt: row.prompt || "",
            enhancedPrompt: row.enhanced_prompt || row.prompt || "",
            provider: row.provider || "fal",
            modelId: row.model_id || "",
            quality: row.quality || "standard",
            mode: row.mode || "text-to-3d",
            format: fmt,
            storagePath: row.storage_path,
            modelUrl: urls.modelUrl,
            downloadUrl: urls.downloadUrl,
            thumbnailPath: row.thumbnail_path || undefined,
            thumbnailUrl: thumbUrl,
            fileSize: Number(row.file_size) || 0,
            vertexCount: row.vertex_count || undefined,
            faceCount: row.face_count || undefined,
            availableFormats: {
              ...(row.metadata?.availableFormats || {}),
              ...(urls.multiFormats || {}),
            },
            geminiSpec: row.gemini_spec || null,
            pipelineTelemetry: row.metadata?.pipelineTelemetry || null,
            inspectionReport: row.metadata?.inspectionReport || null,
            semanticValidation: row.metadata?.semanticValidation || null,
            suggestedProviders: row.metadata?.suggestedProviders || undefined,
            blenderScript: row.metadata?.blenderScript || undefined,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          };
        })
      );
    }

    // Fallback query against media_assets
    const { data: mediaRows, error: mErr } = await admin
      .from("media_assets")
      .select("*")
      .eq("user_id", userId)
      .eq("media_type", "3d_model")
      .order("created_at", { ascending: false })
      .limit(60);

    if (!mErr && Array.isArray(mediaRows)) {
      return await Promise.all(
        mediaRows.map(async (row: any) => {
          const meta = row.metadata || {};
          const fmt = (meta.format || "glb") as ThreeDFileFormat;
          const hasBpy = Boolean(meta.blenderScript);
          const urls = buildProtectedModelUrls(row.id, userId, fmt, hasBpy);
          let thumbUrl: string | undefined;
          if (meta.thumbnailPath) {
            const { data: ts } = await admin.storage.from(BUCKET_NAME).createSignedUrl(meta.thumbnailPath, 3600);
            thumbUrl = ts?.signedUrl || undefined;
          }
          return {
            id: row.id,
            userId: row.user_id,
            engineId: ADI_ASTRA_3D_ENGINE_IDENTITY.id,
            title: meta.title || meta.prompt?.slice(0, 48) || row.file_name || "3D Asset",
            prompt: meta.prompt || "",
            enhancedPrompt: meta.enhancedPrompt || meta.prompt || "",
            provider: meta.provider || "fal",
            modelId: meta.modelId || "",
            quality: meta.quality || "standard",
            mode: meta.mode || "text-to-3d",
            format: fmt,
            storagePath: row.storage_path,
            modelUrl: urls.modelUrl,
            downloadUrl: urls.downloadUrl,
            thumbnailPath: meta.thumbnailPath || undefined,
            thumbnailUrl: thumbUrl,
            fileSize: Number(row.file_size) || 0,
            vertexCount: meta.vertexCount || undefined,
            faceCount: meta.faceCount || undefined,
            availableFormats: {
              ...(meta.availableFormats || {}),
              ...(urls.multiFormats || {}),
            },
            geminiSpec: meta.geminiSpec || null,
            pipelineTelemetry: meta.pipelineTelemetry || null,
            inspectionReport: meta.inspectionReport || null,
            semanticValidation: meta.semanticValidation || null,
            suggestedProviders: meta.suggestedProviders || undefined,
            blenderScript: meta.blenderScript || undefined,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          };
        })
      );
    }

    return [];
  }

  const all = await readLocalModelsIndex();
  return all
    .filter((item) => item.userId === userId)
    .map((item) => {
      const urls = buildProtectedModelUrls(item.id, userId, item.format, Boolean(item.blenderScript));
      return {
        ...item,
        modelUrl: urls.modelUrl,
        downloadUrl: urls.downloadUrl,
        availableFormats: {
          ...(item.availableFormats || {}),
          ...(urls.multiFormats || {}),
        },
      };
    });
}

export async function getStored3DModelBlenderScript(options: {
  modelId: string;
  userId: string;
}): Promise<{ script: string; fileName: string } | null> {
  const admin = getSupabaseAdminClient();
  if (admin) {
    const { data: dRow } = await admin
      .from("adi_3d_models")
      .select("metadata")
      .eq("id", options.modelId)
      .eq("user_id", options.userId)
      .maybeSingle();
    if (dRow?.metadata?.blenderScript) {
      return {
        script: String(dRow.metadata.blenderScript),
        fileName: `adi-3d-${options.modelId.slice(0, 8)}.py`,
      };
    }

    const { data: mRow } = await admin
      .from("media_assets")
      .select("metadata")
      .eq("id", options.modelId)
      .eq("user_id", options.userId)
      .maybeSingle();
    if (mRow?.metadata?.blenderScript) {
      return {
        script: String(mRow.metadata.blenderScript),
        fileName: `adi-3d-${options.modelId.slice(0, 8)}.py`,
      };
    }
    return null;
  }

  const items = await readLocalModelsIndex();
  const match = items.find((i) => i.id === options.modelId && i.userId === options.userId);
  if (!match?.blenderScript) return null;
  return {
    script: match.blenderScript,
    fileName: `adi-3d-${match.id.slice(0, 8)}.py`,
  };
}

export async function getStored3DModelBinary(options: {
  modelId: string;
  userId: string;
}): Promise<{ buffer: Buffer; format: ThreeDFileFormat; fileName: string; mimeType: string } | null> {
  const admin = getSupabaseAdminClient();
  let storagePath = "";
  let format: ThreeDFileFormat = "glb";

  if (admin) {
    const { data: dedicated } = await admin
      .from("adi_3d_models")
      .select("storage_path, format")
      .eq("id", options.modelId)
      .eq("user_id", options.userId)
      .maybeSingle();

    if (dedicated?.storage_path) {
      storagePath = dedicated.storage_path;
      format = (dedicated.format || "glb") as ThreeDFileFormat;
    } else {
      const { data: media } = await admin
        .from("media_assets")
        .select("storage_path, metadata")
        .eq("id", options.modelId)
        .eq("user_id", options.userId)
        .maybeSingle();
      if (media?.storage_path) {
        storagePath = media.storage_path;
        format = (media.metadata?.format || "glb") as ThreeDFileFormat;
      }
    }

    if (!storagePath) return null;
    const { data: blob, error } = await admin.storage.from(BUCKET_NAME).download(storagePath);
    if (error || !blob) return null;
    const buffer = Buffer.from(await blob.arrayBuffer());
    return {
      buffer,
      format,
      fileName: `adi-3d-${options.modelId.slice(0, 8)}.${format}`,
      mimeType: getMimeTypeFor3DFormat(format),
    };
  }

  const items = await readLocalModelsIndex();
  const match = items.find((i) => i.id === options.modelId && i.userId === options.userId);
  if (!match) return null;
  const safeUidFolder = options.userId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filePath = path.join(getLocal3DRootDir(), "binaries", safeUidFolder, `${match.id}.${match.format}`);
  try {
    const buffer = await fs.readFile(filePath);
    return {
      buffer,
      format: match.format,
      fileName: `adi-3d-${match.id.slice(0, 8)}.${match.format}`,
      mimeType: getMimeTypeFor3DFormat(match.format),
    };
  } catch {
    return null;
  }
}

export async function deleteUser3DModel(options: {
  modelId: string;
  userId: string;
}): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (admin) {
    let storagePaths: string[] = [];
    const { data: dRow } = await admin
      .from("adi_3d_models")
      .select("storage_path, thumbnail_path")
      .eq("id", options.modelId)
      .eq("user_id", options.userId)
      .maybeSingle();
    if (dRow?.storage_path) storagePaths.push(dRow.storage_path);
    if (dRow?.thumbnail_path) storagePaths.push(dRow.thumbnail_path);

    const { data: mRow } = await admin
      .from("media_assets")
      .select("storage_path, metadata")
      .eq("id", options.modelId)
      .eq("user_id", options.userId)
      .maybeSingle();
    if (mRow?.storage_path) storagePaths.push(mRow.storage_path);
    if (mRow?.metadata?.thumbnailPath) storagePaths.push(mRow.metadata.thumbnailPath);

    storagePaths = Array.from(new Set(storagePaths));
    if (storagePaths.length > 0) {
      await admin.storage.from(BUCKET_NAME).remove(storagePaths).catch(() => {});
    }
    await admin.from("adi_3d_models").delete().eq("id", options.modelId).eq("user_id", options.userId);
    await admin.from("media_assets").delete().eq("id", options.modelId).eq("user_id", options.userId);
    return storagePaths.length > 0;
  }

  let deleted = false;
  await withStoreMutex("3d-local-index", async () => {
    const items = await readLocalModelsIndex();
    const target = items.find((i) => i.id === options.modelId && i.userId === options.userId);
    if (!target) return;
    deleted = true;
    const next = items.filter((i) => !(i.id === options.modelId && i.userId === options.userId));
    await writeLocalModelsIndex(next);

    const safeUidFolder = options.userId.replace(/[^a-zA-Z0-9._-]/g, "_");
    const binPath = path.join(getLocal3DRootDir(), "binaries", safeUidFolder, `${target.id}.${target.format}`);
    await fs.unlink(binPath).catch(() => {});
    if (target.thumbnailPath) {
      await fs.unlink(target.thumbnailPath).catch(() => {});
    }
  });
  return deleted;
}

export async function getStored3DModelById(options: {
  modelId: string;
  userId: string;
}): Promise<StoredThreeDModel | null> {
  const models = await listUser3DModels(options.userId);
  return models.find((m) => m.id === options.modelId) || null;
}

export async function updateUser3DModelMeta(options: {
  modelId: string;
  userId: string;
  title?: string;
  prompt?: string;
}): Promise<StoredThreeDModel | null> {
  const cleanTitle = options.title !== undefined ? String(options.title).trim().slice(0, 120) : undefined;
  const cleanPrompt = options.prompt !== undefined ? String(options.prompt).trim().slice(0, 1500) : undefined;
  const nowIso = new Date().toISOString();
  const admin = getSupabaseAdminClient();

  if (admin) {
    const existing = await getStored3DModelById({ modelId: options.modelId, userId: options.userId });
    if (!existing) return null;

    const nextTitle = cleanTitle || existing.title;
    const nextPrompt = cleanPrompt !== undefined ? cleanPrompt : existing.prompt;

    const { error: dErr } = await admin
      .from("adi_3d_models")
      .update({
        title: nextTitle,
        prompt: nextPrompt,
        updated_at: nowIso,
      })
      .eq("id", options.modelId)
      .eq("user_id", options.userId);

    if (dErr) {
      const { data: mRow } = await admin
        .from("media_assets")
        .select("metadata")
        .eq("id", options.modelId)
        .eq("user_id", options.userId)
        .maybeSingle();
      if (mRow) {
        await admin
          .from("media_assets")
          .update({
            metadata: {
              ...(mRow.metadata || {}),
              title: nextTitle,
              prompt: nextPrompt,
            },
            updated_at: nowIso,
          })
          .eq("id", options.modelId)
          .eq("user_id", options.userId);
      }
    }

    return {
      ...existing,
      title: nextTitle,
      prompt: nextPrompt,
      updatedAt: nowIso,
    };
  }

  let updated: StoredThreeDModel | null = null;
  await withStoreMutex("3d-local-index", async () => {
    const items = await readLocalModelsIndex();
    const idx = items.findIndex((i) => i.id === options.modelId && i.userId === options.userId);
    if (idx === -1) return;
    const nextTitle = cleanTitle || items[idx].title;
    const nextPrompt = cleanPrompt !== undefined ? cleanPrompt : items[idx].prompt;
    items[idx] = {
      ...items[idx],
      title: nextTitle,
      prompt: nextPrompt,
      updatedAt: nowIso,
    };
    await writeLocalModelsIndex(items);
    const urls = buildProtectedModelUrls(items[idx].id, options.userId, items[idx].format, Boolean(items[idx].blenderScript));
    updated = {
      ...items[idx],
      modelUrl: urls.modelUrl,
      downloadUrl: urls.downloadUrl,
      availableFormats: {
        ...(items[idx].availableFormats || {}),
        ...(urls.multiFormats || {}),
      },
    };
  });
  return updated;
}

export async function updateStored3DModelBinary(options: {
  modelId: string;
  userId: string;
  meshBuffer: Buffer;
  format?: ThreeDFileFormat;
  vertexCount?: number;
  faceCount?: number;
  title?: string;
}): Promise<StoredThreeDModel | null> {
  const existing = await getStored3DModelById({ modelId: options.modelId, userId: options.userId });
  if (!existing) return null;

  const fmt = options.format || existing.format || "glb";
  return await saveGenerated3DModel({
    id: existing.id,
    userId: options.userId,
    title: options.title?.trim() || existing.title,
    prompt: existing.prompt,
    enhancedPrompt: existing.enhancedPrompt,
    provider: existing.provider,
    modelId: existing.modelId,
    quality: existing.quality,
    mode: existing.mode,
    format: fmt,
    meshBuffer: options.meshBuffer,
    vertexCount: options.vertexCount ?? existing.vertexCount,
    faceCount: options.faceCount ?? existing.faceCount,
    geminiSpec: existing.geminiSpec,
    pipelineTelemetry: existing.pipelineTelemetry,
    inspectionReport: existing.inspectionReport,
    semanticValidation: existing.semanticValidation,
    suggestedProviders: existing.suggestedProviders,
    blenderScript: existing.blenderScript,
  });
}

export async function duplicateUser3DModel(options: {
  modelId: string;
  userId: string;
}): Promise<StoredThreeDModel | null> {
  const existing = await getStored3DModelById({ modelId: options.modelId, userId: options.userId });
  if (!existing) return null;
  const bin = await getStored3DModelBinary({ modelId: options.modelId, userId: options.userId });
  if (!bin) return null;

  return await saveGenerated3DModel({
    userId: options.userId,
    title: `${existing.title} (Copy)`,
    prompt: existing.prompt,
    enhancedPrompt: existing.enhancedPrompt,
    provider: existing.provider,
    modelId: existing.modelId,
    quality: existing.quality,
    mode: existing.mode,
    format: bin.format,
    meshBuffer: bin.buffer,
    vertexCount: existing.vertexCount,
    faceCount: existing.faceCount,
    geminiSpec: existing.geminiSpec,
    pipelineTelemetry: existing.pipelineTelemetry,
    inspectionReport: existing.inspectionReport,
    semanticValidation: existing.semanticValidation,
    suggestedProviders: existing.suggestedProviders,
    blenderScript: existing.blenderScript,
  });
}

export function createShareTokenFor3DModel(modelId: string, userId: string, ttlSeconds = 7 * 24 * 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ id: modelId, uid: userId, exp, scope: "share" }), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getThreeDSigningSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyShareTokenFor3DModel(token: string): { modelId: string; userId: string } | null {
  try {
    const [payload, sig] = String(token || "").split(".");
    if (!payload || !sig) return null;
    const expected = crypto
      .createHmac("sha256", getThreeDSigningSecret())
      .update(payload)
      .digest("base64url");
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (parsed?.scope !== "share" || !parsed?.id || !parsed?.uid || typeof parsed?.exp !== "number") return null;
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    return { modelId: String(parsed.id), userId: String(parsed.uid) };
  } catch {
    return null;
  }
}

async function readLocalProjectsIndex(): Promise<ThreeDProjectRecord[]> {
  const indexFile = path.join(getLocal3DRootDir(), LOCAL_PROJECTS_FILENAME);
  try {
    const raw = await fs.readFile(indexFile, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeLocalProjectsIndex(items: ThreeDProjectRecord[]): Promise<void> {
  const root = getLocal3DRootDir();
  await fs.mkdir(root, { recursive: true });
  const indexFile = path.join(root, LOCAL_PROJECTS_FILENAME);
  await fs.writeFile(indexFile, JSON.stringify(items.slice(0, 200), null, 2), "utf8");
}

export async function listUser3DProjects(userId: string): Promise<ThreeDProjectRecord[]> {
  const admin = getSupabaseAdminClient();
  if (admin) {
    const { data: dedicatedRows, error: dErr } = await admin
      .from("adi_3d_projects")
      .select("*")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(80);

    if (!dErr && Array.isArray(dedicatedRows)) {
      return dedicatedRows.map((row: any) => ({
        id: String(row.id),
        userId: String(row.user_id),
        name: String(row.name || "Untitled 3D Project"),
        description: row.description || undefined,
        folder: row.folder || undefined,
        activeModelId: row.active_model_id || null,
        modelIds: Array.isArray(row.model_ids) ? row.model_ids : [],
        thumbnailUrl: row.thumbnail_url || undefined,
        sceneSettings: row.scene_settings || undefined,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    }

    const { data: mediaRows, error: mErr } = await admin
      .from("media_assets")
      .select("*")
      .eq("user_id", userId)
      .eq("media_type", "3d_project")
      .order("updated_at", { ascending: false })
      .limit(80);

    if (!mErr && Array.isArray(mediaRows)) {
      return mediaRows.map((row: any) => {
        const meta = row.metadata || {};
        return {
          id: String(row.id),
          userId: String(row.user_id),
          name: String(meta.name || "Untitled 3D Project"),
          description: meta.description || undefined,
          folder: meta.folder || undefined,
          activeModelId: meta.activeModelId || null,
          modelIds: Array.isArray(meta.modelIds) ? meta.modelIds : [],
          thumbnailUrl: meta.thumbnailUrl || undefined,
          sceneSettings: meta.sceneSettings || undefined,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      });
    }
  }

  const all = await readLocalProjectsIndex();
  return all.filter((p) => p.userId === userId);
}

export async function createUser3DProject(options: {
  id?: string;
  userId: string;
  name: string;
  description?: string;
  folder?: string;
  activeModelId?: string | null;
  modelIds?: string[];
  thumbnailUrl?: string;
  sceneSettings?: ThreeDSceneSettings;
}): Promise<ThreeDProjectRecord> {
  const id = options.id || crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const record: ThreeDProjectRecord = {
    id,
    userId: options.userId,
    name: String(options.name || "Untitled 3D Project").trim().slice(0, 120) || "Untitled 3D Project",
    description: options.description ? String(options.description).slice(0, 500) : undefined,
    folder: options.folder ? String(options.folder).trim().slice(0, 64) : undefined,
    activeModelId: options.activeModelId ?? null,
    modelIds: Array.isArray(options.modelIds) ? Array.from(new Set(options.modelIds)) : [],
    thumbnailUrl: options.thumbnailUrl,
    sceneSettings: options.sceneSettings,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const admin = getSupabaseAdminClient();
  if (admin) {
    const { error: dErr } = await admin.from("adi_3d_projects").upsert({
      id: record.id,
      user_id: record.userId,
      name: record.name,
      description: record.description || null,
      folder: record.folder || null,
      active_model_id: record.activeModelId,
      model_ids: record.modelIds,
      thumbnail_url: record.thumbnailUrl || null,
      scene_settings: record.sceneSettings || {},
      created_at: nowIso,
      updated_at: nowIso,
    });

    if (dErr) {
      await admin.from("media_assets").upsert({
        id: record.id,
        user_id: record.userId,
        storage_path: `${record.userId.replace(/[^a-zA-Z0-9._-]/g, "_")}/3d-projects/${record.id}.json`,
        public_url: `/api/3d/projects/${record.id}`,
        file_name: `${record.id}.json`,
        mime_type: "application/json",
        file_size: 0,
        media_type: "3d_project",
        metadata: {
          name: record.name,
          description: record.description,
          folder: record.folder,
          activeModelId: record.activeModelId,
          modelIds: record.modelIds,
          thumbnailUrl: record.thumbnailUrl,
          sceneSettings: record.sceneSettings,
        },
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
    return record;
  }

  await withStoreMutex("3d-local-projects", async () => {
    const items = await readLocalProjectsIndex();
    const filtered = items.filter((p) => p.id !== record.id);
    filtered.unshift(record);
    await writeLocalProjectsIndex(filtered);
  });
  return record;
}

export async function updateUser3DProject(options: {
  projectId: string;
  userId: string;
  patch: Partial<Pick<ThreeDProjectRecord, "name" | "description" | "folder" | "activeModelId" | "modelIds" | "thumbnailUrl" | "sceneSettings">>;
}): Promise<ThreeDProjectRecord | null> {
  const list = await listUser3DProjects(options.userId);
  const existing = list.find((p) => p.id === options.projectId);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const next: ThreeDProjectRecord = {
    ...existing,
    name: options.patch.name !== undefined ? String(options.patch.name).trim().slice(0, 120) || existing.name : existing.name,
    description: options.patch.description !== undefined ? options.patch.description : existing.description,
    folder: options.patch.folder !== undefined ? options.patch.folder : existing.folder,
    activeModelId: options.patch.activeModelId !== undefined ? options.patch.activeModelId : existing.activeModelId,
    modelIds: options.patch.modelIds !== undefined ? Array.from(new Set(options.patch.modelIds)) : existing.modelIds,
    thumbnailUrl: options.patch.thumbnailUrl !== undefined ? options.patch.thumbnailUrl : existing.thumbnailUrl,
    sceneSettings: options.patch.sceneSettings !== undefined ? { ...(existing.sceneSettings || {}), ...options.patch.sceneSettings } : existing.sceneSettings,
    updatedAt: nowIso,
  };

  return await createUser3DProject({
    ...next,
    id: existing.id,
  });
}

export async function duplicateUser3DProject(options: {
  projectId: string;
  userId: string;
}): Promise<ThreeDProjectRecord | null> {
  const list = await listUser3DProjects(options.userId);
  const existing = list.find((p) => p.id === options.projectId);
  if (!existing) return null;
  return await createUser3DProject({
    userId: options.userId,
    name: `${existing.name} (Copy)`,
    description: existing.description,
    folder: existing.folder,
    activeModelId: existing.activeModelId,
    modelIds: existing.modelIds,
    thumbnailUrl: existing.thumbnailUrl,
    sceneSettings: existing.sceneSettings,
  });
}

export async function deleteUser3DProject(options: {
  projectId: string;
  userId: string;
}): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (admin) {
    await admin.from("adi_3d_projects").delete().eq("id", options.projectId).eq("user_id", options.userId);
    await admin.from("media_assets").delete().eq("id", options.projectId).eq("user_id", options.userId);
    return true;
  }

  let deleted = false;
  await withStoreMutex("3d-local-projects", async () => {
    const items = await readLocalProjectsIndex();
    const has = items.some((p) => p.id === options.projectId && p.userId === options.userId);
    if (!has) return;
    deleted = true;
    await writeLocalProjectsIndex(items.filter((p) => !(p.id === options.projectId && p.userId === options.userId)));
  });
  return deleted;
}

