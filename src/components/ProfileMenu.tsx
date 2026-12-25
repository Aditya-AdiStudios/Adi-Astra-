import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, LogOut, Settings, Shield, Bug, Info, Mail, Gift, ArrowUpCircle, 
  UserCircle, Grid, Play, ShieldAlert, Cpu, ArrowLeft, Sparkles, Check,
  ExternalLink, Layers, Database, ChevronRight, ChevronDown, User, Brain, Plus, Trash2,
  Camera, AlertCircle, RefreshCw, Copy, History
} from 'lucide-react';
import { 
  UserMemoryData, 
  loadUserMemoryFromFirebase, 
  addUserMemoryFact, 
  deleteUserMemoryFact, 
  clearUserMemoryFromFirebase 
} from '../services/firebase';
import { validateFile, compressAndOptimizeImage } from '../utils/fileValidation';
import { uploadMediaFile } from '../services/mediaStorage';
import { ModelsCatalogSection } from './ModelsCatalogSection';
import { RELEASE_METADATA, RELEASE_CHANGELOG, type ReleaseChangelogEntry } from '../shared/releaseInfo';

interface ProfileMenuProps {
  isOpen: boolean;
  onClose: () => void;
  user: any;
  onLogout: () => void;
  onOpenSettings?: () => void;
  onOpenDeveloperMode?: () => void;
  isDarkMode?: boolean;
  currentTheme?: 'dark' | 'light' | 'system';
  accentColor?: string;
  adiEngine?: 'adi_ai' | 'gemini' | 'puter';
}

