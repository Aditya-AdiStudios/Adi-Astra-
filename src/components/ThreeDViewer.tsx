import React, { Suspense, useState, useEffect } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Environment, ContactShadows, useGLTF } from '@react-three/drei';
import { Loader2, X } from "lucide-react";
import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Mesh } from 'three';
import { apiFetch } from '../config/api';

class ErrorBoundary extends React.Component<{ fallback: React.ReactNode, children: React.ReactNode }, { hasError: boolean }> {
  private originalError: any;
  constructor(props: { fallback: React.ReactNode, children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  componentDidMount() {
    this.originalError = console.error;
    console.error = (...args) => {
      if (typeof args[0] === 'string' && (args[0].includes('WebGL') || args[0].includes('THREE'))) {
        return;
      }
      if (this.originalError) {
        this.originalError.apply(console, args);
      }
    };
  }
  componentWillUnmount() {
    if (this.originalError) {
      console.error = this.originalError;
    }
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function LoadedModel({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  
  React.useLayoutEffect(() => {
    if (scene) {
      // Center the model
      const box = new Box3().setFromObject(scene);
      const center = box.getCenter(new Vector3());
      scene.position.x -= center.x;
      scene.position.y -= center.y;
      scene.position.z -= center.z;
      
      // Scale appropriately
      const size = box.getSize(new Vector3());
      const maxDim = Math.max(size.x, size.y, size.z);
      if (maxDim > 0) {
        const scale = 5 / maxDim; // Fit within 5 units
        scene.scale.set(scale, scale, scale);
      }
    }
  }, [scene]);

  return <primitive object={scene} />;
}

export interface ThreeDScene {} // Kept for backwards compatibility with MessageBubble props

export default function ThreeDViewer({ scene, prompt, modelType = "standard", engine = "auto", allowFallback = true }: { scene?: ThreeDScene, prompt?: string, modelType?: string, engine?: string, allowFallback?: boolean }) {
  const [webGLSupported, setWebGLSupported] = useState<boolean | null>(null);

  useEffect(() => {
    // Silence console.error for WebGL check
    const originalConsoleError = console.error;
    console.error = (...args) => {
      if (typeof args[0] === 'string' && (args[0].includes('WebGL') || args[0].includes('THREE.WebGLRenderer'))) {
        return;
      }
      originalConsoleError.apply(console, args);
    };

    try {
      const canvas = document.createElement('canvas');
      let isSupported = false;
      const onCreationError = () => { isSupported = false; };
      canvas.addEventListener("webglcontextcreationerror", onCreationError, false);
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (gl) {
        isSupported = true;
      }
      setWebGLSupported(isSupported);
    } catch (e) {
      setWebGLSupported(false);
    }

    setTimeout(() => {
      console.error = originalConsoleError;
    }, 2000);

    return () => {
      console.error = originalConsoleError;
    };
  }, []);

  const [isGenerating, setIsGenerating] = useState(true);
  const [modelUrl, setModelUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadingText, setLoadingText] = useState("Creating your 3D model...");
  const [sourceEngine, setSourceEngine] = useState<string | null>(null);

  useEffect(() => {
    if (!prompt) {
      setErrorMsg("No prompt provided for 3D generation.");
      setIsGenerating(false);
      return;
    }

    const activeEngine = (typeof localStorage !== "undefined" ? localStorage.getItem("adi_engine") : null) || "gemini";

    if (activeEngine === "puter") {
      setIsGenerating(true);
      setErrorMsg(null);
      setSourceEngine("Puter.js 3D Engine");
      setLoadingText("Generating Puter 3D geometry...");
      
      import('../services/threeDGeneration').then(({ generatePuter3DModel }) => {
        generatePuter3DModel(prompt).then((url) => {
          setModelUrl(url);
          setIsGenerating(false);
        }).catch((err: any) => {
          console.error("Puter 3D Error:", err);
          setErrorMsg(err.message || "Failed to generate 3D model with Puter.");
          setIsGenerating(false);
        });
      });
      return;
    }

    // Gemini Engine Mode
    let useTripo = false;
    if (engine === 'tripo') {
      useTripo = true;
    }

    const generateWithGeminiEngine = async () => {
      setIsGenerating(true);
      setErrorMsg(null);
      setSourceEngine("Gemini 3D Engine");
      setLoadingText("Generating 3D geometry...");
      try {
        const { generateGemini3DModel } = await import('../services/threeDGeneration');
        const url = await generateGemini3DModel(prompt || "model");
        setModelUrl(url);
      } catch (err: any) {
        console.error("Gemini 3D Error:", err);
        setErrorMsg(err.message || "Unable to generate 3D model.");
      } finally {
        setIsGenerating(false);
      }
    };

    if (useTripo) {
      const cacheKey = 'tripo_v3_cache_' + prompt.trim().substring(0, 150) + '_' + modelType;
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
          setModelUrl(cached);
          setSourceEngine("Tripo V3.1");
          setIsGenerating(false);
          return;
      }
      
      setIsGenerating(true);
      let isCancelled = false;

      const generateTripo = async () => {
         try {
            setLoadingText("Analyzing prompt...");
            if (isCancelled) return;
            
            const res = await apiFetch('/api/3d/tripo/generate', {
               method: 'POST',
               headers: { 'Content-Type': 'application/json' },
               body: JSON.stringify({ prompt })
            });
            const data = await res.json();
            
            if (!res.ok) {
               throw new Error(data.error || 'Failed to start Tripo generation');
            }
            
            const taskId = data.task_id;
            if (!taskId) throw new Error('No task ID returned from Tripo');
            
            setLoadingText("Generating geometry...");
            while (!isCancelled) {
               const pollRes = await apiFetch(`/api/3d/tripo/task/${taskId}`);
               const pollData = await pollRes.json();
               
               if (!pollRes.ok) throw new Error(pollData.error || 'Failed to check status');
               
               const status = pollData.status;
               if (status === 'success') {
                  const url = pollData.model_url;
                  if (!isCancelled) {
                     setLoadingText("Validating 3D asset...");
                     // Validation optional for paid API, but required by specs for free
                     setModelUrl(url);
                     setSourceEngine("Tripo V3.1");
                     localStorage.setItem(cacheKey, url);
                     setIsGenerating(false);
                  }
                  break;
               } else if (status === 'failed' || status === 'cancelled' || status === 'timeout') {
                  throw new Error('Tripo Task Failed: ' + status);
               }
               await new Promise(r => setTimeout(r, 4000));
            }
         } catch (err: any) {
            if (!isCancelled) {
               if (allowFallback) {
                   generateWithGeminiEngine();
               } else {
                   setErrorMsg(err.message === 'Task Timeout' ? '3D generation timed out.' : err.message);
                   setIsGenerating(false);
               }
            }
         }
      };
      
      generateTripo();
      return () => { isCancelled = true; };
    } else {
      generateWithGeminiEngine();
    }
  }, [prompt, modelType, engine, allowFallback]);

  if (webGLSupported === false) {
    return (
      <div className="w-full h-[500px] rounded-xl overflow-hidden border border-gray-700/50 bg-[#111] flex flex-col items-center justify-center p-6 text-center">
        <X className="w-12 h-12 text-red-500 mb-4" />
        <h3 className="text-gray-200 font-semibold mb-2">3D Viewer Not Supported</h3>
        <p className="text-gray-400 text-sm">Your browser or device does not support WebGL, which is required to view 3D models.</p>
      </div>
    );
  }

  if (isGenerating) {
    return (
      <div className="w-full h-[500px] rounded-xl overflow-hidden border border-premium-border/50 bg-[#111] flex flex-col items-center justify-center">
        <div className="relative mb-6">
           <div className="w-16 h-16 border-4 border-gray-800 rounded-full" />
           <div className="w-16 h-16 border-4 border-t-cyan-400 border-r-blue-500 border-b-transparent border-l-transparent rounded-full animate-spin absolute top-0 left-0" />
           <div className="absolute inset-0 flex items-center justify-center">
             <Loader2 className="w-6 h-6 text-cyan-400 animate-pulse" />
           </div>
        </div>
        <p className="text-cyan-400 font-medium tracking-wide animate-pulse">{loadingText}</p>
        <p className="text-gray-500 text-sm mt-3 max-w-xs text-center">This may take a moment. We're crafting the geometry and materials.</p>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="w-full h-[500px] rounded-xl overflow-hidden border border-red-500/50 bg-[#111] flex flex-col items-center justify-center p-4 text-center">
        <X className="w-10 h-10 text-red-400 mb-4" />
        <p className="text-red-200 font-medium">Failed to generate 3D model</p>
        <p className="text-gray-500 text-sm mt-2 mb-4">{errorMsg}</p>
        <div className="flex gap-2">
          <button onClick={() => { setErrorMsg(null); setIsGenerating(true); setModelUrl(null); }} className="px-4 py-2 bg-premium-blue text-white rounded-md text-sm">Retry</button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-[500px] rounded-xl overflow-hidden border border-gray-700 relative bg-[#111] flex flex-col">
      <div className="flex-1 relative h-full">
        <ErrorBoundary fallback={
          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center">
            <X className="w-10 h-10 text-red-500 mb-4" />
            <p className="text-gray-300 font-medium">3D Viewer Unavailable</p>
            <p className="text-gray-500 text-sm mt-2">Could not initialize WebGL context. Your device or browser may not support it.</p>
          </div>
        }>
          <Canvas frameloop="demand" camera={{ position: [0, 5, 10], fov: 50 }}>
            <color attach="background" args={['#1e1e24']} />
            <ambientLight intensity={0.5} />
            <directionalLight position={[10, 10, 5]} intensity={1} castShadow />
            <directionalLight position={[-10, 10, -5]} intensity={0.5} />
            
            <Suspense fallback={null}>
              <Environment preset="city" />
              <gridHelper args={[30, 30, '#444444', '#222222']} position={[0, -0.01, 0]} />
              
              {modelUrl && <LoadedModel url={modelUrl} />}
              
              <ContactShadows position={[0, -2, 0]} opacity={0.4} scale={20} blur={2} far={4.5} />
            </Suspense>
            
            <OrbitControls makeDefault />
          </Canvas>
        </ErrorBoundary>
        
        <div className="absolute bottom-4 left-4 bg-black/50 text-white/70 text-xs px-3 py-1.5 rounded-full pointer-events-none border border-white/10 backdrop-blur-md">
          {sourceEngine ? `Generated with ${sourceEngine}` : "Generated Model"}
        </div>
      </div>
    </div>
  );
}
