import React, { useState, useEffect, useRef } from "react";
import { motion } from "motion/react";
import { Download, Share2, RefreshCw, Play, Pause, Image as ImageIcon, Volume2, VolumeX, AlertTriangle } from "lucide-react";

const safeDecode = (val?: string) => {
    if (!val) return "";
    try {
        return decodeURIComponent(val);
    } catch {
        return val;
    }
};

export const GeneratingVideoCard = ({ prompt, error, errorMsg, provider }: { prompt?: string, error?: boolean, errorMsg?: string, provider?: string }) => {
    const [step, setStep] = useState(0);
    const steps = ["Preparing...", "Creating your video...", `Creating with ${provider || 'Adi Video Engine'}...`, "Loading your Video..."];
    
    useEffect(() => {
        if (error) return;
        const interval = setInterval(() => {
            setStep((s) => {
                if (s + 1 >= steps.length) {
                    clearInterval(interval);
                    return s;
                }
                return s + 1;
            });
        }, 4000);
        return () => clearInterval(interval);
    }, [error, steps.length]);

    if (error) {
        return (
            <div className="flex flex-col gap-3 p-4 bg-red-900/20 border border-red-500/50 rounded-xl text-red-200 my-4 w-fit max-w-[360px]">
                <div className="flex items-center gap-2 font-bold"><span className="text-xl">⚠️</span> Failed to generate video</div>
                <div className="text-sm opacity-90">{safeDecode(errorMsg) || "Unknown error"}</div>
                {prompt && <div className="text-xs opacity-60 mt-1 line-clamp-2">Prompt: {safeDecode(prompt)}</div>}
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-4 p-5 bg-premium-dark rounded-xl border border-premium-border/50 text-premium-text shadow-sm my-4 w-fit min-w-[280px]">
            <div className="flex items-center gap-4">
                <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1.5, ease: "linear" }} className="drop-shadow-[0_0_8px_rgba(186,98,248,0.8)]">
                    <svg className="w-6 h-6 text-premium-blue fill-current" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                        <path d="M12 0C12 6.627 17.373 12 24 12C17.373 12 12 17.373 12 24C12 17.373 6.627 12 0 12C6.627 12 12 6.627 12 0Z" />
                    </svg>
                </motion.div>
                <div className="flex flex-col">
                   <span className="text-sm font-bold text-premium-blue animate-pulse">{steps[step]}</span>
                   <span className="text-[10px] text-premium-text-dim mt-1">This may take up to a minute...</span>
                </div>
            </div>
        </div>
    );
};

