import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, 
  Shield, 
  User, 
  AlertCircle, 
  Mail, 
  Lock, 
  Eye, 
  EyeOff, 
  ArrowRight, 
  CheckCircle2, 
  Sparkles 
} from 'lucide-react';
import { 
  signInWithGoogle, 
  signInWithGitHub, 
  signInWithEmail, 
  signUpWithEmail, 
  resetPasswordWithEmail, 
  signInGuestAccount 
} from '../services/firebase';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (user: any) => void;
}

type AuthMode = 'signin' | 'signup' | 'forgot';

export default function AuthModal({ isOpen, onClose, onSuccess }: AuthModalProps) {
  const [authMode, setAuthMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Close modal on Escape key press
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

  // Reset form states when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await signInWithGoogle();
      if (res?.success && res.user) {
        onSuccess?.(res.user);
        onClose();
      } else if (res?.cancelled) {
        // User closed popup
      } else if (res?.error === 'unauthorized-domain') {
        setErrorMsg(
          `Domain not yet authorized in Firebase Console (${res.domain || 'this preview'}). You can sign in using Email or Guest below.`
        );
      } else if (res?.message) {
        setErrorMsg(res.message);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "Failed to sign in with Google.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleGitHubSignIn = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await signInWithGitHub();
      if (res?.success && res.user) {
        onSuccess?.(res.user);
        onClose();
      } else if (res?.cancelled) {
        // User closed popup
      } else if (res?.error === 'operation-not-allowed') {
        setErrorMsg(
          "GitHub sign-in is not enabled in Firebase Console yet. Please enable GitHub under Authentication > Sign-in method in your Firebase Console."
        );
      } else if (res?.error === 'unauthorized-domain') {
        setErrorMsg(
          `Domain not yet authorized in Firebase Console (${res.domain || 'this preview'}). You can sign in using Email or Guest below.`
        );
      } else if (res?.message) {
        setErrorMsg(res.message);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "Failed to sign in with GitHub.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMsg("Please enter your email address.");
      return;
    }

    if (authMode === 'forgot') {
      setIsLoading(true);
      try {
        const res = await resetPasswordWithEmail(trimmedEmail);
        if (res.success) {
          setSuccessMsg("Password reset email sent! Check your inbox.");
        } else {
          setErrorMsg(res.message || "Failed to send password reset email.");
        }
      } catch (err: any) {
        setErrorMsg(err?.message || "Failed to send reset link.");
      } finally {
        setIsLoading(false);
      }
      return;
    }

    if (!password) {
      setErrorMsg("Please enter your password.");
      return;
    }

    if (password.length < 6) {
      setErrorMsg("Password must be at least 6 characters long.");
      return;
    }

    setIsLoading(true);
    try {
      if (authMode === 'signup') {
        const res = await signUpWithEmail(trimmedEmail, password, displayName);
        if (res.success && res.user) {
          onSuccess?.(res.user);
          onClose();
        } else {
          setErrorMsg(res.message || "Could not create account.");
        }
      } else {
        const res = await signInWithEmail(trimmedEmail, password);
        if (res.success && res.user) {
          onSuccess?.(res.user);
          onClose();
        } else {
          setErrorMsg(res.message || "Could not sign in with email.");
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Authentication error.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleGuestSignIn = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await signInGuestAccount();
      if (res.success && res.user) {
        onSuccess?.(res.user);
        onClose();
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "Failed to sign in as Guest.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="fixed inset-0 z-[220] flex flex-col w-screen h-screen bg-premium-surface text-premium-text select-none overflow-y-auto"
      >
        {/* Full-screen Top Header */}
        <header className="px-4 sm:px-8 py-3.5 flex items-center justify-between border-b border-premium-border/60 sticky top-0 backdrop-blur-md z-30 bg-premium-surface/90">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 flex items-center justify-center">
              <img src="/logo.svg" alt="Adi AI Logo" className="w-7 h-7 object-contain" />
            </div>
            <span className="text-sm sm:text-base font-semibold tracking-tight">Adi AI Account</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex text-[11px] font-mono text-premium-text-dim px-2 py-0.5 rounded border border-premium-border">
              ESC
            </span>
            <button 
              onClick={onClose}
              className="p-2 rounded-xl border border-premium-border/60 hover:bg-premium-border/40 transition-colors text-premium-text-dim hover:text-premium-text cursor-pointer"
              aria-label="Close"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Full Screen Centered Content */}
        <div className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:py-12 max-w-md mx-auto w-full">
          {/* Official Adi AI Logo & Header */}
          <div className="flex flex-col items-center text-center mb-6">
            <div className="w-16 h-16 sm:w-20 sm:h-20 mb-3 flex items-center justify-center">
              <img src="/logo.svg" alt="Adi AI Logo" className="w-full h-full object-contain drop-shadow-md" />
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-premium-text">
              {authMode === 'signup' 
                ? 'Create an Account' 
                : authMode === 'forgot' 
                  ? 'Reset Password' 
                  : 'Sign In to Adi AI'}
            </h2>
            <p className="text-xs sm:text-sm text-premium-text-dim mt-1.5 max-w-xs leading-relaxed">
              {authMode === 'signup'
                ? 'Sign up to sync your chats, custom instructions, and learning models.'
                : authMode === 'forgot'
                  ? 'Enter your account email to receive a password recovery link.'
                  : 'Save your chats, sync settings across devices, and unlock adaptive learning.'}
            </p>
          </div>

          {/* Feedback Banners */}
          {errorMsg && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="w-full mb-4 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 text-xs sm:text-sm flex items-start gap-2.5 leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </motion.div>
          )}

          {successMsg && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="w-full mb-4 p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs sm:text-sm flex items-start gap-2.5 leading-relaxed"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </motion.div>
          )}

          {/* SSO Buttons (Google & GitHub) */}
          {authMode !== 'forgot' && (
            <div className="w-full flex flex-col gap-2.5 mb-4">
              {/* Primary Google Sign In */}
              <button
                onClick={handleGoogleSignIn}
                disabled={isLoading}
                className="w-full py-3 px-4 rounded-2xl bg-white hover:bg-gray-50 text-gray-900 border border-gray-200 font-semibold text-sm transition-all flex items-center justify-center gap-3 cursor-pointer shadow-sm hover:shadow active:scale-[0.99] disabled:opacity-50"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>{isLoading ? "Connecting..." : "Continue with Google"}</span>
              </button>

              {/* GitHub Sign In */}
              <button
                onClick={handleGitHubSignIn}
                disabled={isLoading}
                className="w-full py-3 px-4 rounded-2xl bg-[#24292F] hover:bg-[#1B1F23] text-white font-semibold text-sm transition-all flex items-center justify-center gap-3 cursor-pointer shadow-sm hover:shadow active:scale-[0.99] disabled:opacity-50"
              >
                <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
                  <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                </svg>
                <span>{isLoading ? "Connecting..." : "Continue with GitHub"}</span>
              </button>

              <div className="relative my-2 text-center">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-premium-border" />
                </div>
                <span className="relative bg-premium-surface px-3 text-[11px] font-semibold uppercase tracking-wider text-premium-text-dim">
                  Or with Email
                </span>
              </div>
            </div>
          )}

          {/* Email / Password Form */}
          <form onSubmit={handleEmailAuth} className="w-full flex flex-col gap-3">
            {authMode === 'signup' && (
              <div>
                <label className="block text-xs font-medium text-premium-text-dim mb-1 ml-1">
                  Full Name
                </label>
                <div className="relative flex items-center">
                  <User className="w-4 h-4 text-premium-text-dim absolute left-3.5 pointer-events-none" />
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Aditya"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-premium-sidebar border border-premium-border text-sm text-premium-text placeholder:text-premium-text-dim/50 focus:outline-none focus:ring-1 focus:ring-premium-text"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-premium-text-dim mb-1 ml-1">
                Email Address
              </label>
              <div className="relative flex items-center">
                <Mail className="w-4 h-4 text-premium-text-dim absolute left-3.5 pointer-events-none" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  required
                  autoFocus={authMode === 'forgot'}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-premium-sidebar border border-premium-border text-sm text-premium-text placeholder:text-premium-text-dim/50 focus:outline-none focus:ring-1 focus:ring-premium-text"
                />
              </div>
            </div>

            {authMode !== 'forgot' && (
              <div>
                <div className="flex items-center justify-between mb-1 ml-1">
                  <label className="text-xs font-medium text-premium-text-dim">
                    Password
                  </label>
                  {authMode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('forgot');
                        setErrorMsg(null);
                        setSuccessMsg(null);
                      }}
                      className="text-[11px] text-premium-text-dim hover:text-premium-text transition-colors cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative flex items-center">
                  <Lock className="w-4 h-4 text-premium-text-dim absolute left-3.5 pointer-events-none" />
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-premium-sidebar border border-premium-border text-sm text-premium-text placeholder:text-premium-text-dim/50 focus:outline-none focus:ring-1 focus:ring-premium-text"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 text-premium-text-dim hover:text-premium-text p-1 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isLoading}
              className="w-full mt-1.5 py-3 px-4 rounded-xl bg-premium-text text-premium-surface font-semibold text-sm transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm hover:opacity-95 active:scale-[0.99] disabled:opacity-50"
            >
              <span>
                {isLoading 
                  ? "Processing..." 
                  : authMode === 'signup' 
                    ? "Create Account" 
                    : authMode === 'forgot' 
                      ? "Send Reset Link" 
                      : "Sign In"}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* Toggle between Sign In / Sign Up / Forgot */}
          <div className="mt-4 flex items-center justify-center gap-1.5 text-xs text-premium-text-dim">
            {authMode === 'signin' && (
              <>
                <span>Don't have an account?</span>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signup');
                    setErrorMsg(null);
                    setSuccessMsg(null);
                  }}
                  className="font-semibold text-premium-text hover:underline cursor-pointer"
                >
                  Sign up
                </button>
              </>
            )}

            {authMode === 'signup' && (
              <>
                <span>Already have an account?</span>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signin');
                    setErrorMsg(null);
                    setSuccessMsg(null);
                  }}
                  className="font-semibold text-premium-text hover:underline cursor-pointer"
                >
                  Sign in
                </button>
              </>
            )}

            {authMode === 'forgot' && (
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className="font-semibold text-premium-text hover:underline cursor-pointer"
              >
                ← Back to Sign In
              </button>
            )}
          </div>

          {/* Quick Access: Guest Account */}
          <div className="w-full mt-5 pt-4 border-t border-premium-border/60">
            <button
              onClick={handleGuestSignIn}
              disabled={isLoading}
              className="w-full py-2.5 px-4 rounded-xl bg-premium-sidebar hover:bg-premium-border/40 text-premium-text-dim hover:text-premium-text border border-premium-border font-medium text-xs sm:text-sm transition-all flex items-center justify-between cursor-pointer active:scale-[0.99] disabled:opacity-50"
            >
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-premium-text-dim" />
                <span>Continue as Guest</span>
              </div>
              <span className="text-[10px] text-premium-text-dim bg-premium-surface px-2 py-0.5 rounded border border-premium-border/60">
                Local Only
              </span>
            </button>
          </div>

          {/* Privacy Note */}
          <div className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-premium-text-dim text-center">
            <Shield className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>Secure authentication powered by Google Firebase Auth</span>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
