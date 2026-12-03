import React, { useState, useRef, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "motion/react";
import { X, RefreshCw, Check, Camera, AlertCircle, Sparkles } from "lucide-react";

export interface CameraCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
  onFallbackNativeCamera?: () => void;
  isDarkMode?: boolean;
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  isOpen,
  onClose,
  onCapture,
  onFallbackNativeCamera,
  isDarkMode = true,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [hasMultipleCameras, setHasMultipleCameras] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isLoadingCamera, setIsLoadingCamera] = useState<boolean>(false);
  const [isFlashing, setIsFlashing] = useState<boolean>(false);

  // Stop camera tracks cleanly
  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Check if multiple camera devices exist
  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then((devices) => {
      const videoDevices = devices.filter((d) => d.kind === "videoinput");
      setHasMultipleCameras(videoDevices.length > 1);
    }).catch(() => {});
  }, []);

  // Start camera stream
  const startCamera = useCallback(async (facing: "environment" | "user") => {
    stopStream();
    setCameraError(null);
    setIsLoadingCamera(true);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera is not directly supported in this browser. Please use the device camera option.");
      setIsLoadingCamera(false);
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
      } catch (firstErr) {
        // Fallback to any available video stream
        console.warn("Retrying with generic video constraints:", firstErr);
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        try {
          await videoRef.current.play();
        } catch (playErr) {
          console.warn("Video play error:", playErr);
        }
      }
      setIsLoadingCamera(false);
    } catch (err: any) {
      console.warn("Camera access denied or unavailable:", err);
      setIsLoadingCamera(false);
      if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
        setCameraError("Camera permission was denied. Please allow camera access in your browser settings or use the system camera below.");
      } else if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
        setCameraError("No camera device was detected on your system.");
      } else {
        setCameraError("Could not start camera feed. You can take a photo using your system camera below.");
      }
    }
  }, [stopStream]);

  // Handle open / close lifecycle
  useEffect(() => {
    if (isOpen) {
      setCapturedDataUrl(null);
      setCapturedBlob(null);
      startCamera(facingMode);
    } else {
      stopStream();
    }
    return () => {
      stopStream();
    };
  }, [isOpen, startCamera, facingMode, stopStream]);

  // Capture current frame from video
  const takePhoto = () => {
    if (!videoRef.current || !streamRef.current) return;
    const video = videoRef.current;
    if (video.videoWidth === 0 || video.videoHeight === 0) return;

    // Trigger visual shutter flash
    setIsFlashing(true);
    setTimeout(() => setIsFlashing(false), 150);

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // If front camera, flip horizontally for mirror consistency
    if (facingMode === "user") {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
    setCapturedDataUrl(dataUrl);

    canvas.toBlob(
      (blob) => {
        if (blob) {
          setCapturedBlob(blob);
        }
      },
      "image/jpeg",
      0.92
    );

    // Pause video while previewing
    try {
      video.pause();
    } catch {
      // ignore
    }
  };

  // Retake photo
  const handleRetake = () => {
    setCapturedDataUrl(null);
    setCapturedBlob(null);
    if (videoRef.current) {
      videoRef.current.play().catch(() => {});
    }
  };

  // Confirm photo
  const handleConfirm = () => {
    if (!capturedBlob && !capturedDataUrl) return;

    const fileName = `camera_photo_${Date.now()}.jpg`;
    let file: File;
    if (capturedBlob) {
      file = new File([capturedBlob], fileName, { type: "image/jpeg" });
    } else if (capturedDataUrl) {
      // Convert data URL to Blob/File
      const arr = capturedDataUrl.split(",");
      const mime = arr[0].match(/:(.*?);/)?.[1] || "image/jpeg";
      const bstr = atob(arr[1]);
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
      }
      file = new File([u8arr], fileName, { type: mime });
    } else {
      return;
    }

    stopStream();
    onCapture(file);
    onClose();
  };

  // Toggle front/back camera
  const handleSwitchCamera = () => {
    const nextFacing = facingMode === "environment" ? "user" : "environment";
    setFacingMode(nextFacing);
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md">
        {/* Modal Container */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ duration: 0.2 }}
          className="relative w-full h-full sm:h-auto sm:max-w-md md:max-w-lg sm:rounded-3xl overflow-hidden bg-black flex flex-col justify-between shadow-2xl border border-white/10"
          style={{ maxHeight: "100dvh" }}
        >
          {/* Header Bar */}
          <div className="absolute top-0 inset-x-0 z-20 flex items-center justify-between p-4 bg-gradient-to-b from-black/80 via-black/40 to-transparent">
            <div className="flex items-center gap-2 text-white">
              <Camera className="w-5 h-5 text-blue-400" />
              <span className="text-sm font-semibold tracking-wide">
                {capturedDataUrl ? "Preview Photo" : "Camera Viewfinder"}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                stopStream();
                onClose();
              }}
              className="w-9 h-9 rounded-full bg-white/20 hover:bg-white/30 text-white flex items-center justify-center transition-colors backdrop-blur-md cursor-pointer"
              title="Close camera"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Flash Effect */}
          {isFlashing && (
            <div className="absolute inset-0 z-30 bg-white pointer-events-none animate-out fade-out duration-150" />
          )}

          {/* Viewfinder or Preview Area */}
          <div className="relative w-full flex-1 min-h-[360px] sm:min-h-[460px] flex items-center justify-center overflow-hidden bg-neutral-950">
            {/* Live Video */}
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover transition-opacity duration-200 ${
                capturedDataUrl ? "hidden" : "block"
              } ${facingMode === "user" ? "scale-x-[-1]" : ""}`}
            />

            {/* Captured Still Preview */}
            {capturedDataUrl && (
              <img
                src={capturedDataUrl}
                alt="Captured still"
                className="w-full h-full object-cover animate-in fade-in duration-200"
              />
            )}

            {/* Camera Loading Overlay */}
            {isLoadingCamera && !capturedDataUrl && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 text-white gap-3 z-10">
                <RefreshCw className="w-8 h-8 animate-spin text-blue-400" />
                <span className="text-sm font-medium text-gray-300">Starting Camera...</span>
              </div>
            )}

            {/* Camera Error / Fallback State */}
            {cameraError && !capturedDataUrl && (
              <div className="absolute inset-0 p-6 flex flex-col items-center justify-center text-center bg-neutral-900/90 text-white z-10">
                <AlertCircle className="w-12 h-12 text-amber-400 mb-3" />
                <h3 className="text-base font-bold mb-1">Direct Camera Feed Unavailable</h3>
                <p className="text-xs text-gray-300 mb-6 max-w-xs">{cameraError}</p>

                {onFallbackNativeCamera && (
                  <button
                    type="button"
                    onClick={() => {
                      stopStream();
                      onClose();
                      onFallbackNativeCamera();
                    }}
                    className="px-5 py-2.5 rounded-full bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-sm font-medium flex items-center gap-2 shadow-lg transition-transform active:scale-95 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    Open Native Camera
                  </button>
                )}
              </div>
            )}

            {/* Viewfinder Rule-of-Thirds Grid Guides (subtle) */}
            {!capturedDataUrl && !cameraError && (
              <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-8 opacity-25">
                <div className="w-full h-px border-t border-dashed border-white/60" />
                <div className="w-full h-px border-t border-dashed border-white/60" />
              </div>
            )}
          </div>

          {/* Bottom Controls Bar */}
          <div className="relative z-20 p-5 bg-gradient-to-t from-black via-black/90 to-transparent flex items-center justify-around">
            {capturedDataUrl ? (
              // Preview Controls: Retake & Use Photo
              <div className="w-full flex items-center justify-between px-4 gap-4">
                <button
                  type="button"
                  onClick={handleRetake}
                  className="flex-1 py-3 px-4 rounded-full bg-white/15 hover:bg-white/25 active:bg-white/30 text-white text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  Retake
                </button>

                <button
                  type="button"
                  onClick={handleConfirm}
                  className="flex-1 py-3 px-4 rounded-full bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-sm font-semibold transition-all flex items-center justify-center gap-2 shadow-lg shadow-blue-500/30 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  Use Photo
                </button>
              </div>
            ) : (
              // Live Shooting Controls: Flip Camera, Shutter Button, System Camera Fallback
              <div className="w-full flex items-center justify-between px-6">
                {/* Switch Camera Button */}
                <div className="w-12 flex justify-center">
                  {hasMultipleCameras ? (
                    <button
                      type="button"
                      onClick={handleSwitchCamera}
                      className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-transform active:scale-90 cursor-pointer"
                      title="Flip front/rear camera"
                    >
                      <RefreshCw className="w-5 h-5" />
                    </button>
                  ) : (
                    <div className="w-11 h-11" />
                  )}
                </div>

                {/* Shutter Button */}
                <button
                  type="button"
                  onClick={takePhoto}
                  disabled={isLoadingCamera || Boolean(cameraError)}
                  className="w-18 h-18 rounded-full border-4 border-white flex items-center justify-center bg-transparent hover:scale-105 active:scale-95 transition-transform disabled:opacity-40 cursor-pointer shadow-lg p-1"
                  title="Take photo"
                >
                  <div className="w-full h-full rounded-full bg-white hover:bg-gray-100 transition-colors" />
                </button>

                {/* Direct Native Camera trigger button if needed */}
                <div className="w-12 flex justify-center">
                  {onFallbackNativeCamera && (
                    <button
                      type="button"
                      onClick={() => {
                        stopStream();
                        onClose();
                        onFallbackNativeCamera();
                      }}
                      className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-transform active:scale-90 cursor-pointer"
                      title="Open device camera app"
                    >
                      <Camera className="w-5 h-5 text-gray-300" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
export default CameraCaptureModal;