export const GeneratedVideoCard = ({ src, prompt, onRegenerate, provider }: { src: string, prompt?: string, onRegenerate?: () => void, provider?: string }) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const [isPlaying, setIsPlaying] = useState(true);
    const [isMuted, setIsMuted] = useState(true);
    const [isDownloading, setIsDownloading] = useState(false);
    const [hasPlaybackError, setHasPlaybackError] = useState(false);

    const decodedPrompt = safeDecode(prompt);
    const decodedProvider = safeDecode(provider);

    const togglePlay = () => {
        if (!videoRef.current || hasPlaybackError) return;
        if (videoRef.current.paused) {
            videoRef.current.play().catch(() => {});
        } else {
            videoRef.current.pause();
        }
    };

    const toggleMute = () => {
        if (!videoRef.current) return;
        const nextMuted = !isMuted;
        videoRef.current.muted = nextMuted;
        setIsMuted(nextMuted);
    };

    const handleReplay = () => {
        if (!videoRef.current || hasPlaybackError) return;
        videoRef.current.currentTime = 0;
        videoRef.current.play().catch(() => {});
        setIsPlaying(true);
    };

    const handleDownload = async () => {
        setIsDownloading(true);
        try {
            const { resolveApiUrl } = await import('../config/api');
            const response = await fetch(resolveApiUrl(src));
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `adi-video-${Date.now()}.mp4`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (error) {
            console.error("Download failed", error);
        } finally {
            setIsDownloading(false);
        }
    };

    const handleShare = async () => {
        if (navigator.share && src && !src.startsWith('blob:')) {
            try {
                await navigator.share({
                    title: 'Adi AI Video',
                    text: decodedPrompt || 'Generated with Adi AI',
                    url: src
                });
            } catch (err) {
                console.error("Share failed", err);
            }
        }
    };

    return (
        <div className="relative flex flex-col gap-3 my-4 max-w-full md:max-w-[420px] bg-premium-dark/50 p-2.5 rounded-xl border border-premium-border/50 shadow-lg group">
            <div className="relative rounded-lg overflow-hidden bg-black aspect-video flex items-center justify-center">
                {hasPlaybackError ? (
                    <div className="flex flex-col items-center justify-center gap-2 p-4 text-center text-red-200">
                        <AlertTriangle className="w-6 h-6 text-amber-400" />
                        <p className="text-xs font-medium">Unable to play video clip in this session.</p>
                        {onRegenerate && (
                            <button
                                onClick={onRegenerate}
                                className="mt-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-premium-blue/20 text-premium-blue hover:bg-premium-blue/30 transition-colors cursor-pointer"
                            >
                                Retry Generation
                            </button>
                        )}
                    </div>
                ) : (
                    <video 
                        ref={videoRef}
                        src={src} 
                        className="w-full h-full object-contain"
                        autoPlay
                        muted={isMuted}
                        controls
                        loop
                        playsInline
                        onPlay={() => setIsPlaying(true)}
                        onPause={() => setIsPlaying(false)}
                        onError={() => {
                            setIsPlaying(false);
                            setHasPlaybackError(true);
                        }}
                    />
                )}
                
                {/* Watermark overlay at very right bottom */}
                <div className="absolute top-2 right-2 pointer-events-none opacity-80 flex items-center gap-1 drop-shadow-md">
                   <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 2, ease: "linear" }}>
                       <svg className="w-4 h-4 text-white fill-current" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                           <path d="M12 0C12 6.627 17.373 12 24 12C17.373 12 12 17.373 12 24C12 17.373 6.627 12 0 12C6.627 12 12 6.627 12 0Z" />
                       </svg>
                   </motion.div>
                </div>
            </div>
            
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-1.5">
                    <button onClick={togglePlay} disabled={hasPlaybackError} className="p-2 hover:bg-premium-border/50 rounded-lg text-premium-text transition-colors disabled:opacity-40" title={isPlaying ? "Pause" : "Play"}>
                        {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    </button>
                    <button onClick={handleReplay} disabled={hasPlaybackError} className="p-2 hover:bg-premium-border/50 rounded-lg text-premium-text transition-colors disabled:opacity-40" title="Replay">
                        <RefreshCw className="w-4 h-4" />
                    </button>
                    <button onClick={toggleMute} disabled={hasPlaybackError} className="p-2 hover:bg-premium-border/50 rounded-lg text-premium-text transition-colors disabled:opacity-40" title={isMuted ? "Unmute" : "Mute"}>
                        {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                </div>
                
                <div className="flex items-center gap-2">
                    <button onClick={handleDownload} disabled={isDownloading || hasPlaybackError} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium hover:bg-premium-border/50 rounded-lg text-premium-text transition-colors disabled:opacity-50">
                        <Download className="w-3.5 h-3.5" />
                        Save to Gallery
                    </button>
                    {navigator.share && src && !src.startsWith('blob:') && (
                        <button onClick={handleShare} className="p-2 hover:bg-premium-border/50 rounded-lg text-premium-text transition-colors" title="Share">
                            <Share2 className="w-4 h-4" />
                        </button>
                    )}
                    {onRegenerate && (
                        <button onClick={onRegenerate} className="p-2 hover:bg-premium-blue/20 hover:text-premium-blue rounded-lg text-premium-text transition-colors" title="Generate Again">
                            <ImageIcon className="w-4 h-4" />
                        </button>
                    )}
                </div>
            </div>
            
            {(decodedPrompt || decodedProvider) && (
                <div className="px-2 pb-1">
                    {decodedPrompt && <p className="text-[10px] text-premium-text-dim line-clamp-2" title={decodedPrompt}>{decodedPrompt}</p>}
                    {decodedProvider && <p className="text-[10px] text-premium-blue mt-1">Generated with {decodedProvider}</p>}
                </div>
            )}
        </div>
    );
};
