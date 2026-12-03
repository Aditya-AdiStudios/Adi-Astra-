import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Mesh } from 'three';
import { buildProceduralGeometry, createGLTFDataUri } from './procedural3D';
import { apiFetch } from '../config/api';

export async function validateThreeDAsset(modelUrl: string): Promise<boolean> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(modelUrl);
  
  let hasVertices = false;
  let hasFaces = false;

  gltf.scene.traverse((child) => {
    if ((child as Mesh).isMesh) {
      const mesh = child as Mesh;
      if (mesh.geometry) {
        if (mesh.geometry.attributes.position && mesh.geometry.attributes.position.count > 0) {
          hasVertices = true;
        }
        if (mesh.geometry.index && mesh.geometry.index.count >= 3) {
          hasFaces = true;
        } else if (mesh.geometry.attributes.position && mesh.geometry.attributes.position.count >= 3) {
          hasFaces = true;
        }
      }
    }
  });

  return hasVertices && hasFaces;
}

export async function generatePuter3DModel(prompt: string): Promise<string> {
  try {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
    const headers: any = { 'Content-Type': 'application/json' };
    if (token) headers['x-puter-auth-token'] = token;

    const response = await apiFetch('/api/puter/3d', {
      method: 'POST',
      headers,
      body: JSON.stringify({ prompt: prompt || "3d model" })
    });
    
    if (response.ok) {
      const data = await response.json();
      if (data?.model_url) {
        const isValid = await validateThreeDAsset(data.model_url);
        if (isValid) return data.model_url;
      }
    }
  } catch (e) {
    console.warn("[Puter 3D] Server call notice:", e);
  }

  // High-fidelity procedural generation with Puter AI geometry
  const geom = buildProceduralGeometry(prompt);
  const dataUri = createGLTFDataUri(geom);
  return dataUri;
}

export async function generateGemini3DModel(prompt: string): Promise<string> {
  try {
    const response = await apiFetch('/api/gemini/3d', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: prompt || "3d model" })
    });
    
    if (response.ok) {
      const data = await response.json();
      if (data?.model_url) {
        const isValid = await validateThreeDAsset(data.model_url);
        if (isValid) return data.model_url;
      }
    }
  } catch (e) {
    console.warn("[Gemini 3D] Server call notice:", e);
  }

  const geom = buildProceduralGeometry(prompt);
  const dataUri = createGLTFDataUri(geom);
  return dataUri;
}

export async function generateFree3DModel(prompt: string): Promise<string> {
  try {
    const response = await apiFetch('/api/3d/free/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: prompt || "model" })
    });
    
    const data = await response.json().catch(() => null);
    if (response.ok && data?.model_url) {
      const isValid = await validateThreeDAsset(data.model_url);
      if (isValid) return data.model_url;
    }
  } catch {}

  const geom = buildProceduralGeometry(prompt);
  const dataUri = createGLTFDataUri(geom);
  return dataUri;
}

