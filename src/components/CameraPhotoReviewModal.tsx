import React, { useState, useRef, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  X,
  Crop,
  Scissors,
  RotateCw,
  RefreshCw,
  Upload,
  Check,
  Undo2,
  Sparkles
} from "lucide-react";

export interface CameraPhotoReviewModalProps {
  isOpen: boolean;
  imageFile: File | null;
  onClose: () => void;
  onRetry: () => void;
  onUpload: (croppedFile: File) => void;
  isDarkMode?: boolean;
}

interface CropRect {
  x: number; // percentage 0 - 100
  y: number; // percentage 0 - 100
  width: number; // percentage 0 - 100
  height: number; // percentage 0 - 100
}

export const CameraPhotoReviewModal: React.FC<CameraPhotoReviewModalProps> = ({
  isOpen,
  imageFile,
  onClose,
  onRetry,
  onUpload,
  isDarkMode = true,
}) => {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [isCropMode, setIsCropMode] = useState<boolean>(false);
  const [rotation, setRotation] = useState<number>(0);
  const [cropRect, setCropRect] = useState<CropRect>({ x: 5, y: 5, width: 90, height: 90 });
  const [aspectRatio, setAspectRatio] = useState<"free" | "1:1" | "4:3" | "16:9">("free");
  const [isUploading, setIsUploading] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{
    isDragging: boolean;
    dragType: "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w" | null;
    startX: number;
    startY: number;
    startCrop: CropRect;
  }>({
    isDragging: false,
    dragType: null,
    startX: 0,
    startY: 0,
    startCrop: { x: 5, y: 5, width: 90, height: 90 },
  });

  // Create preview object URL from imageFile
  useEffect(() => {
    if (!imageFile) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setImageUrl(url);
    setRotation(0);
    setIsCropMode(false);
    setCropRect({ x: 5, y: 5, width: 90, height: 90 });

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [imageFile]);

  // Handle aspect ratio constraint updates
  const applyAspectRatio = useCallback((ratio: "free" | "1:1" | "4:3" | "16:9") => {
    setAspectRatio(ratio);
    if (ratio === "free") return;

    let targetRatio = 1;
    if (ratio === "1:1") targetRatio = 1;
    if (ratio === "4:3") targetRatio = 4 / 3;
    if (ratio === "16:9") targetRatio = 16 / 9;

    setCropRect((prev) => {
      let newW = prev.width;
      let newH = newW / targetRatio;
      if (prev.y + newH > 98) {
        newH = 98 - prev.y;
        newW = newH * targetRatio;
      }
      return {
        ...prev,
        width: Math.max(20, Math.min(95, newW)),
        height: Math.max(20, Math.min(95, newH)),
      };
    });
  }, []);

  // Handle Rotate
  const handleRotate = () => {
    setRotation((prev) => (prev + 90) % 360);
  };

  // Perform "Cut" / "Crop" apply to cut the image right away
  const handleCut = async () => {
    if (!imageRef.current || !imageUrl) return;
    try {
      const img = imageRef.current;
      const naturalW = img.naturalWidth;
      const naturalH = img.naturalHeight;
      if (!naturalW || !naturalH) return;

      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // Calculate pixel crop coordinates
      const pixelX = (cropRect.x / 100) * naturalW;
      const pixelY = (cropRect.y / 100) * naturalH;
      const pixelW = (cropRect.width / 100) * naturalW;
      const pixelH = (cropRect.height / 100) * naturalH;

      canvas.width = Math.max(1, Math.round(pixelW));
      canvas.height = Math.max(1, Math.round(pixelH));

      // Draw cropped area
      ctx.drawImage(
        img,
        pixelX,
        pixelY,
        pixelW,
        pixelH,
        0,
        0,
        canvas.width,
        canvas.height
      );

      const croppedDataUrl = canvas.toDataURL("image/jpeg", 0.95);
      setImageUrl(croppedDataUrl);
      // Reset crop rect to full image
      setCropRect({ x: 5, y: 5, width: 90, height: 90 });
      setIsCropMode(false);
    } catch (err) {
      console.warn("Cut operation error:", err);
    }
  };

  // Touch and mouse handlers for resizing / moving crop boundary
  const handlePointerDown = (
    e: React.PointerEvent,
    dragType: "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w"
  ) => {
    e.stopPropagation();
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);

    dragRef.current = {
      isDragging: true,
      dragType,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...cropRect },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.isDragging || !dragRef.current.dragType || !containerRef.current) return;

    const bounds = containerRef.current.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return;

    const deltaXPercent = ((e.clientX - dragRef.current.startX) / bounds.width) * 100;
    const deltaYPercent = ((e.clientY - dragRef.current.startY) / bounds.height) * 100;
    const initial = dragRef.current.startCrop;
    const type = dragRef.current.dragType;

    let newX = initial.x;
    let newY = initial.y;
    let newW = initial.width;
    let newH = initial.height;

    const minSize = 15;

    if (type === "move") {
      newX = Math.max(0, Math.min(100 - initial.width, initial.x + deltaXPercent));
      newY = Math.max(0, Math.min(100 - initial.height, initial.y + deltaYPercent));
    } else {
      if (type.includes("w")) {
        const potentialW = initial.width - deltaXPercent;
        if (potentialW >= minSize && initial.x + deltaXPercent >= 0) {
          newX = initial.x + deltaXPercent;
          newW = potentialW;
        }
      }
      if (type.includes("e")) {
        const potentialW = initial.width + deltaXPercent;
        if (potentialW >= minSize && initial.x + potentialW <= 100) {
          newW = potentialW;
        }
      }
      if (type.includes("n")) {
        const potentialH = initial.height - deltaYPercent;
        if (potentialH >= minSize && initial.y + deltaYPercent >= 0) {
          newY = initial.y + deltaYPercent;
          newH = potentialH;
        }
      }
      if (type.includes("s")) {
        const potentialH = initial.height + deltaYPercent;
        if (potentialH >= minSize && initial.y + potentialH <= 100) {
          newH = potentialH;
        }
      }
    }

    setCropRect({
      x: Math.max(0, Math.min(100 - minSize, newX)),
      y: Math.max(0, Math.min(100 - minSize, newY)),
      width: Math.max(minSize, Math.min(100 - newX, newW)),
      height: Math.max(minSize, Math.min(100 - newY, newH)),
    });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (dragRef.current.isDragging) {
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
      dragRef.current.isDragging = false;
      dragRef.current.dragType = null;
    }
  };

  // Perform Final Upload with applied crop/rotation
  const handleUploadClick = async () => {
    if (!imageRef.current || !imageUrl || isUploading) return;
    setIsUploading(true);

    try {
      const img = imageRef.current;
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");

      const naturalW = img.naturalWidth;
      const naturalH = img.naturalHeight;

      // If in crop mode or crop has been adjusted, take the cropped area
      let sourceX = 0;
      let sourceY = 0;
      let sourceW = naturalW;
      let sourceH = naturalH;

      if (isCropMode) {
        sourceX = Math.round((cropRect.x / 100) * naturalW);
        sourceY = Math.round((cropRect.y / 100) * naturalH);
        sourceW = Math.round((cropRect.width / 100) * naturalW);
        sourceH = Math.round((cropRect.height / 100) * naturalH);
      }

      // Handle rotation
      const rad = (rotation * Math.PI) / 180;
      if (rotation % 180 !== 0) {
        canvas.width = sourceH;
        canvas.height = sourceW;
      } else {
        canvas.width = sourceW;
        canvas.height = sourceH;
      }

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);

      ctx.drawImage(
        img,
        sourceX,
        sourceY,
        sourceW,
        sourceH,
        -sourceW / 2,
        -sourceH / 2,
        sourceW,
        sourceH
      );
      ctx.restore();

      const blob: Blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (b) => {
            if (b) resolve(b);
            else reject(new Error("Failed to generate image blob"));
          },
          "image/jpeg",
          0.92
        );
      });

      const fileName = imageFile?.name
        ? imageFile.name.replace(/\.[^/.]+$/, "") + "_cropped.jpg"
        : `camera_photo_${Date.now()}.jpg`;

      const finalFile = new File([blob], fileName, { type: "image/jpeg" });
      onUpload(finalFile);
      onClose();
    } catch (err) {
      console.error("Upload error:", err);
      // Fallback: upload original file directly
      if (imageFile) {
        onUpload(imageFile);
        onClose();
      }
    } finally {
      setIsUploading(false);
    }
  };

  if (!isOpen || !imageUrl) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 select-none overflow-hidden touch-none">
        {/* Main Modal Shell */}
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.96 }}
          transition={{ duration: 0.2 }}
          className="relative w-full h-full max-w-2xl flex flex-col justify-between overflow-hidden"
          style={{ height: "100dvh" }}
        >
          {/* ================= TOP BAR (Crop & Cut Options) ================= */}
          <div className="relative z-30 pt-3 pb-2 px-4 flex items-center justify-between bg-gradient-to-b from-black/90 via-black/60 to-transparent">
            {/* Close / Cancel Button */}
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 active:bg-white/30 text-white flex items-center justify-center transition-colors cursor-pointer"
              title="Cancel and close"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Top Center: Crop & Cut Actions */}
            <div className="flex items-center gap-2 bg-neutral-900/90 border border-white/15 px-2 py-1 rounded-full shadow-lg backdrop-blur-md">
              {/* Crop Option */}
              <button
                type="button"
                onClick={() => setIsCropMode((prev) => !prev)}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  isCropMode
                    ? "bg-blue-600 text-white shadow-md shadow-blue-500/30"
                    : "text-gray-200 hover:text-white hover:bg-white/10"
                }`}
                title="Crop photo boundary"
              >
                <Crop className="w-4 h-4" />
                <span>Crop</span>
              </button>

              {/* Cut Option */}
              <button
                type="button"
                onClick={handleCut}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold text-gray-200 hover:text-white hover:bg-white/10 active:bg-white/20 transition-all cursor-pointer"
                title="Cut to selected crop frame"
              >
                <Scissors className="w-4 h-4 text-amber-400" />
                <span>Cut</span>
              </button>

              {/* Rotate Quick Action */}
              <button
                type="button"
                onClick={handleRotate}
                className="p-1.5 rounded-full text-gray-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                title="Rotate 90 degrees"
              >
                <RotateCw className="w-4 h-4" />
              </button>
            </div>

            {/* Spacer for balance */}
            <div className="w-10 h-10 flex items-center justify-center" />
          </div>

          {/* Sub-toolbar if Crop Mode is active */}
          {isCropMode && (
            <div className="relative z-20 px-4 py-1.5 flex items-center justify-center gap-2 bg-black/60 text-xs">
              <span className="text-gray-400 mr-1 text-[11px]">Ratio:</span>
              {(["free", "1:1", "4:3", "16:9"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => applyAspectRatio(r)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    aspectRatio === r
                      ? "bg-white text-black font-semibold"
                      : "bg-white/10 text-gray-300 hover:bg-white/20"
                  }`}
                >
                  {r.toUpperCase()}
                </button>
              ))}
            </div>
          )}

          {/* ================= CENTER VIEWPORT (IMAGE & CROP OVERLAY) ================= */}
          <div
            ref={containerRef}
            className="relative flex-1 w-full flex items-center justify-center overflow-hidden p-3"
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          >
            <div className="relative max-w-full max-h-full flex items-center justify-center">
              {/* Display Image */}
              <img
                ref={imageRef}
                src={imageUrl}
                alt="Captured Camera Preview"
                style={{
                  transform: `rotate(${rotation}deg)`,
                  transition: "transform 0.2s ease-out",
                  maxHeight: isCropMode ? "68vh" : "75vh",
                }}
                className="max-w-full object-contain pointer-events-none rounded-lg shadow-2xl"
              />

              {/* Interactive Crop Frame Overlay */}
              {isCropMode && (
                <div
                  className="absolute inset-0 pointer-events-auto"
                  style={{
                    transform: `rotate(${rotation}deg)`,
                  }}
                >
                  {/* Shaded Backdrop Outside Crop Box */}
                  <div
                    className="absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.65)] cursor-move"
                    style={{
                      left: `${cropRect.x}%`,
                      top: `${cropRect.y}%`,
                      width: `${cropRect.width}%`,
                      height: `${cropRect.height}%`,
                    }}
                    onPointerDown={(e) => handlePointerDown(e, "move")}
                  >
                    {/* Grid lines (Rule of Thirds) */}
                    <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                      <div className="border-r border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div className="border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div className="border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div className="border-r border-b border-white/30" />
                      <div />
                    </div>

                    {/* Corner Handles */}
                    <div
                      onPointerDown={(e) => handlePointerDown(e, "nw")}
                      className="absolute -top-2.5 -left-2.5 w-6 h-6 border-t-3 border-l-3 border-white bg-transparent cursor-nwse-resize z-20"
                    />
                    <div
                      onPointerDown={(e) => handlePointerDown(e, "ne")}
                      className="absolute -top-2.5 -right-2.5 w-6 h-6 border-t-3 border-r-3 border-white bg-transparent cursor-nesw-resize z-20"
                    />
                    <div
                      onPointerDown={(e) => handlePointerDown(e, "sw")}
                      className="absolute -bottom-2.5 -left-2.5 w-6 h-6 border-b-3 border-l-3 border-white bg-transparent cursor-nesw-resize z-20"
                    />
                    <div
                      onPointerDown={(e) => handlePointerDown(e, "se")}
                      className="absolute -bottom-2.5 -right-2.5 w-6 h-6 border-b-3 border-r-3 border-white bg-transparent cursor-nwse-resize z-20"
                    />

                    {/* Edge Midpoint Indicators */}
                    <div
                      onPointerDown={(e) => handlePointerDown(e, "n")}
                      className="absolute -top-1 left-1/2 -translate-x-1/2 w-8 h-2 bg-white/80 rounded-full cursor-ns-resize"
                    />
                    <div
                      onPointerDown={(e) => handlePointerDown(e, "s")}
                      className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-8 h-2 bg-white/80 rounded-full cursor-ns-resize"
                    />
                    <div
                      onPointerDown={(e) => handlePointerDown(e, "w")}
                      className="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-8 bg-white/80 rounded-full cursor-ew-resize"
                    />
                    <div
                      onPointerDown={(e) => handlePointerDown(e, "e")}
                      className="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-8 bg-white/80 rounded-full cursor-ew-resize"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ================= BOTTOM BAR (Retry & Upload Options) ================= */}
          <div className="relative z-30 px-6 py-4 bg-gradient-to-t from-black via-black/90 to-transparent flex items-center justify-between gap-4">
            {/* Retry Option */}
            <button
              type="button"
              onClick={onRetry}
              disabled={isUploading}
              className="flex-1 py-3.5 px-5 rounded-full bg-white/15 hover:bg-white/25 active:bg-white/30 text-white text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md disabled:opacity-50"
            >
              <RefreshCw className="w-4 h-4 text-gray-200" />
              <span>Retry</span>
            </button>

            {/* Upload Option */}
            <button
              type="button"
              onClick={handleUploadClick}
              disabled={isUploading}
              className="flex-1 py-3.5 px-5 rounded-full bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-sm font-semibold transition-all flex items-center justify-center gap-2 shadow-lg shadow-blue-500/30 cursor-pointer disabled:opacity-50"
            >
              {isUploading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Uploading...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>Upload</span>
                </>
              )}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default CameraPhotoReviewModal;
