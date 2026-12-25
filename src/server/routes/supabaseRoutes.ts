import { Router } from "express";
import fs from "fs/promises";
import path from "path";
import { authAdmin } from "../core/firebaseAdmin.js";

export function createSupabaseRoutes(): Router {
  const router = Router();

  const getSupabaseAdmin = async () => {
    const rawUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").trim();
    const cleanUrl = rawUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    if (!cleanUrl || !serviceKey) return null;
    const { createClient } = await import("@supabase/supabase-js");
    return createClient(cleanUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  };

  router.get("/api/supabase/status", async (_req, res) => {
    try {
      const rawUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").trim();
      const cleanUrl = rawUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
      const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "").trim();

      if (!cleanUrl || !anonKey) {
        return res.json({
          configured: false,
          status: "not_configured",
          message: "VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is missing.",
        });
      }

      const { createClient } = await import("@supabase/supabase-js");
      const supabase = createClient(cleanUrl, anonKey, {
        auth: { persistSession: false },
      });

      let authConnected = false;
      try {
        const { error } = await supabase.auth.getSession();
        authConnected = !error;
      } catch {
        authConnected = false;
      }

      const tables = [
        "chat_sessions",
        "messages",
        "media_assets",
        "profiles",
        "user_settings",
        "user_memories",
        "notification_preferences",
        "notification_devices",
        "notification_history",
        "scheduled_notifications",
      ];
      const tablesStatus: Record<string, boolean> = {};
      const missingTables: string[] = [];

      for (const t of tables) {
        try {
          const { error } = await supabase.from(t).select("*").limit(1);
          if (error && (error.code === "PGRST205" || error.message?.includes("schema cache"))) {
            tablesStatus[t] = false;
            missingTables.push(t);
          } else {
            tablesStatus[t] = true;
          }
        } catch {
          tablesStatus[t] = false;
          missingTables.push(t);
        }
      }

      let storageReady = false;
      let bucketsList: string[] = [];
      try {
        const adminClient = await getSupabaseAdmin();
        const clientToTest = adminClient || supabase;
        const { data: buckets, error: bErr } = await clientToTest.storage.listBuckets();
        if (!bErr && buckets) {
          bucketsList = buckets.map((b: any) => b.name);
          storageReady = bucketsList.includes("adi-media");
        }
        if (!storageReady) {
          const { data: bData, error: bErr2 } = await clientToTest.storage.getBucket("adi-media");
          if (!bErr2 && bData) {
            storageReady = true;
            if (!bucketsList.includes("adi-media")) bucketsList.push("adi-media");
          }
        }
      } catch {
        storageReady = false;
      }

      const allTablesReady = missingTables.length === 0;

      return res.json({
        configured: true,
        projectUrl: cleanUrl,
        keyType: anonKey.startsWith("sb_publishable_") ? "Publishable Key" : "Anon JWT Key",
        authConnected,
        tablesStatus,
        missingTables,
        allTablesReady,
        storageReady,
        bucketsList,
        status: !authConnected ? "auth_failed" : !allTablesReady ? "missing_tables" : "ready",
        message: !authConnected
          ? "Failed to connect to Supabase Auth service."
          : !allTablesReady
          ? `Connected to Supabase, but ${missingTables.length} tables are not created yet in the database.`
          : "✅ Supabase is fully configured, connected, and ready for all persistence and storage operations!",
      });
    } catch (err: any) {
      return res.status(500).json({
        configured: false,
        error: err?.message || "Unknown error",
      });
    }
  });

  router.get("/api/supabase/schema", async (_req, res) => {
    try {
      const schemaPath = path.resolve(process.cwd(), "supabase_schema.sql");
      const sql = await fs.readFile(schemaPath, "utf-8");
      res.setHeader("Content-Type", "text/plain");
      res.send(sql);
    } catch (err: any) {
      res.status(500).send("-- Error reading schema file: " + err.message);
    }
  });

  const verifyFirebaseUser = async (req: any, res: any, next: any) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
          error: "Unauthorized: Missing Authorization Bearer header. Cryptographic Firebase ID token is required.",
        });
      }

      const token = authHeader.split("Bearer ")[1]?.trim();
      if (!token || token === "null" || token === "undefined") {
        return res.status(401).json({
          error: "Unauthorized: Missing or empty Bearer token.",
        });
      }

      const decoded = await authAdmin.verifyIdToken(token);
      if (!decoded || !decoded.uid) {
        return res.status(401).json({
          error: "Unauthorized: Token decoded but missing valid UID.",
        });
      }

      req.verifiedUserId = decoded.uid;
      return next();
    } catch (err: any) {
      console.warn("[Auth Bridge] ID Token verification failed:", err?.message);
      return res.status(401).json({
        error: "Unauthorized: Firebase ID Token cryptographic verification failed: " + (err?.message || "Invalid token"),
      });
    }
  };

  router.post("/api/supabase/bridge/session", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const { session, messages } = req.body;
      const userId = req.verifiedUserId;

      if (!session || !session.id) {
        return res.status(400).json({ error: "Missing session or session.id in payload." });
      }

      const sessionCreatedAt = session.createdAt || new Date().toISOString();
      const sessionUpdatedAt = session.updatedAt || new Date().toISOString();

      const { error: sErr } = await admin.from("chat_sessions").upsert(
        {
          id: session.id,
          user_id: userId,
          title: session.title || "New Chat",
          model: session.model || "auto",
          is_pinned: Boolean(session.isPinned),
          metadata: session.metadata || {},
          created_at: sessionCreatedAt,
          updated_at: sessionUpdatedAt,
          last_message_at: sessionUpdatedAt,
        },
        { onConflict: "id" }
      );

      if (sErr) {
        return res.status(500).json({ error: sErr.message, code: sErr.code });
      }

      if (Array.isArray(messages) && messages.length > 0) {
        const rows = messages.map((m: any) => ({
          id: m.id,
          session_id: session.id,
          user_id: userId,
          role: m.role,
          content: m.content || "",
          metadata: m.metadata || {},
          created_at: m.created_at || m.timestamp || new Date().toISOString(),
          updated_at: sessionUpdatedAt,
        }));

        const { error: mErr } = await admin.from("messages").upsert(rows, { onConflict: "id" });
        if (mErr) {
          return res.status(500).json({ error: mErr.message, code: mErr.code });
        }
      }

      return res.json({ success: true, sessionId: session.id });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.get("/api/supabase/bridge/sessions", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const userId = req.verifiedUserId;
      const { data: sessions, error: sErr } = await admin
        .from("chat_sessions")
        .select("*")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false });

      if (sErr) {
        return res.status(500).json({ error: sErr.message, code: sErr.code });
      }

      if (!sessions || sessions.length === 0) {
        return res.json({ success: true, sessions: [], messages: [] });
      }

      const sessionIds = sessions.map((s: any) => s.id);
      const { data: messages, error: mErr } = await admin
        .from("messages")
        .select("*")
        .in("session_id", sessionIds)
        .eq("user_id", userId)
        .order("created_at", { ascending: true });

      if (mErr) {
        console.warn("[Auth Bridge] Fetch messages notice:", mErr.message);
      }

      return res.json({ success: true, sessions, messages: messages || [] });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.delete("/api/supabase/bridge/session/:id", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const sessionId = req.params.id;
      const userId = req.verifiedUserId;

      const { error } = await admin.from("chat_sessions").delete().eq("id", sessionId).eq("user_id", userId);

      if (error) {
        return res.status(500).json({ error: error.message });
      }

      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.post("/api/supabase/bridge/media/upload", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const { fileData, fileName, mimeType, sessionId, messageId, metadata } = req.body;
      const userId = req.verifiedUserId;

      if (!fileData) {
        return res.status(400).json({ error: "Missing fileData" });
      }

      let buffer: Buffer | null;
      if (typeof fileData === "string" && fileData.startsWith("data:")) {
        const base64 = fileData.split(",")[1];
        buffer = Buffer.from(base64, "base64");
      } else if (typeof fileData === "string") {
        buffer = Buffer.from(fileData, "base64");
      } else {
        buffer = Buffer.from(fileData);
      }

      const fileSizeBytes = buffer.length;
      const safeFileName = (fileName || "media.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
      const ext = safeFileName.includes(".") ? safeFileName.split(".").pop()?.toLowerCase() : "bin";
      const blockedExtensions = ["exe", "dll", "bat", "cmd", "sh", "vbs", "msi", "scr", "jar"];
      if (ext && blockedExtensions.includes(ext)) {
        buffer = null;
        return res.status(400).json({ error: `File type .${ext} is blocked for security reasons.` });
      }
      const storagePath = `${userId}/${Date.now()}_${safeFileName}`;

      let upErr: any;
      try {
        const firstUpload = await admin.storage.from("adi-media").upload(storagePath, buffer, {
          contentType: mimeType || "application/octet-stream",
          upsert: true,
        });
        upErr = firstUpload.error;

        if (
          upErr &&
          (upErr.message.includes("not found") || upErr.message.includes("Bucket") || upErr.message.includes("bucket"))
        ) {
          try {
            await admin.storage.createBucket("adi-media", { public: false });
            const retry = await admin.storage.from("adi-media").upload(storagePath, buffer, {
              contentType: mimeType || "application/octet-stream",
              upsert: true,
            });
            upErr = retry.error;
          } catch (bErr) {
            console.warn("[Media Bridge] Auto-create bucket notice:", bErr);
          }
        }
      } finally {
        buffer = null;
      }

      if (upErr) {
        return res.status(500).json({ error: upErr.message });
      }

      const { data: signData } = await admin.storage.from("adi-media").createSignedUrl(storagePath, 7 * 24 * 60 * 60);
      const downloadURL = signData?.signedUrl || "";

      try {
        await admin.from("media_assets").insert({
          user_id: userId,
          session_id: sessionId || null,
          message_id: messageId || null,
          storage_path: storagePath,
          public_url: downloadURL,
          file_name: safeFileName,
          mime_type: mimeType || "application/octet-stream",
          file_size: fileSizeBytes,
          media_type: (mimeType || "").startsWith("image/")
            ? "image"
            : (mimeType || "").startsWith("video/")
            ? "video"
            : (mimeType || "").startsWith("audio/")
            ? "audio"
            : "file",
          metadata: metadata || {},
        });
      } catch (mInsertErr) {
        console.warn("[Media Bridge] Notice inserting media_assets record:", mInsertErr);
      }

      return res.json({
        success: true,
        storagePath,
        downloadURL,
        size: buffer.length,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Media upload bridge error" });
    }
  });

  router.post("/api/supabase/bridge/media/sign", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured." });
      }

      const { storagePath, expiresInSeconds } = req.body;
      const userId = req.verifiedUserId;

      if (!storagePath) {
        return res.status(400).json({ error: "storagePath is required" });
      }

      if (!storagePath.startsWith(`${userId}/`)) {
        return res.status(403).json({ error: "Forbidden: You can only access media in your own storage folder." });
      }

      const duration = Number(expiresInSeconds) || 3600;
      const { data, error } = await admin.storage.from("adi-media").createSignedUrl(storagePath, duration);

      if (error) {
        return res.status(500).json({ error: error.message });
      }

      return res.json({ success: true, signedUrl: data.signedUrl });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Sign URL error" });
    }
  });

  router.delete("/api/supabase/bridge/media", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured." });
      }

      const { storagePath } = req.body;
      const userId = req.verifiedUserId;

      if (!storagePath) {
        return res.status(400).json({ error: "storagePath is required." });
      }

      if (!storagePath.startsWith(`${userId}/`)) {
        return res.status(403).json({ error: "Forbidden: You can only delete media in your own storage folder." });
      }

      const { error: sErr } = await admin.storage.from("adi-media").remove([storagePath]);

      if (sErr) {
        return res.status(500).json({ error: sErr.message });
      }

      await admin.from("media_assets").delete().eq("storage_path", storagePath).eq("user_id", userId);

      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Media deletion error" });
    }
  });

  router.get("/api/supabase/bridge/storage-stats", async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.json({
          success: true,
          cloudMediaBytes: 0,
          cloudMediaCount: 0,
          databaseMessageCount: 0,
          estimatedDbBytes: 0,
          userQuotaBytes: 15 * 1024 * 1024,
          globalBucketQuotaBytes: 1000 * 1024 * 1024,
        });
      }

      let userId = req.query.userId;
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith("Bearer ")) {
        try {
          const token = authHeader.split("Bearer ")[1];
          const decoded = await authAdmin.verifyIdToken(token);
          if (decoded?.uid) userId = decoded.uid;
        } catch {}
      }

      if (!userId) {
        return res.json({
          success: true,
          cloudMediaBytes: 0,
          cloudMediaCount: 0,
          databaseMessageCount: 0,
          estimatedDbBytes: 0,
          userQuotaBytes: 15 * 1024 * 1024,
          globalBucketQuotaBytes: 1000 * 1024 * 1024,
        });
      }

      let cloudMediaBytes = 0;
      let cloudMediaCount = 0;
      let chatMediaBytes = 0;
      let chatMediaCount = 0;
      let threeDMediaBytes = 0;
      let threeDMediaCount = 0;
      let duplicateRowsSkipped = 0;

      const { data: mediaRows, error: mediaErr } = await admin
        .from("media_assets")
        .select("file_size, media_type, storage_path, metadata, session_id")
        .eq("user_id", userId);

      if (!mediaErr && Array.isArray(mediaRows)) {
        const seenPaths = new Set<string>();
        for (const row of mediaRows) {
          const storagePathKey =
            typeof row.storage_path === "string" && row.storage_path.trim()
              ? row.storage_path.trim()
              : "";
          if (storagePathKey) {
            if (seenPaths.has(storagePathKey)) {
              duplicateRowsSkipped++;
              continue;
            }
            seenPaths.add(storagePathKey);
          }

          const size = Math.max(0, Number(row.file_size) || 0);
          cloudMediaCount++;
          cloudMediaBytes += size;

          const mediaType = typeof row.media_type === "string" ? row.media_type.toLowerCase() : "";
          const isThreeD =
            mediaType === "3d_model" ||
            storagePathKey.includes("/3d/") ||
            storagePathKey.includes("3d_models/");
          if (isThreeD) {
            threeDMediaCount++;
            threeDMediaBytes += size;
          } else {
            chatMediaCount++;
            chatMediaBytes += size;
          }
        }
      }

      let databaseMessageCount = 0;
      const { count: msgCount } = await admin
        .from("messages")
        .select("*", { count: "exact", head: true })
        .eq("user_id", userId);

      if (typeof msgCount === "number") {
        databaseMessageCount = msgCount;
      }

      const estimatedDbBytes = databaseMessageCount * 600;

      return res.json({
        success: true,
        cloudMediaBytes,
        cloudMediaCount,
        chatMediaBytes,
        chatMediaCount,
        threeDMediaBytes,
        threeDMediaCount,
        duplicateRowsSkipped,
        databaseMessageCount,
        estimatedDbBytes,
        userQuotaBytes: 15 * 1024 * 1024,
        globalBucketQuotaBytes: 1000 * 1024 * 1024,
      });
    } catch {
      return res.json({
        success: true,
        cloudMediaBytes: 0,
        cloudMediaCount: 0,
        chatMediaBytes: 0,
        chatMediaCount: 0,
        threeDMediaBytes: 0,
        threeDMediaCount: 0,
        duplicateRowsSkipped: 0,
        databaseMessageCount: 0,
        estimatedDbBytes: 0,
        userQuotaBytes: 15 * 1024 * 1024,
        globalBucketQuotaBytes: 1000 * 1024 * 1024,
      });
    }
  });

  router.post("/api/supabase/bridge/settings", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const { settings } = req.body;
      const userId = req.verifiedUserId;

      const { error } = await admin.from("user_settings").upsert(
        {
          user_id: userId,
          settings: settings || {},
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

      if (error) return res.status(500).json({ error: error.message });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.get("/api/supabase/bridge/settings", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const userId = req.verifiedUserId;
      const { data, error } = await admin
        .from("user_settings")
        .select("settings")
        .eq("user_id", userId)
        .maybeSingle();

      if (error) return res.status(500).json({ error: error.message });
      return res.json({ success: true, settings: data?.settings || null });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.post("/api/supabase/bridge/memories", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const { summary, memories } = req.body;
      const userId = req.verifiedUserId;

      const { error } = await admin.from("user_memories").upsert(
        {
          user_id: userId,
          summary: summary || "",
          memories: Array.isArray(memories) ? memories : [],
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

      if (error) return res.status(500).json({ error: error.message });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  router.get("/api/supabase/bridge/memories", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const userId = req.verifiedUserId;
      const { data, error } = await admin
        .from("user_memories")
        .select("summary, memories")
        .eq("user_id", userId)
        .maybeSingle();

      if (error) return res.status(500).json({ error: error.message });
      return res.json({
        success: true,
        summary: data?.summary || "",
        memories: Array.isArray(data?.memories) ? data.memories : [],
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Server error" });
    }
  });

  return router;
}