export default function ProfileMenu({ 
  isOpen, 
  onClose, 
  user, 
  onLogout,
  onOpenSettings,
  onOpenDeveloperMode,
  isDarkMode = true,
  currentTheme = 'system',
  accentColor = 'blue',
  adiEngine = 'adi_ai'
}: ProfileMenuProps) {
  const [activeScreen, setActiveScreen] = useState<'main' | 'personalization' | 'memories' | 'apps' | 'models' | 'about'>('main');
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [showTechnicalInfo, setShowTechnicalInfo] = useState<boolean>(false);
  const [copiedReleaseField, setCopiedReleaseField] = useState<string | null>(null);

  const handleCopyReleaseField = (field: string, value: string) => {
    try {
      navigator.clipboard?.writeText(value);
      setCopiedReleaseField(field);
      window.setTimeout(() => {
        setCopiedReleaseField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {}
  };
  const [referenceMemories, setReferenceMemories] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("adi_reference_memories");
      if (saved !== null) return saved === "true";
    }
    return true;
  });
  const [referenceChatHistory, setReferenceChatHistory] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("adi_reference_chat_history");
      if (saved !== null) return saved === "true";
    }
    return true;
  });

  const handleToggleReferenceMemories = () => {
    setReferenceMemories((prev) => {
      const next = !prev;
      try { localStorage.setItem("adi_reference_memories", String(next)); } catch {}
      return next;
    });
  };

  const handleToggleReferenceChatHistory = () => {
    setReferenceChatHistory((prev) => {
      const next = !prev;
      try { localStorage.setItem("adi_reference_chat_history", String(next)); } catch {}
      return next;
    });
  };
  
  // Developer Mode verification state
  const isAuthorizedDeveloperEmail = user?.email?.toLowerCase().trim() === "adistudios.ai.1010@gmail.com";
  const [showDevVerificationModal, setShowDevVerificationModal] = useState(false);
  const [devSecretInput, setDevSecretInput] = useState('');
  const [devVerifyError, setDevVerifyError] = useState<string | null>(null);

  const handleVerifyDevCode = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = devSecretInput.trim();
    if (trimmed === "adiaistudios8558" || trimmed === "adistudioscom8586") {
      setShowDevVerificationModal(false);
      setDevSecretInput('');
      setDevVerifyError(null);
      onClose();
      if (onOpenDeveloperMode) {
        onOpenDeveloperMode();
      }
    } else {
      setDevVerifyError("Invalid verification code. Access denied.");
    }
  };
  
  // Personalization state
  const [baseTone, setBaseTone] = useState<string>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("adi_personalization_tone");
        if (saved) return saved;
        const settings = localStorage.getItem("adi_settings");
        if (settings) {
          const parsed = JSON.parse(settings);
          if (parsed.baseTone) return parsed.baseTone;
        }
      } catch {}
    }
    return "Default (Balanced)";
  });

  const [customInstructions, setCustomInstructions] = useState<string>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("adi_custom_instructions");
        if (saved !== null) return saved;
        const settings = localStorage.getItem("adi_settings");
        if (settings) {
          const parsed = JSON.parse(settings);
          if (parsed.customInstructions) return parsed.customInstructions;
        }
      } catch {}
    }
    return "";
  });

  const [isSavingPersonalization, setIsSavingPersonalization] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  const [avatarUrl, setAvatarUrl] = useState<string | null>(() => {
    const raw = user?.photoURL || (typeof window !== "undefined" ? localStorage.getItem("adi_custom_avatar") : null);
    return typeof raw === "string" ? raw.replace(/=s\d+-c(?=$|[?&])/, "=s256-c").replace(/([?&])sz=\d+/, "$1sz=256") : raw;
  });
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [avatarErrorMessage, setAvatarErrorMessage] = useState<string | null>(null);
  const [avatarSuccessMessage, setAvatarSuccessMessage] = useState<string | null>(null);
  const avatarInputRef = React.useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (user?.photoURL) {
      setAvatarUrl(user.photoURL.replace(/=s\d+-c(?=$|[?&])/, "=s256-c").replace(/([?&])sz=\d+/, "$1sz=256"));
    }
  }, [user?.photoURL]);

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Strict profile picture validation (images only, max 10MB)
    const validation = validateFile(file, { context: 'profile', allowedCategories: ['image'], maxSizeMB: 10 });
    if (!validation.valid) {
      setAvatarErrorMessage(validation.error || 'Only image files are permitted.');
      if (avatarInputRef.current) avatarInputRef.current.value = "";
      return;
    }

    setAvatarErrorMessage(null);
    setIsUploadingAvatar(true);

    try {
      // Optimize & resize image smoothly to max 512x512
      const opt = await compressAndOptimizeImage(file, {
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.9,
      });

      setAvatarUrl(opt.dataUrl);
      try {
        localStorage.setItem("adi_custom_avatar", opt.dataUrl);
      } catch {}

      // Upload to media storage and update user profile
      if (user?.uid) {
        try {
          const meta = await uploadMediaFile(opt.blob, {
            fileName: `avatar_${Date.now()}.jpg`,
            userId: user.uid,
          });
          const photoToSave = meta?.downloadURL || opt.dataUrl;
          const { saveUserSettingsToFirebase } = await import('../services/firebase');
          await saveUserSettingsToFirebase(user.uid, { photoURL: photoToSave });
        } catch (syncErr) {
          console.warn("[ProfileMenu] Background avatar sync notice:", syncErr);
        }
      }

      setAvatarSuccessMessage("Profile photo updated successfully!");
      setTimeout(() => setAvatarSuccessMessage(null), 3500);
    } catch (err: any) {
      setAvatarErrorMessage(err?.message || "Failed to process profile photo. Please try another image.");
    } finally {
      setIsUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  };

  // Sync personalization from Firebase if user is logged in
  useEffect(() => {
    if (user?.uid) {
      import('../services/firebase').then(({ loadUserSettingsFromFirebase }) => {
        loadUserSettingsFromFirebase(user.uid).then((settings) => {
          if (settings) {
            if (settings.baseTone) {
              setBaseTone(settings.baseTone);
              try { localStorage.setItem("adi_personalization_tone", settings.baseTone); } catch {}
            }
            if (settings.customInstructions !== undefined) {
              setCustomInstructions(settings.customInstructions);
              try { localStorage.setItem("adi_custom_instructions", settings.customInstructions); } catch {}
            }
          }
        }).catch(() => {});
      });
    }
  }, [user?.uid]);

  const handleSavePersonalization = async () => {
    setIsSavingPersonalization(true);
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem("adi_personalization_tone", baseTone);
        localStorage.setItem("adi_custom_instructions", customInstructions);
        
        // Update general settings JSON as well
        try {
          const existingRaw = localStorage.getItem("adi_settings");
          const existing = existingRaw ? JSON.parse(existingRaw) : {};
          existing.baseTone = baseTone;
          existing.customInstructions = customInstructions;
          localStorage.setItem("adi_settings", JSON.stringify(existing));
        } catch {}

        // Dispatch live event so active services / chats pick it up immediately
        window.dispatchEvent(new CustomEvent("adi-personalization-changed", {
          detail: { baseTone, customInstructions }
        }));
      }

      // Sync to Firebase if authenticated
      if (user?.uid) {
        const { saveUserSettingsToFirebase } = await import('../services/firebase');
        await saveUserSettingsToFirebase(user.uid, {
          baseTone,
          customInstructions
        });
      }

      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);
    } catch (err) {
      console.warn("Error saving personalization:", err);
    } finally {
      setIsSavingPersonalization(false);
    }
  };

  // User Memory state from Firebase
  const [memoryData, setMemoryData] = useState<UserMemoryData | null>(null);
  const [newFactInput, setNewFactInput] = useState('');
  const [isLoadingMemory, setIsLoadingMemory] = useState(false);
  const [isUpdatingMemory, setIsUpdatingMemory] = useState(false);

  const loadMemories = async () => {
    if (!user?.uid) return;
    setIsLoadingMemory(true);
    try {
      const data = await loadUserMemoryFromFirebase(user.uid);
      setMemoryData(data);
    } catch (e) {
      console.warn("Failed to load user memory:", e);
    } finally {
      setIsLoadingMemory(false);
    }
  };

  useEffect(() => {
    if (activeScreen === 'memories' && user?.uid) {
      loadMemories();
    }
  }, [activeScreen, user?.uid]);

  const handleAddFact = async () => {
    if (!newFactInput.trim() || !user?.uid) return;
    setIsUpdatingMemory(true);
    try {
      const updated = await addUserMemoryFact(user.uid, newFactInput.trim());
      setMemoryData(updated);
      setNewFactInput('');
    } catch (e) {
      console.warn("Failed to add memory fact:", e);
    } finally {
      setIsUpdatingMemory(false);
    }
  };

  const handleDeleteFact = async (idx: number) => {
    if (!user?.uid) return;
    setIsUpdatingMemory(true);
    try {
      const updated = await deleteUserMemoryFact(user.uid, idx);
      setMemoryData(updated);
    } catch (e) {
      console.warn("Failed to delete memory fact:", e);
    } finally {
      setIsUpdatingMemory(false);
    }
  };

  const handleClearAllMemory = async () => {
    if (!user?.uid) return;
    setIsUpdatingMemory(true);
    try {
      await clearUserMemoryFromFirebase(user.uid);
      setMemoryData({ summary: "", memories: [], updatedAt: Date.now() });
    } catch (e) {
      console.warn("Failed to clear memory:", e);
    } finally {
      setIsUpdatingMemory(false);
    }
  };

  // Close on Escape key press
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // Theme-aware styles using theme design tokens
  const isDark = isDarkMode;
  const modalBg = "bg-premium-surface text-premium-text";
  const headerBg = "bg-premium-surface/90 border-premium-border";
  const cardBg = "bg-premium-sidebar border-premium-border divide-premium-border/60";
  const cardItemHover = "hover:bg-premium-border/40";
  const titleText = "text-premium-text";
  const dimText = "text-premium-text-dim";
  const avatarBg = "bg-premium-dark border-premium-border";
  const buttonCloseHover = "hover:bg-premium-border/50 text-premium-text-dim hover:text-premium-text";

  return (
    <div className={`fixed inset-0 z-[200] flex flex-col w-screen h-screen select-none overflow-hidden ${modalBg}`}>
      {/* Full-screen Top Header */}
      <header className={`px-4 sm:px-8 py-3.5 flex items-center justify-between border-b sticky top-0 md:backdrop-blur-md z-30 ${headerBg}`}>
        <div className="flex items-center gap-3">
          {activeScreen !== 'main' ? (
            <button 
              onClick={() => setActiveScreen('main')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border border-premium-border/60 transition-colors ${buttonCloseHover}`}
              aria-label="Back to Profile"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="text-xs sm:text-sm font-medium">Back</span>
            </button>
          ) : (
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 flex items-center justify-center">
                <img src="/logo.svg" alt="Adi AI Logo" className="w-7 h-7 object-contain" />
              </div>
              <span className="text-sm sm:text-base font-semibold tracking-tight">Adi AI Account</span>
            </div>
          )}
        </div>

        <div className="flex items-center">
          <h2 className={`font-semibold text-sm sm:text-base ${titleText}`}>
            {activeScreen === 'personalization' ? 'Personalization & Tone' 
             : activeScreen === 'memories' ? 'Memories & Context' 
             : activeScreen === 'apps' ? 'Connected Apps'
             : activeScreen === 'models' ? 'Adi Astra Models'
             : activeScreen === 'about' ? 'About Adi AI' : 'Profile Overview'}
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden sm:inline-flex text-[11px] font-mono text-premium-text-dim px-2 py-0.5 rounded border border-premium-border">
            ESC
          </span>
          <button 
            onClick={onClose}
            className={`p-2 rounded-xl border border-premium-border/60 transition-colors ${buttonCloseHover}`}
            aria-label="Close Profile"
            title="Close Profile (Esc)"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Full-screen Scrollable Content */}
      <div className="flex-1 overflow-y-auto chat-scroll w-full px-4 sm:px-6 md:px-10 py-6 sm:py-8">
        <div className="max-w-4xl mx-auto w-full flex flex-col gap-6">
          <AnimatePresence mode="wait">
            {activeScreen === 'main' && (
              <motion.div 
                key="main"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                className="flex flex-col gap-6"
              >
                {avatarErrorMessage && (
                  <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-2xl flex items-center justify-between text-xs text-red-400">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
                      <span>{avatarErrorMessage}</span>
                    </div>
                    <button type="button" onClick={() => setAvatarErrorMessage(null)} className="p-1 hover:text-red-200">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {avatarSuccessMessage && (
                  <div className="p-3 bg-green-500/10 border border-green-500/30 rounded-2xl flex items-center gap-2 text-xs text-green-400">
                    <Check className="w-4 h-4 shrink-0 text-green-400" />
                    <span>{avatarSuccessMessage}</span>
                  </div>
                )}

                {profileNotice && (
                  <div className="p-3.5 bg-blue-500/10 border border-blue-500/30 rounded-2xl flex items-center justify-between gap-3 text-xs text-blue-400">
                    <div className="flex items-center gap-2">
                      <Info className="w-4 h-4 shrink-0 text-blue-400" />
                      <span>{profileNotice}</span>
                    </div>
                    <button type="button" onClick={() => setProfileNotice(null)} className="p-1 hover:text-blue-200">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Hero Profile Card */}
                <div className="relative overflow-hidden rounded-3xl border border-premium-border bg-gradient-to-br from-blue-500/10 via-premium-sidebar to-premium-sidebar p-6 sm:p-8 shadow-sm">
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 sm:gap-6 text-center sm:text-left">
                    <div className="relative group shrink-0">
                      <input 
                        type="file"
                        ref={avatarInputRef}
                        onChange={handleAvatarFileChange}
                        accept="image/jpeg,image/png,image/webp,image/gif,image/svg+xml"
                        className="hidden"
                      />
                      <div className={`relative w-24 h-24 sm:w-28 sm:h-28 rounded-3xl border-2 flex items-center justify-center overflow-hidden shadow-md shrink-0 ${avatarBg}`}>
                        {avatarUrl ? (
                          <img src={avatarUrl} alt="Avatar" referrerPolicy="no-referrer" decoding="async" className="w-full h-full object-cover" />
                        ) : (
                          <UserCircle className={`w-14 h-14 ${dimText}`} />
                        )}

                        {isUploadingAvatar && (
                          <div className="absolute inset-0 bg-black/60 backdrop-blur-xs flex flex-col items-center justify-center text-white p-2">
                            <RefreshCw className="w-6 h-6 animate-spin text-blue-400 mb-1" />
                            <span className="text-[10px] font-medium">Updating...</span>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => avatarInputRef.current?.click()}
                          disabled={isUploadingAvatar}
                          title="Change profile picture"
                          className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center text-white transition-opacity cursor-pointer p-1"
                        >
                          <Camera className="w-5 h-5 mb-0.5 text-blue-400" />
                          <span className="text-[10px] font-semibold text-center">Change</span>
                        </button>

                        <div className="absolute bottom-1.5 right-1.5 w-3.5 h-3.5 bg-emerald-500 border-2 border-white dark:border-gray-900 rounded-full" title="Active" />
                      </div>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 mb-1.5">
                        <h3 className={`text-xl sm:text-2xl font-bold truncate ${titleText}`}>{user?.displayName || 'Adi AI User'}</h3>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/15 text-blue-500 border border-blue-500/30">
                          <Sparkles className="w-3 h-3" />
                          Adi Pro Plan
                        </span>
                      </div>

                      {user?.email && (
                        <p className={`text-sm ${dimText} mb-3 flex items-center justify-center sm:justify-start gap-1.5`}>
                          <Mail className="w-4 h-4 shrink-0" />
                          <span>{user.email}</span>
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1 text-xs">
                        <span className="px-3 py-1 rounded-xl bg-premium-border/40 text-premium-text font-medium">
                          Workspace: Personal
                        </span>
                        <span className="px-3 py-1 rounded-xl bg-premium-border/40 text-premium-text-dim">
                          ID: {user?.uid ? `${user.uid.slice(0, 10)}...` : 'Free Explorer'}
                        </span>
                      </div>
                    </div>

                    <div className="flex sm:flex-col gap-2 shrink-0">
                      <button 
                        onClick={() => { if(onOpenSettings) onOpenSettings(); onClose(); }} 
                        className={`flex items-center justify-center gap-2 px-4 py-2 rounded-2xl border border-premium-border text-xs sm:text-sm font-medium transition-colors ${cardItemHover}`}
                      >
                        <Settings className="w-4 h-4" />
                        <span>Settings</span>
                      </button>
                      <button 
                        onClick={onLogout} 
                        className="flex items-center justify-center gap-2 px-4 py-2 rounded-2xl border border-red-500/20 text-xs sm:text-sm font-medium text-red-500 hover:bg-red-500/10 transition-colors"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>Log out</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Section 1: My Adi AI */}
                <div>
                  <h4 className={`text-xs font-semibold px-2 mb-3 tracking-wider uppercase ${dimText}`}>
                    My Adi AI Customization & Knowledge
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button 
                      onClick={() => setActiveScreen('personalization')} 
                      className={`flex flex-col p-5 rounded-2xl border text-left transition-all group ${cardBg} ${cardItemHover}`}
                    >
                      <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                        <Cpu className="w-5 h-5" />
                      </div>
                      <div className="flex items-center justify-between w-full">
                        <span className={`text-base font-semibold ${titleText}`}>Personalization</span>
                        <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                      </div>
                      <p className={`text-xs mt-1.5 line-clamp-2 leading-relaxed ${dimText}`}>
                        Customize base style, tone of voice, and custom instructions for all responses.
                      </p>
                    </button>

                    <button 
                      onClick={() => setActiveScreen('memories')} 
                      className={`flex flex-col p-5 rounded-2xl border text-left transition-all group ${cardBg} ${cardItemHover}`}
                    >
                      <div className="w-10 h-10 rounded-xl bg-purple-500/10 text-purple-500 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                        <Play className="w-5 h-5" />
                      </div>
                      <div className="flex items-center justify-between w-full">
                        <span className={`text-base font-semibold ${titleText}`}>Memories & History</span>
                        <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                      </div>
                      <p className={`text-xs mt-1.5 line-clamp-2 leading-relaxed ${dimText}`}>
                        Manage saved memories, reference history, and context retention across sessions.
                      </p>
                    </button>

                    <button 
                      onClick={() => setActiveScreen('apps')} 
                      className={`flex flex-col p-5 rounded-2xl border text-left transition-all group ${cardBg} ${cardItemHover}`}
                    >
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                        <Grid className="w-5 h-5" />
                      </div>
                      <div className="flex items-center justify-between w-full">
                        <span className={`text-base font-semibold ${titleText}`}>Connected Apps</span>
                        <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                      </div>
                      <p className={`text-xs mt-1.5 line-clamp-2 leading-relaxed ${dimText}`}>
                        Explore enabled apps including Codex Plus, Weather Forecasts, and Studios tools.
                      </p>
                    </button>

                    <button 
                      onClick={() => setActiveScreen('models')} 
                      className={`flex flex-col p-5 rounded-2xl border text-left transition-all group ${cardBg} ${cardItemHover}`}
                    >
                      <div className="w-10 h-10 rounded-xl bg-pink-500/10 text-pink-500 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                        <Layers className="w-5 h-5" />
                      </div>
                      <div className="flex items-center justify-between w-full">
                        <span className={`text-base font-semibold ${titleText}`}>Adi Astra Models</span>
                        <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                      </div>
                      <p className={`text-xs mt-1.5 line-clamp-2 leading-relaxed ${dimText}`}>
                        Browse all 16 Adi Astra models, live call voices, API identifiers, and Ultra 4.0 roadmap.
                      </p>
                    </button>
                  </div>
                </div>

                {/* Section 2: Account & Workspaces */}
                <div>
                  <h4 className={`text-xs font-semibold px-2 mb-3 tracking-wider uppercase ${dimText}`}>
                    Account & Plan Management
                  </h4>
                  <div className={`rounded-2xl border overflow-hidden flex flex-col divide-y ${cardBg}`}>
                    <div className="flex items-center justify-between p-4 sm:p-5">
                      <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-premium-border/50 flex items-center justify-center shrink-0">
                          <User className={`w-4 h-4 ${titleText}`} />
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-sm font-semibold ${titleText}`}>Workspace</span>
                          <span className={`text-xs ${dimText}`}>Personal Private Workspace</span>
                        </div>
                      </div>
                      <span className="text-xs px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-500 font-semibold border border-blue-500/20">
                        Active
                      </span>
                    </div>

                    <button 
                      onClick={() => setProfileNotice('Adi Pro gives you priority access, deep thinking reasoning, live multimodal voice, and export tools.')} 
                      className={`flex items-center justify-between p-4 sm:p-5 transition-colors text-left group ${cardItemHover}`}
                    >
                      <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
                          <ArrowUpCircle className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-sm font-semibold ${titleText}`}>Upgrade to Adi Pro</span>
                          <span className={`text-xs ${dimText}`}>Unlock deep thinking models, live multi-modal voice, and export features</span>
                        </div>
                      </div>
                      <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                    </button>

                    <button 
                      onClick={() => setProfileNotice('Adi Rewards system is in development. Stay tuned for community perks and badges.')} 
                      className={`flex items-center justify-between p-4 sm:p-5 transition-colors text-left group ${cardItemHover}`}
                    >
                      <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
                          <Gift className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-sm font-semibold ${titleText}`}>Rewards & Badges</span>
                          <span className={`text-xs ${dimText}`}>View community perks and achievement badges</span>
                        </div>
                      </div>
                      <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                    </button>

                    <div className="flex items-center justify-between p-4 sm:p-5">
                      <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-premium-border/50 flex items-center justify-center shrink-0">
                          <Mail className={`w-4 h-4 ${titleText}`} />
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-sm font-semibold ${titleText}`}>Registered Email</span>
                          <span className={`text-xs ${dimText}`}>{user?.email || "No email registered"}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Section 3: Preferences & System */}
                <div>
                  <h4 className={`text-xs font-semibold px-2 mb-3 tracking-wider uppercase ${dimText}`}>
                    Preferences & System Controls
                  </h4>
                  <div className={`rounded-2xl border overflow-hidden flex flex-col divide-y ${cardBg}`}>
                    <button 
                      onClick={() => { if(onOpenSettings) onOpenSettings(); onClose(); }} 
                      className={`flex items-center justify-between p-4 sm:p-5 transition-colors text-left group ${cardItemHover}`}
                    >
                      <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-premium-border/50 flex items-center justify-center shrink-0">
                          <Settings className={`w-4 h-4 ${titleText}`} />
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-sm font-semibold ${titleText}`}>General Settings</span>
                          <span className={`text-xs ${dimText}`}>Theme colors, typography, layout options, and keyboard shortcuts</span>
                        </div>
                      </div>
                      <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                    </button>

                    <button 
                      onClick={() => setProfileNotice('Security and encrypted session controls are active on your account and chat sessions.')} 
                      className={`flex items-center justify-between p-4 sm:p-5 transition-colors text-left group ${cardItemHover}`}
                    >
                      <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-premium-border/50 flex items-center justify-center shrink-0">
                          <Shield className={`w-4 h-4 ${titleText}`} />
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-sm font-semibold ${titleText}`}>Security & Privacy</span>
                          <span className={`text-xs ${dimText}`}>End-to-end data safety, encryption, and session clearing</span>
                        </div>
                      </div>
                      <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                    </button>

                    <button 
                      onClick={() => { onClose(); window.dispatchEvent(new CustomEvent('open-bug-reports')); }} 
                      className={`flex items-center justify-between p-4 sm:p-5 transition-colors text-left group ${cardItemHover}`}
                    >
                      <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-premium-border/50 flex items-center justify-center shrink-0">
                          <Bug className={`w-4 h-4 ${titleText}`} />
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-sm font-semibold ${titleText}`}>Report an Issue / Bug</span>
                          <span className={`text-xs ${dimText}`}>Directly notify developers and track resolution status</span>
                        </div>
                      </div>
                      <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                    </button>

                    {isAuthorizedDeveloperEmail && (
                      <button 
                        onClick={() => setShowDevVerificationModal(true)} 
                        className={`flex items-center justify-between p-4 sm:p-5 transition-colors text-left group bg-red-500/5 hover:bg-red-500/10 border-l-4 border-l-red-500 ${cardItemHover}`}
                      >
                        <div className="flex items-center gap-3.5">
                          <div className="w-9 h-9 rounded-xl bg-red-500/15 text-red-500 flex items-center justify-center shrink-0">
                            <ShieldAlert className="w-4 h-4" />
                          </div>
                          <div className="flex flex-col">
                            <div className="flex items-center gap-2">
                              <span className={`text-sm font-semibold text-red-500`}>Developer Mode</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded font-mono font-bold bg-red-500/20 text-red-400">STAFF</span>
                            </div>
                            <span className={`text-xs ${dimText}`}>Access internal dev tools, diagnostics & prompt engine</span>
                          </div>
                        </div>
                        <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 text-red-400`} />
                      </button>
                    )}

                    <button 
                      onClick={() => setActiveScreen('about')} 
                      className={`flex items-center justify-between p-4 sm:p-5 transition-colors text-left group ${cardItemHover}`}
                    >
                      <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center shrink-0">
                          <Info className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-sm font-semibold ${titleText}`}>About Adi AI</span>
                          <span className={`text-xs ${dimText}`}>Version {RELEASE_METADATA.version} • {RELEASE_METADATA.publisher}</span>
                        </div>
                      </div>
                      <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${dimText}`} />
                    </button>

                    <button 
                      onClick={onLogout} 
                      className="flex items-center justify-between p-4 sm:p-5 transition-colors text-left text-red-500 hover:bg-red-500/10 group"
                    >
                      <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-red-500/10 flex items-center justify-center shrink-0">
                          <LogOut className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col">
                          <span className="text-sm font-semibold">Log out of Account</span>
                          <span className="text-xs text-red-500/70">Sign out and end current session securely</span>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-1 text-red-500/70" />
                    </button>
                  </div>
                </div>
              </motion.div>
            )}

            {activeScreen === 'personalization' && (
              <motion.div
                key="personalization"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.18 }}
                className="flex flex-col gap-6"
              >
                <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
                  <div className="flex items-center justify-between mb-1">
                    <h3 className={`text-lg font-bold ${titleText}`}>Base Style & Tone</h3>
                    <span className="text-xs px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-500 font-semibold border border-blue-500/20">
                      Active: {baseTone}
                    </span>
                  </div>
                  <p className={`text-xs sm:text-sm leading-relaxed mb-6 ${dimText}`}>
                    Set how Adi AI sounds and interacts with you in everyday chat, coding assistance, and reasoning.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
                    {[
                      { name: 'Default (Balanced)', desc: 'Natural, helpful, and balanced depth with intuitive explanations.' },
                      { name: 'Concise & Technical', desc: 'Direct, code-first, dense technical reasoning with zero fluff.' },
                      { name: 'Friendly & Encouraging', desc: 'Warm, supportive, cheerful, and enthusiastic conversational tone.' },
                      { name: 'Academic & Analytical', desc: 'Scholarly, rigorous, formal logic and exhaustive proofs.' },
                      { name: 'Creative & Expressive', desc: 'Imaginative prose, rich vocabulary, and evocative descriptions.' }
                    ].map((tone) => {
                      const isSelected = baseTone === tone.name;
                      return (
                        <div 
                          key={tone.name} 
                          onClick={() => setBaseTone(tone.name)}
                          className={`p-4 rounded-2xl border text-left cursor-pointer transition-all flex flex-col justify-between gap-2 relative ${
                            isSelected 
                              ? 'border-blue-500 bg-blue-500/15 ring-2 ring-blue-500/30 shadow-sm' 
                              : 'border-premium-border/60 hover:bg-premium-border/30 hover:border-premium-border'
                          }`}
                        >
                          <div className="flex items-center justify-between w-full">
                            <span className={`text-sm font-semibold ${isSelected ? 'text-blue-400' : titleText}`}>
                              {tone.name}
                            </span>
                            {isSelected && (
                              <div className="w-5 h-5 rounded-full bg-blue-500 text-white flex items-center justify-center">
                                <Check className="w-3 h-3" />
                              </div>
                            )}
                          </div>
                          <p className={`text-xs leading-relaxed ${isSelected ? 'text-blue-200/80' : dimText}`}>
                            {tone.desc}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between mb-2">
                    <h4 className={`text-xs font-semibold tracking-wide uppercase ${dimText}`}>
                      Custom Instructions
                    </h4>
                    <span className="text-[11px] font-mono text-premium-text-dim">
                      {customInstructions.length} / 2000 characters
                    </span>
                  </div>
                  <p className={`text-xs leading-relaxed mb-3 ${dimText}`}>
                    Provide specific guidelines for Adi AI to adhere to in every response (e.g. coding preferences, explanation depth, language style).
                  </p>

                  {/* Preset quick chips */}
                  <div className="flex flex-wrap gap-2 mb-3">
                    {[
                      "Prefer TypeScript and Tailwind CSS",
                      "Explain math and logic step-by-step",
                      "Keep answers concise with code snippets",
                      "Format responses with structured bullet points",
                      "Highlight potential bugs and edge cases"
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setCustomInstructions((prev) => {
                            if (!prev) return preset;
                            if (prev.includes(preset)) return prev;
                            return `${prev.trim()}\n- ${preset}`;
                          });
                        }}
                        className="px-2.5 py-1 rounded-lg border border-premium-border/60 bg-premium-border/20 hover:bg-premium-border/50 text-[11px] text-premium-text-dim hover:text-premium-text transition-colors"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>

                  <div className={`rounded-2xl border p-4 mb-4 ${cardBg} focus-within:border-blue-500/60 focus-within:ring-1 focus-within:ring-blue-500/30 transition-all`}>
                    <textarea 
                      rows={5}
                      maxLength={2000}
                      placeholder="Share anything you'd like Adi AI to consider in its responses (e.g., 'Always provide complete code files without placeholders', 'Explain technical terms simply', etc.)..." 
                      value={customInstructions}
                      onChange={(e) => setCustomInstructions(e.target.value)}
                      className={`w-full bg-transparent text-sm focus:outline-none resize-none ${titleText} placeholder:text-premium-text-dim/60 leading-relaxed`}
                    />
                  </div>

                  {/* Save action & Feedback */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-premium-border/40">
                    <div className="flex items-center gap-2">
                      {savedSuccess && (
                        <motion.div 
                          initial={{ opacity: 0, y: 5 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0 }}
                          className="flex items-center gap-1.5 text-xs text-emerald-400 font-medium px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Personalization saved successfully!</span>
                        </motion.div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button 
                        type="button"
                        onClick={() => {
                          setBaseTone("Default (Balanced)");
                          setCustomInstructions("");
                        }}
                        className="px-4 py-2.5 rounded-xl border border-premium-border/60 hover:bg-premium-border/30 text-xs font-semibold text-premium-text-dim hover:text-premium-text transition-colors"
                      >
                        Reset Defaults
                      </button>
                      <button 
                        type="button"
                        onClick={handleSavePersonalization}
                        disabled={isSavingPersonalization}
                        className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-95 text-white text-xs sm:text-sm font-semibold transition-all shadow-md flex items-center gap-2 disabled:opacity-50"
                      >
                        {isSavingPersonalization ? (
                          <span>Saving...</span>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Save Preferences</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {activeScreen === 'memories' && (
              <motion.div
                key="memories"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.18 }}
                className="flex flex-col gap-6"
              >
                <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
                  <h3 className={`text-lg font-bold mb-1 ${titleText}`}>Memory Controls</h3>
                  <p className={`text-xs sm:text-sm leading-relaxed mb-6 ${dimText}`}>
                    Control what Adi AI remembers across multiple chat sessions to provide personalized context.
                  </p>

                  <div className="flex flex-col gap-4 divide-y divide-premium-border/60">
                    <div className="flex items-center justify-between pt-2">
                      <div>
                        <span className={`text-sm font-semibold ${titleText}`}>Reference saved memories</span>
                        <p className={`text-xs ${dimText} mt-0.5`}>Lets Adi AI store facts about your preferences and projects.</p>
                      </div>
                      <button 
                        onClick={handleToggleReferenceMemories}
                        className={`w-12 h-7 rounded-full p-1 transition-colors flex items-center ${referenceMemories ? 'bg-blue-600 justify-end' : 'bg-gray-400 dark:bg-gray-700 justify-start'}`}
                      >
                        <div className="w-5 h-5 bg-white rounded-full shadow-sm" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between pt-4">
                      <div>
                        <span className={`text-sm font-semibold ${titleText}`}>Reference chat history</span>
                        <p className={`text-xs ${dimText} mt-0.5`}>Allows referencing context from recent past conversations.</p>
                      </div>
                      <button 
                        onClick={handleToggleReferenceChatHistory}
                        className={`w-12 h-7 rounded-full p-1 transition-colors flex items-center ${referenceChatHistory ? 'bg-blue-600 justify-end' : 'bg-gray-400 dark:bg-gray-700 justify-start'}`}
                      >
                        <div className="w-5 h-5 bg-white rounded-full shadow-sm" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Stored Firebase Memories & Facts */}
                <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Brain className="w-5 h-5 text-blue-500" />
                      <h3 className={`text-lg font-bold ${titleText}`}>Stored Knowledge & Memories</h3>
                    </div>
                    {memoryData && (memoryData.memories?.length || memoryData.summary) ? (
                      <button
                        onClick={handleClearAllMemory}
                        disabled={isUpdatingMemory}
                        className="text-xs text-red-500 hover:text-red-600 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-500/20 hover:bg-red-500/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear All
                      </button>
                    ) : null}
                  </div>
                  <p className={`text-xs sm:text-sm leading-relaxed mb-5 ${dimText}`}>
                    Persistent memories synced in Firebase Firestore across all devices and sessions.
                  </p>

                  {/* Summary if available */}
                  {memoryData?.summary && (
                    <div className="mb-4 p-3.5 rounded-2xl bg-blue-500/5 border border-blue-500/20">
                      <div className="text-xs font-semibold text-blue-500 mb-1 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" /> Context Summary
                      </div>
                      <p className={`text-xs leading-relaxed ${titleText}`}>{memoryData.summary}</p>
                    </div>
                  )}

                  {/* Facts list */}
                  <div className="flex flex-col gap-2 mb-4">
                    <span className={`text-xs font-semibold ${dimText}`}>Key Facts & Knowledge</span>
                    {isLoadingMemory ? (
                      <div className="text-xs text-premium-text-dim py-3 text-center">Loading stored memories from Firebase...</div>
                    ) : memoryData?.memories && memoryData.memories.length > 0 ? (
                      <div className="flex flex-col gap-2 max-h-60 overflow-y-auto pr-1">
                        {memoryData.memories.map((fact, idx) => (
                          <div 
                            key={idx} 
                            className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-premium-surface border border-premium-border/60 text-xs"
                          >
                            <span className={`flex-1 ${titleText}`}>• {fact}</span>
                            <button
                              onClick={() => handleDeleteFact(idx)}
                              disabled={isUpdatingMemory}
                              className="text-premium-text-dim hover:text-red-500 p-1 rounded-md transition-colors"
                              title="Delete fact"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-premium-text-dim/80 italic p-3 rounded-xl border border-dashed border-premium-border/60 text-center">
                        No persistent memory facts stored yet. Chat with Adi AI or add one below!
                      </div>
                    )}
                  </div>

                  {/* Add new fact */}
                  <div className="flex items-center gap-2 pt-2 border-t border-premium-border/50">
                    <input
                      type="text"
                      placeholder="Add a new memory fact (e.g., Prefers TypeScript, building AI tools)..."
                      value={newFactInput}
                      onChange={(e) => setNewFactInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddFact();
                        }
                      }}
                      disabled={isUpdatingMemory}
                      className={`flex-1 p-2.5 rounded-xl border border-premium-border bg-premium-surface text-xs focus:outline-none focus:border-blue-500 ${titleText}`}
                    />
                    <button
                      onClick={handleAddFact}
                      disabled={!newFactInput.trim() || isUpdatingMemory}
                      className="px-3.5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>

                <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
                  <h4 className={`text-sm font-bold mb-3 ${titleText}`}>About You Profile</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className={`text-xs font-semibold mb-1.5 block ${dimText}`}>Preferred Nickname</label>
                      <input 
                        type="text" 
                        placeholder={user?.displayName || "Your name"} 
                        className={`w-full p-3 rounded-xl border border-premium-border bg-premium-surface text-sm focus:outline-none ${titleText}`} 
                      />
                    </div>
                    <div>
                      <label className={`text-xs font-semibold mb-1.5 block ${dimText}`}>Occupation / Role</label>
                      <input 
                        type="text" 
                        placeholder="Student, Software Engineer, Designer..." 
                        className={`w-full p-3 rounded-xl border border-premium-border bg-premium-surface text-sm focus:outline-none ${titleText}`} 
                      />
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {activeScreen === 'apps' && (
              <motion.div
                key="apps"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.18 }}
                className="flex flex-col gap-6"
              >
                <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
                  <h3 className={`text-lg font-bold mb-1 ${titleText}`}>Connected Capabilities & Apps</h3>
                  <p className={`text-xs sm:text-sm leading-relaxed mb-6 ${dimText}`}>
                    Adi AI integrates tightly with built-in coding engines, visualization tools, and external services.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="p-5 rounded-2xl border border-premium-border bg-premium-surface flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-3 mb-2">
                          <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-500 flex items-center justify-center">
                            <Cpu className="w-4 h-4" />
                          </div>
                          <span className={`text-sm font-bold ${titleText}`}>Adi Codex Plus</span>
                        </div>
                        <p className={`text-xs leading-relaxed ${dimText}`}>
                          Real-time multi-file code generator, diff inspector, and sandboxed live playground.
                        </p>
                      </div>
                      <span className="mt-4 text-xs font-semibold text-emerald-500 flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Installed & Active
                      </span>
                    </div>

                    <div className="p-5 rounded-2xl border border-premium-border bg-premium-surface flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-3 mb-2">
                          <div className="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-500 flex items-center justify-center">
                            <Layers className="w-4 h-4" />
                          </div>
                          <span className={`text-sm font-bold ${titleText}`}>Adi 3D Spatial Canvas</span>
                        </div>
                        <p className={`text-xs leading-relaxed ${dimText}`}>
                          Interactive Three.js and Google model viewer for 3D generation and scene rendering.
                        </p>
                      </div>
                      <span className="mt-4 text-xs font-semibold text-emerald-500 flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Installed & Active
                      </span>
                    </div>

                    <div className="p-5 rounded-2xl border border-premium-border bg-premium-surface flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-3 mb-2">
                          <div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-500 flex items-center justify-center">
                            <Database className="w-4 h-4" />
                          </div>
                          <span className={`text-sm font-bold ${titleText}`}>Cloud Firestore Sync</span>
                        </div>
                        <p className={`text-xs leading-relaxed ${dimText}`}>
                          Persistent storage for conversations, user preferences, study notes, and bookmarks.
                        </p>
                      </div>
                      <span className="mt-4 text-xs font-semibold text-emerald-500 flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Installed & Active
                      </span>
                    </div>

                    <div className="p-5 rounded-2xl border border-premium-border bg-premium-surface flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-3 mb-2">
                          <div className="w-8 h-8 rounded-lg bg-teal-500/10 text-teal-400 flex items-center justify-center">
                            <Database className="w-4 h-4" />
                          </div>
                          <span className={`text-sm font-bold ${titleText}`}>Supabase Cloud DB & Storage</span>
                        </div>
                        <p className={`text-xs leading-relaxed ${dimText}`}>
                          PostgreSQL storage for sessions, messages, and bucket storage for uploaded & generated media.
                        </p>
                      </div>
                      <span className="mt-4 text-xs font-semibold text-teal-400 flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> API Connected & Active
                      </span>
                    </div>

                    <div className="p-5 rounded-2xl border border-premium-border bg-premium-surface flex flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-3 mb-2">
                          <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
                            <Sparkles className="w-4 h-4" />
                          </div>
                          <span className={`text-sm font-bold ${titleText}`}>Gemini Live Voice</span>
                        </div>
                        <p className={`text-xs leading-relaxed ${dimText}`}>
                          Bi-directional realtime audio streaming with low latency and live interruptions.
                        </p>
                      </div>
                      <span className="mt-4 text-xs font-semibold text-emerald-500 flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Installed & Active
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {activeScreen === 'models' && (
              <motion.div
                key="models"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.18 }}
              >
                <ModelsCatalogSection
                  isDarkMode={isDarkMode}
                  adiEngine={adiEngine}
                  onOpenSettings={() => {
                    if (onOpenSettings) onOpenSettings();
                    onClose();
                  }}
                />
              </motion.div>
            )}

            {activeScreen === 'about' && (
              <motion.div
                key="about"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.18 }}
                className="flex flex-col gap-5"
              >
                {/* Modern Editorial Hero */}
                <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-5">
                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-premium-surface border border-premium-border flex items-center justify-center shrink-0">
                      <img src="/logo.svg" alt="Adi AI" className="w-11 h-11 sm:w-13 sm:h-13 object-contain" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5 mb-1">
                        <h3 className={`text-2xl font-bold tracking-tight ${titleText}`}>{RELEASE_METADATA.appName}</h3>
                        <span className="text-xs font-mono font-medium px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-500">
                          v{RELEASE_METADATA.version}
                        </span>
                      </div>
                      <p className={`text-sm font-medium mb-2 ${isDarkMode ? 'text-blue-400' : 'text-blue-600'}`}>
                        Advanced Digital Intelligence by {RELEASE_METADATA.publisher}
                      </p>
                      <p className={`text-sm leading-relaxed ${dimText}`}>
                        Adi Astra is an advanced artificial intelligence model family developed by Adi Studios through combined large language model technologies, custom engineering, intelligent orchestration, optimization, and proprietary AI development — powering deep reasoning, software engineering, cited research, real-time Live Calls, speech, imaging, and 3D creation.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Core Capabilities */}
                <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
                  <div className="mb-5">
                    <h4 className={`text-sm font-semibold uppercase tracking-wider ${dimText}`}>
                      Core Capabilities
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">
                    {[
                      {
                        icon: <Cpu className="w-4 h-4 text-blue-500" />,
                        title: 'Adi Astra Multi-Model Family',
                        desc: 'Intelligent intra-family routing across Adi Lite, Adi Flux, and Adi Pro, plus specialized vision, voice, speech, and Codex models.'
                      },
                      {
                        icon: <Play className="w-4 h-4 text-pink-500" />,
                        title: 'Adi Live Voice & Camera',
                        desc: 'Low-latency two-way voice and live visual understanding with 6 signature Adi voices and instant transcripts.'
                      },
                      {
                        icon: <Layers className="w-4 h-4 text-amber-500" />,
                        title: 'Canvas & Adi Codex',
                        desc: 'Interactive web app previews, live sandboxes, and multi-file engineering workflows.'
                      },
                      {
                        icon: <ExternalLink className="w-4 h-4 text-cyan-500" />,
                        title: 'Deep Research & Citations',
                        desc: 'Multi-step web search synthesis with verified inline sources and structured reports.'
                      },
                      {
                        icon: <img src="/spark-logo.svg" alt="" className="w-4 h-4 object-contain" />,
                        title: 'Imagine, Video, Music & 3D',
                        desc: 'High-fidelity image generation and editing, video creation, audio synthesis, and 3D scenes.'
                      },
                      {
                        icon: <Brain className="w-4 h-4 text-indigo-500" />,
                        title: 'Memory & 22+ Languages',
                        desc: 'Persistent personalization across sessions with fluent support across 22 Indian and global languages.'
                      }
                    ].map((cap) => (
                      <div key={cap.title} className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-xl bg-premium-surface border border-premium-border flex items-center justify-center shrink-0 mt-0.5">
                          {cap.icon}
                        </div>
                        <div className="min-w-0">
                          <h5 className={`text-sm font-semibold mb-0.5 ${titleText}`}>{cap.title}</h5>
                          <p className={`text-xs leading-relaxed ${dimText}`}>{cap.desc}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Release & Studio Details */}
                <div className={`rounded-3xl border overflow-hidden ${cardBg}`}>
                  <div className="divide-y divide-premium-border/60">
                    <div className="p-5 sm:px-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-center gap-3.5">
                        <img
                          src="/Adi Studios logo.png"
                          alt={RELEASE_METADATA.publisher}
                          className="w-11 h-11 object-cover rounded-xl border border-premium-border shrink-0"
                        />
                        <div>
                          <p className={`text-sm font-semibold ${titleText}`}>{RELEASE_METADATA.publisher}</p>
                          <p className={`text-xs ${dimText}`}>{RELEASE_METADATA.company} • Advanced Digital Innovation Studios</p>
                        </div>
                      </div>
                      <span className={`text-xs font-medium ${dimText}`}>Imagine • Innovate • Inspire</span>
                    </div>

                    <div className="px-5 py-3.5 sm:px-7 flex items-center justify-between gap-4 text-xs">
                      <span className={dimText}>Release Version</span>
                      <span className={`font-mono font-medium ${titleText}`}>{RELEASE_METADATA.version}</span>
                    </div>

                    <div className="px-5 py-3.5 sm:px-7 flex items-center justify-between gap-4 text-xs">
                      <span className={dimText}>Company</span>
                      <span className={`font-medium ${titleText}`}>{RELEASE_METADATA.company}</span>
                    </div>

                    <div className="px-5 py-3.5 sm:px-7 flex items-center justify-between gap-4 text-xs">
                      <span className={dimText}>Support &amp; Inquiries</span>
                      <span className={`font-medium ${titleText}`}>adistudios.ai.1010@gmail.com</span>
                    </div>

                    {/* Expandable Technical Information (collapsed by default) */}
                    <div>
                      <button
                        type="button"
                        aria-expanded={showTechnicalInfo}
                        onClick={() => setShowTechnicalInfo((prev) => !prev)}
                        className={`w-full px-5 py-3.5 sm:px-7 flex items-center justify-between gap-4 text-xs font-semibold transition-colors cursor-pointer ${cardItemHover} ${titleText}`}
                      >
                        <span>Technical Information</span>
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-200 ${dimText} ${
                            showTechnicalInfo ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {showTechnicalInfo && (
                        <div className="px-5 pb-4 sm:px-7 pt-1 space-y-2.5 text-xs border-t border-premium-border/40">
                          <div className="flex items-center justify-between gap-4 pt-2">
                            <span className={dimText}>Application Version</span>
                            <span className={`font-mono font-medium ${titleText}`}>{RELEASE_METADATA.version}</span>
                          </div>
                          <div className="flex items-center justify-between gap-4">
                            <span className={dimText}>Full Version</span>
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className={`font-mono font-medium truncate ${titleText}`}>{RELEASE_METADATA.fullVersion}</span>
                              <button
                                type="button"
                                onClick={() => handleCopyReleaseField('fullVersion', RELEASE_METADATA.fullVersion)}
                                className={`p-1 rounded hover:bg-premium-border/40 transition-colors ${dimText}`}
                                title="Copy Full Version"
                              >
                                {copiedReleaseField === 'fullVersion' ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-4">
                            <span className={dimText}>Build Number</span>
                            <span className={`font-mono font-medium ${titleText}`}>{RELEASE_METADATA.buildNumber}</span>
                          </div>
                          <div className="flex items-center justify-between gap-4">
                            <span className={dimText}>Release ID</span>
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className={`font-mono text-[11px] truncate ${titleText}`}>{RELEASE_METADATA.releaseId}</span>
                              <button
                                type="button"
                                onClick={() => handleCopyReleaseField('releaseId', RELEASE_METADATA.releaseId)}
                                className={`p-1 rounded hover:bg-premium-border/40 transition-colors shrink-0 ${dimText}`}
                                title="Copy Release ID"
                              >
                                {copiedReleaseField === 'releaseId' ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-4">
                            <span className={dimText}>Release Channel</span>
                            <span className={`font-medium ${titleText}`}>{RELEASE_METADATA.releaseChannel}</span>
                          </div>
                          <div className="flex items-center justify-between gap-4">
                            <span className={dimText}>Release Date</span>
                            <span className={`font-mono font-medium ${titleText}`}>{RELEASE_METADATA.releaseDate}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="px-5 py-4 sm:px-7 border-t border-premium-border/60 flex flex-wrap justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setActiveScreen('models')}
                      className="px-4 py-2 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-400 hover:bg-blue-500/20 text-xs font-semibold flex items-center gap-2 transition-colors"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Explore Adi Astra Models</span>
                    </button>
                    {onOpenSettings && (
                      <button
                        type="button"
                        onClick={() => { onOpenSettings(); onClose(); }}
                        className={`px-4 py-2 rounded-xl border border-premium-border text-xs font-semibold flex items-center gap-2 transition-colors ${cardItemHover} ${titleText}`}
                      >
                        <Settings className="w-3.5 h-3.5" />
                        <span>Open App Settings</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Release History & Changelog */}
                <div className={`rounded-3xl border p-6 sm:p-8 ${cardBg}`}>
                  <div className="flex items-center gap-2.5 mb-4">
                    <History className="w-4 h-4 text-blue-500 shrink-0" />
                    <h4 className={`text-sm font-semibold uppercase tracking-wider ${dimText}`}>
                      Release History &amp; Changelog
                    </h4>
                  </div>

                  <div className="divide-y divide-premium-border/50">
                    {RELEASE_CHANGELOG.map((entry: ReleaseChangelogEntry) => {
                      const cat = entry.categories;
                      const categoryRows = [
                        { title: 'New features', items: cat?.features },
                        { title: 'Improvements', items: cat?.improvements },
                        { title: 'Bug fixes', items: cat?.bugFixes },
                        { title: 'Security updates', items: cat?.securityUpdates },
                        { title: 'Performance improvements', items: cat?.performanceImprovements },
                      ].filter((group) => group.items && group.items.length > 0);

                      return (
                        <div key={entry.version} className="py-3 first:pt-0 last:pb-0">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className={`font-mono text-xs font-semibold ${entry.isCurrent ? 'text-blue-500' : titleText}`}>
                                v{entry.version}
                              </span>
                              <span className={`text-xs ${entry.isCurrent ? titleText + ' font-medium' : dimText}`}>
                                — {entry.label}
                              </span>
                            </div>
                            {entry.releaseDate && (
                              <span className={`text-[11px] font-mono ${dimText}`}>
                                {entry.releaseDate}
                              </span>
                            )}
                          </div>

                          {categoryRows.length > 0 && (
                            <div className="mt-2 pl-3 border-l border-premium-border/60 space-y-2">
                              {categoryRows.map((group) => (
                                <div key={group.title}>
                                  <p className={`text-[11px] font-semibold ${titleText}`}>{group.title}</p>
                                  <ul className={`mt-0.5 space-y-0.5 text-xs ${dimText}`}>
                                    {group.items!.map((item, i) => (
                                      <li key={i}>• {item}</li>
                                    ))}
                                  </ul>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Developer Verification Modal */}
      {showDevVerificationModal && (
        <div className="fixed inset-0 z-[250] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-premium-surface border border-red-500/40 rounded-3xl p-6 max-w-sm w-full shadow-2xl relative">
            <button 
              onClick={() => { setShowDevVerificationModal(false); setDevSecretInput(''); setDevVerifyError(null); }}
              className="absolute top-4 right-4 p-2 text-premium-text-dim hover:text-premium-text rounded-xl"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-2xl bg-red-500/15 text-red-500 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-premium-text">Developer Verification</h3>
                <p className="text-[11px] text-premium-text-dim truncate">{user?.email}</p>
              </div>
            </div>
            <p className="text-xs text-premium-text-dim mb-4 leading-relaxed">
              Enter the master developer secret code to unlock developer diagnostics and prompt engineering tools.
            </p>
            <form onSubmit={handleVerifyDevCode} className="space-y-3.5">
              <div>
                <input 
                  type="password"
                  autoFocus
                  value={devSecretInput}
                  onChange={(e) => { setDevSecretInput(e.target.value); setDevVerifyError(null); }}
                  placeholder="Enter secret code..."
                  className="w-full px-4 py-2.5 rounded-xl border border-premium-border bg-premium-sidebar text-sm text-premium-text placeholder:text-premium-text-dim/50 focus:outline-none focus:border-red-500/80"
                />
                {devVerifyError && (
                  <p className="text-xs text-red-500 mt-2 font-medium flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{devVerifyError}</span>
                  </p>
                )}
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => { setShowDevVerificationModal(false); setDevSecretInput(''); setDevVerifyError(null); }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-premium-text-dim hover:text-premium-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-all shadow-md shadow-red-600/20 cursor-pointer"
                >
                  Verify & Enter
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
