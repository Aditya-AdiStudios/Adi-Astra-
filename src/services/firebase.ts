import { initializeApp } from 'firebase/app';
import { updateDoc, arrayUnion, onSnapshot, getDocFromServer } from 'firebase/firestore';
import { 
  getAuth, 
  GoogleAuthProvider, 
  GithubAuthProvider, 
  signInWithPopup, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  updateProfile, 
  sendPasswordResetEmail, 
  signOut, 
  onAuthStateChanged, 
  setPersistence, 
  browserLocalPersistence, 
  signInAnonymously, 
  User 
} from 'firebase/auth';
import { initializeFirestore, doc, getDoc, collection, query, where, getDocs, setDoc, deleteDoc, getFirestore, orderBy } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import { ChatSession, Message, StudyPlan, LearningProfile, StudyGroup, GroupMessage } from '../types';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const storage = getStorage(app);
setPersistence(auth, browserLocalPersistence).catch(console.error);
const firestoreDbId = (firebaseConfig as any).firestoreDatabaseId;
function initFirestoreClient() {
  try {
    return firestoreDbId && firestoreDbId !== "(default)"
      ? initializeFirestore(app, { experimentalAutoDetectLongPolling: true }, firestoreDbId)
      : initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  } catch {
    return firestoreDbId && firestoreDbId !== "(default)"
      ? getFirestore(app, firestoreDbId)
      : getFirestore(app);
  }
}
export const db = initFirestoreClient();

// Track quota state so we do not spam Firestore backend once daily quota is reached
let isQuotaExhausted = false;

export const isFirestoreQuotaExceeded = () => isQuotaExhausted;

// Test Connection
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota') || error.message.includes('resource-exhausted')))) {
      isQuotaExhausted = true;
      return;
    }
    // Gracefully handle any permission or connection state without crashing or spamming console
  }
}
testConnection().catch(() => {});

export const googleProvider = new GoogleAuthProvider();
export const githubProvider = new GithubAuthProvider();
githubProvider.addScope('read:user');
githubProvider.addScope('user:email');

export interface LocalUserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
  phoneNumber?: string | null;
  isAnonymous?: boolean;
  providerData?: any[];
  getIdToken?: () => Promise<string>;
}

export const getLocalUser = (): LocalUserProfile | null => {
  try {
    const raw = localStorage.getItem("adi_local_user");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    parsed.getIdToken = async () => localStorage.getItem("firebaseToken") || "local-token";
    return parsed;
  } catch {
    return null;
  }
};

export const setLocalUser = (user: LocalUserProfile | null) => {
  if (user) {
    localStorage.setItem("adi_local_user", JSON.stringify({
      uid: user.uid,
      displayName: user.displayName,
      email: user.email,
      photoURL: user.photoURL,
      phoneNumber: user.phoneNumber || null,
      isAnonymous: !!user.isAnonymous
    }));
    localStorage.setItem("adi_current_user_uid", user.uid);
    if (
      user.email === 'adistudios.ai.1010@gmail.com' ||
      user.email === 'adistudios.ai.10101@gmail.com' ||
      user.email === 'adityakushwaha5star@gmail.com'
    ) {
      localStorage.setItem("isDeveloper", "true");
    }
  } else {
    localStorage.removeItem("adi_local_user");
    localStorage.removeItem("isDeveloper");
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("adi-auth-changed", { detail: user }));
  }
};

export const signInWithGoogle = async () => {
    try {
        const result = await signInWithPopup(auth, googleProvider);
        const user = result.user;
        
        // Check if developer account
        if (
             user.email === 'adistudios.ai.1010@gmail.com' ||
             user.email === 'adistudios.ai.10101@gmail.com' ||
             user.email === 'adityakushwaha5star@gmail.com'
        ) {
             localStorage.setItem("isDeveloper", "true");
        } else {
             localStorage.removeItem("isDeveloper");
        }
        
        // Store Google signed-in user to local cache for instant startup
        setLocalUser({
          uid: user.uid,
          displayName: user.displayName || user.email?.split('@')[0] || "User",
          email: user.email || "",
          photoURL: user.photoURL,
          phoneNumber: user.phoneNumber || null,
          isAnonymous: false,
        });
        
        const additionalUserInfo = user.providerData[0] || {};
        
        if (!isQuotaExhausted) {
          try {
            await setDoc(doc(db, "users", user.uid), {
                uid: user.uid,
                displayName: user.displayName,
                email: user.email,
                photoURL: user.photoURL,
                phoneNumber: user.phoneNumber || null,
                providerData: additionalUserInfo,
                lastLogin: Date.now(),
                identity: {
                   name: user.displayName,
                   email: user.email,
                   gender: ((user.email === 'adistudios.ai.10101@gmail.com' || user.email === 'adityakushwaha5star@gmail.com')) ? 'Male' : 'Unknown',
                   age: 'Unknown'
                }
            }, { merge: true });
          } catch (e: any) {
            if (e?.code === 'resource-exhausted' || (e?.message && (e.message.includes('Quota') || e.message.includes('quota')))) {
              isQuotaExhausted = true;
              console.warn("User profile sync skipped due to Firestore quota limit; using local user state.");
            } else {
              console.warn("Could not sync user profile to Firestore:", e?.message);
            }
          }
        }
        return { success: true, user };
    } catch (error: any) {
        if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') {
            return { cancelled: true };
        }
        if (error?.code === 'auth/unauthorized-domain' || error?.message?.includes('unauthorized-domain')) {
            const currentDomain = typeof window !== 'undefined' ? window.location.hostname : '';
            console.warn(`[Firebase Auth] Domain '${currentDomain}' is not authorized in Firebase Console ('adi-ai-studios'). Add it at Firebase Console > Authentication > Settings > Authorized domains.`);
            return { 
                error: 'unauthorized-domain', 
                domain: currentDomain,
                message: `This domain (${currentDomain}) is not authorized yet in your Firebase Console ('adi-ai-studios').`
            };
        }
        if (error?.code === 'auth/configuration-not-found' || error?.message?.includes('configuration-not-found')) {
            console.warn("[Firebase Auth] Google Sign-In is not enabled in Firebase Console for project 'adi-ai-studios'. Enable it at Firebase Console > Authentication > Sign-in method.");
            return { 
                error: 'configuration-not-found', 
                message: "Google Sign-In is not enabled yet in your Firebase project ('adi-ai-studios'). Please enable Google under Firebase Console > Authentication > Sign-in method."
            };
        }
        console.warn("[Firebase Auth] Non-fatal sign in error:", error?.code || error?.message);
        return { error: error?.code || 'unknown', message: error?.message };
    }
};

export const signInWithGitHub = async () => {
    try {
        const result = await signInWithPopup(auth, githubProvider);
        const user = result.user;

        // Check if developer account
        if (
             user.email === 'adistudios.ai.1010@gmail.com' ||
             user.email === 'adistudios.ai.10101@gmail.com' ||
             user.email === 'adityakushwaha5star@gmail.com'
        ) {
             localStorage.setItem("isDeveloper", "true");
        } else {
             localStorage.removeItem("isDeveloper");
        }

        setLocalUser({
          uid: user.uid,
          displayName: user.displayName || user.email?.split('@')[0] || "GitHub User",
          email: user.email || "",
          photoURL: user.photoURL,
          phoneNumber: user.phoneNumber || null,
          isAnonymous: false,
        });

        const additionalUserInfo = user.providerData[0] || {};

        if (!isQuotaExhausted) {
          try {
            await setDoc(doc(db, "users", user.uid), {
                uid: user.uid,
                displayName: user.displayName || "GitHub User",
                email: user.email || "",
                photoURL: user.photoURL,
                phoneNumber: user.phoneNumber || null,
                providerData: additionalUserInfo,
                lastLogin: Date.now(),
                identity: {
                   name: user.displayName || "GitHub User",
                   email: user.email || "",
                   gender: 'Unknown',
                   age: 'Unknown'
                }
            }, { merge: true });
          } catch (e: any) {
            console.warn("Could not sync GitHub user profile to Firestore:", e?.message);
          }
        }
        return { success: true, user };
    } catch (error: any) {
        if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') {
            return { cancelled: true };
        }
        if (error?.code === 'auth/operation-not-allowed') {
            return { 
                error: 'operation-not-allowed', 
                message: "GitHub Sign-In is not enabled yet in your Firebase project. Enable it at Firebase Console > Authentication > Sign-in method > GitHub." 
            };
        }
        if (error?.code === 'auth/unauthorized-domain' || error?.message?.includes('unauthorized-domain')) {
            const currentDomain = typeof window !== 'undefined' ? window.location.hostname : '';
            return { 
                error: 'unauthorized-domain', 
                domain: currentDomain,
                message: `This domain (${currentDomain}) is not authorized yet in your Firebase Console.` 
            };
        }
        console.warn("[Firebase Auth] GitHub sign in error:", error?.code || error?.message);
        return { error: error?.code || 'unknown', message: error?.message };
    }
};

export const signInWithEmail = async (email: string, pass: string) => {
    try {
        const result = await signInWithEmailAndPassword(auth, email.trim(), pass);
        const user = result.user;

        if (
             user.email === 'adistudios.ai.1010@gmail.com' ||
             user.email === 'adistudios.ai.10101@gmail.com' ||
             user.email === 'adityakushwaha5star@gmail.com'
        ) {
             localStorage.setItem("isDeveloper", "true");
        } else {
             localStorage.removeItem("isDeveloper");
        }

        setLocalUser({
          uid: user.uid,
          displayName: user.displayName || user.email?.split('@')[0] || "User",
          email: user.email || "",
          photoURL: user.photoURL,
          phoneNumber: user.phoneNumber || null,
          isAnonymous: false,
        });

        if (!isQuotaExhausted) {
          try {
            await setDoc(doc(db, "users", user.uid), {
                uid: user.uid,
                displayName: user.displayName || user.email?.split('@')[0] || "User",
                email: user.email,
                photoURL: user.photoURL,
                phoneNumber: user.phoneNumber || null,
                lastLogin: Date.now(),
            }, { merge: true });
          } catch (e: any) {
            console.warn("Could not sync user profile to Firestore:", e?.message);
          }
        }
        return { success: true, user };
    } catch (error: any) {
        let message = error?.message || "Failed to sign in with email.";
        if (error?.code === 'auth/invalid-credential' || error?.code === 'auth/wrong-password' || error?.code === 'auth/user-not-found') {
            message = "Incorrect email or password. Please verify and try again.";
        } else if (error?.code === 'auth/invalid-email') {
            message = "Please enter a valid email address.";
        } else if (error?.code === 'auth/user-disabled') {
            message = "This account has been disabled.";
        } else if (error?.code === 'auth/too-many-requests') {
            message = "Too many attempts. Please try again in a few moments.";
        } else if (error?.code === 'auth/operation-not-allowed') {
            message = "Email/Password sign-in is not enabled in Firebase Console. Please enable Email/Password under Authentication > Sign-in method.";
        }
        return { error: error?.code || 'unknown', message };
    }
};

export const signUpWithEmail = async (email: string, pass: string, displayName?: string) => {
    try {
        const result = await createUserWithEmailAndPassword(auth, email.trim(), pass);
        const user = result.user;

        const name = (displayName && displayName.trim()) || user.email?.split('@')[0] || "User";
        try {
          await updateProfile(user, { displayName: name });
        } catch (e) {
          console.warn("Could not update user display name:", e);
        }

        if (
             user.email === 'adistudios.ai.1010@gmail.com' ||
             user.email === 'adistudios.ai.10101@gmail.com' ||
             user.email === 'adityakushwaha5star@gmail.com'
        ) {
             localStorage.setItem("isDeveloper", "true");
        } else {
             localStorage.removeItem("isDeveloper");
        }

        setLocalUser({
          uid: user.uid,
          displayName: name,
          email: user.email || "",
          photoURL: user.photoURL,
          phoneNumber: user.phoneNumber || null,
          isAnonymous: false,
        });

        if (!isQuotaExhausted) {
          try {
            await setDoc(doc(db, "users", user.uid), {
                uid: user.uid,
                displayName: name,
                email: user.email,
                photoURL: user.photoURL,
                phoneNumber: user.phoneNumber || null,
                lastLogin: Date.now(),
                createdAt: Date.now(),
            }, { merge: true });
          } catch (e: any) {
            console.warn("Could not sync user profile to Firestore:", e?.message);
          }
        }
        return { success: true, user };
    } catch (error: any) {
        let message = error?.message || "Failed to create account.";
        if (error?.code === 'auth/email-already-in-use') {
            message = "This email is already registered. Please sign in instead.";
        } else if (error?.code === 'auth/weak-password') {
            message = "Password should be at least 6 characters long.";
        } else if (error?.code === 'auth/invalid-email') {
            message = "Please enter a valid email address.";
        } else if (error?.code === 'auth/operation-not-allowed') {
            message = "Email/Password sign-in is not enabled in Firebase Console. Please enable Email/Password under Authentication > Sign-in method.";
        }
        return { error: error?.code || 'unknown', message };
    }
};

export const resetPasswordWithEmail = async (email: string) => {
    try {
        await sendPasswordResetEmail(auth, email.trim());
        return { success: true };
    } catch (error: any) {
        let message = error?.message || "Failed to send password reset email.";
        if (error?.code === 'auth/user-not-found') {
            message = "No account found with this email address.";
        } else if (error?.code === 'auth/invalid-email') {
            message = "Please enter a valid email address.";
        }
        return { error: error?.code || 'unknown', message };
    }
};

export const signInDeveloperAccount = async () => {
    const devUser: LocalUserProfile = {
      uid: "dev_adityakushwaha5star",
      displayName: "Aditya Kushwaha",
      email: "adityakushwaha5star@gmail.com",
      photoURL: "https://lh3.googleusercontent.com/a/ACg8ocIS05JvD8Z7pC7RzK_example",
      isAnonymous: false,
      providerData: [{
        providerId: "google.com",
        displayName: "Aditya Kushwaha",
        email: "adityakushwaha5star@gmail.com",
        photoURL: null
      }]
    };
    setLocalUser(devUser);
    localStorage.setItem("isDeveloper", "true");
    return { success: true, user: devUser };
};

export const signInGuestAccount = async () => {
    try {
      const res = await signInAnonymously(auth);
      localStorage.removeItem("adi_local_user");
      return { success: true, user: res.user };
    } catch (err: any) {
      console.warn("[Firebase Auth] Anonymous sign in fallback to local session:", err?.message);
      const guestId = "guest_" + Math.random().toString(36).substring(2, 10);
      const guestUser: LocalUserProfile = {
        uid: guestId,
        displayName: "Guest User",
        email: `guest_${guestId.slice(-4)}@adi.local`,
        photoURL: null,
        isAnonymous: true,
        providerData: []
      };
      setLocalUser(guestUser);
      return { success: true, user: guestUser };
    }
};

export const ensureFirebaseAuth = async (): Promise<User | null> => {
  if (auth.currentUser) return auth.currentUser;
  try {
    const res = await signInAnonymously(auth);
    return res.user;
  } catch {
    return null;
  }
};

export const logout = async () => {
    try {
        localStorage.removeItem("isDeveloper");
        setLocalUser(null);
        await signOut(auth);
    } catch (error) {
        console.error("Error signing out:", error);
    }
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: any
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errorMessage = error instanceof Error ? error.message : String(error);
  const errorCode = (error as any)?.code;
  
  const errInfo: FirestoreErrorInfo = {
    error: errorMessage,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
    operationType,
    path
  };
  
  if (errorCode === 'resource-exhausted' || errorMessage.includes("Quota") || errorMessage.includes("quota") || errorMessage.includes("resource-exhausted")) {
      isQuotaExhausted = true;
      console.warn('Firestore Quota Exceeded (falling back to local cache): ', JSON.stringify(errInfo));
      return; // Do not throw to prevent app crashing/spamming
  }
  
  console.warn('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

import {
  saveSessionToIndexedDB,
  saveSessionsToIndexedDB,
  loadSessionsFromIndexedDB,
  deleteSessionFromIndexedDB,
  isSessionStarted
} from "./indexedDBCache";

// Local storage helpers for sessions
export const getLocalSessionsKey = (userId?: string) => userId ? `adi_sessions_${userId}` : 'adi_sessions_guest';

let _lastLocalSerialized = "";
let _pendingIdleSaveHandle: number | null = null;

export const saveSessionsLocally = (
  sessions: ChatSession[],
  userId?: string,
  options?: { activeSessionOnly?: ChatSession; immediate?: boolean }
) => {
  if (typeof window === "undefined" || !Array.isArray(sessions)) return;
  // Explicitly filter out temporary sessions so Temporary Chats are NEVER persisted across reloads
  const nonTempSessions = sessions.filter((s) => !s.isTemporary);

  // Persist to IndexedDB: if activeSessionOnly is passed, update ONLY that 1 session instead of all 40!
  if (options?.activeSessionOnly && !options.activeSessionOnly.isTemporary) {
    saveSessionToIndexedDB(options.activeSessionOnly, userId).catch((err) => {
      console.warn("[IndexedDB] saveSessionLocally error:", err);
    });
  } else {
    saveSessionsToIndexedDB(nonTempSessions, userId).catch((err) => {
      console.warn("[IndexedDB] saveSessionsLocally error:", err);
    });
  }

  const writeLightweightLocal = () => {
    try {
      const startedSessions = nonTempSessions.filter(isSessionStarted);
      const lightweight = startedSessions.slice(0, 40).map((s) => ({
        ...s,
        messages: s.messages.map((m) => ({
          ...m,
          attachments: m.attachments?.filter(a => !a.startsWith("idb-") && (!a.startsWith("data:") || a.length < 4096)),
          generatedImages: m.generatedImages?.filter(img => !img.startsWith("idb-") && (!img.startsWith("data:") || img.length < 4096)),
          generatedVideos: m.generatedVideos?.filter(v => !v.startsWith("idb-") && (!v.startsWith("data:") || v.length < 4096)),
          generatedAudios: m.generatedAudios?.filter(a => !a.startsWith("idb-") && (!a.startsWith("data:") || a.length < 4096)),
        }))
      }));
      const serialized = JSON.stringify(lightweight);
      if (serialized === _lastLocalSerialized) return;
      _lastLocalSerialized = serialized;
      const primaryKey = userId ? `adi_sessions_${userId}` : "adi_guest_sessions";
      localStorage.setItem(primaryKey, serialized);
      localStorage.setItem("adi_latest_sessions", serialized);
    } catch (e) {
      // Quota reached on localStorage is fine because IndexedDB has the full copy
    }
  };

  if (options?.immediate) {
    writeLightweightLocal();
    return;
  }

  if (_pendingIdleSaveHandle !== null) {
    if (typeof (window as any).cancelIdleCallback === "function") {
      (window as any).cancelIdleCallback(_pendingIdleSaveHandle);
    } else {
      clearTimeout(_pendingIdleSaveHandle);
    }
    _pendingIdleSaveHandle = null;
  }

  if (typeof (window as any).requestIdleCallback === "function") {
    _pendingIdleSaveHandle = (window as any).requestIdleCallback(() => {
      _pendingIdleSaveHandle = null;
      writeLightweightLocal();
    }, { timeout: 1500 });
  } else {
    _pendingIdleSaveHandle = window.setTimeout(() => {
      _pendingIdleSaveHandle = null;
      writeLightweightLocal();
    }, 32);
  }
};

export const loadSessionsLocally = (userId?: string): ChatSession[] => {
  if (typeof window === "undefined") return [];
  try {
    const effectiveUid = userId || localStorage.getItem("adi_current_user_uid");
    const raw = (effectiveUid ? localStorage.getItem(`adi_sessions_${effectiveUid}`) : null)
      || localStorage.getItem("adi_latest_sessions")
      || localStorage.getItem("adi_guest_sessions");

    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .map((s: any) => ({
            ...s,
            createdAt: new Date(s.createdAt),
            updatedAt: s.updatedAt ? new Date(s.updatedAt) : new Date(s.createdAt),
            messages: (s.messages || []).map((m: any) => ({
              ...m,
              generatedImages: m.generatedImages?.filter((img: string) => img && !img.startsWith("idb-")),
              generatedVideos: m.generatedVideos?.filter((v: string) => v && !v.startsWith("idb-")),
              generatedAudios: m.generatedAudios?.filter((a: string) => a && !a.startsWith("idb-")),
              attachments: m.attachments?.filter((att: string) => att && !att.startsWith("idb-")),
            }))
          }))
          .filter((s: any) => isSessionStarted(s) && !s.isTemporary);
      }
    }
  } catch (e) {
    console.warn("Failed to parse local sessions:", e);
  }
  return [];
};

export const saveSessionToFirebase = async (userId: string, session: ChatSession) => {
    const path = `users/${userId}/sessions`;
    
    // Only save started conversations (never save empty "New Chat" sessions)
    if (!isSessionStarted(session)) {
      return;
    }

    // Always persist to IndexedDB cache immediately (persists all images & full context)
    try {
      await saveSessionToIndexedDB(session, userId);
    } catch (e) {
      console.warn("Failed to write to IndexedDB cache:", e);
    }

    if (isQuotaExhausted) {
      return;
    }

    // Only attempt Firestore write if authenticated user matches
    if (!auth.currentUser || auth.currentUser.uid !== userId) {
      return;
    }

    try {
        // Automatically migrate any inline base64 media to Firebase Storage references
        let sessionToSave = session;
        try {
          const { migrateSessionMedia } = await import("./mediaStorage");
          const migrated = await migrateSessionMedia(session, userId);
          if (migrated.updated) {
            sessionToSave = migrated.session;
          }
        } catch (migErr) {
          console.warn("[Firebase] Media migration error (non-fatal):", migErr);
        }

        let payload: any = {
            id: sessionToSave.id,
            title: sessionToSave.title,
            userId,
            createdAt: sessionToSave.createdAt instanceof Date ? sessionToSave.createdAt.getTime() : (sessionToSave.createdAt || Date.now()),
            updatedAt: Date.now()
        };

        // All media (images, videos, audio, attachments) are now stored as Storage URLs and metadata,
        // so messages remain lightweight (~20-50KB) and NEVER exceed Firestore document limits.
        payload.messages = JSON.stringify(sessionToSave.messages);

        if (typeof sessionToSave.isPinned === 'boolean') {
             payload.isPinned = sessionToSave.isPinned;
        }

        await setDoc(doc(db, path, sessionToSave.id), payload);
    } catch (error: any) {
        if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
            isQuotaExhausted = true;
            console.warn("Firestore write quota exceeded; sessions are safely cached in IndexedDB.");
            return;
        }
        console.warn(`[Firebase] Session cached in IndexedDB; Firestore sync pending/skipped: ${error?.message || error}`);
    }
}

export const loadSessionsFromFirebase = async (userId: string): Promise<ChatSession[]> => {
    const path = `users/${userId}/sessions`;
    // Load immediately from IndexedDB cache so conversations are immediately accessible offline
    const localSessions = await loadSessionsFromIndexedDB(userId);

    if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) {
      return localSessions;
    }

    try {
        const querySnapshot = await getDocs(collection(db, path));
        const remoteSessions: ChatSession[] = [];
        querySnapshot.forEach((docSnap) => {
            const data = docSnap.data();
            remoteSessions.push({
                ...data,
                id: docSnap.id,
                createdAt: new Date(data.createdAt),
                updatedAt: data.updatedAt ? new Date(data.updatedAt) : new Date(data.createdAt),
                messages: typeof data.messages === 'string' ? JSON.parse(data.messages) : data.messages,
            } as ChatSession);
        });

        // If remote has sessions, merge intelligently with local IndexedDB (preserving local full images)
        if (remoteSessions.length > 0) {
          const sessionMap = new Map<string, ChatSession>();
          // Put remote first
          for (const s of remoteSessions) {
            sessionMap.set(s.id, s);
          }
          // Merge local: if local session has images or more messages, keep the local high-res version
          for (const s of localSessions) {
            const remote = sessionMap.get(s.id);
            if (!remote) {
              sessionMap.set(s.id, s);
            } else {
              // Merge messages by ID to keep all generated images and attachments from local IndexedDB
              const localMsgMap = new Map((s.messages || []).map(m => [m.id, m]));
              const remoteMsgMap = new Map((remote.messages || []).map(m => [m.id, m]));
              const allMsgIds: string[] = [];
              // Preserve message ordering: remote first, then any extra local
              (remote.messages || []).forEach(m => { if (!allMsgIds.includes(m.id)) allMsgIds.push(m.id); });
              (s.messages || []).forEach(m => { if (!allMsgIds.includes(m.id)) allMsgIds.push(m.id); });

              const mergedMessages: Message[] = allMsgIds.map((msgId) => {
                const base = localMsgMap.get(msgId) || remoteMsgMap.get(msgId)!;
                const localMsg = localMsgMap.get(msgId);
                const remoteMsg = remoteMsgMap.get(msgId);
                return {
                  ...base,
                  ...(remoteMsg || {}),
                  ...(localMsg || {}),
                  id: msgId,
                  generatedImages: (localMsg?.generatedImages && localMsg.generatedImages.length > 0) ? localMsg.generatedImages : remoteMsg?.generatedImages,
                  generatedVideos: (localMsg?.generatedVideos && localMsg.generatedVideos.length > 0) ? localMsg.generatedVideos : remoteMsg?.generatedVideos,
                  generatedAudios: (localMsg?.generatedAudios && localMsg.generatedAudios.length > 0) ? localMsg.generatedAudios : remoteMsg?.generatedAudios,
                  attachments: (localMsg?.attachments && localMsg.attachments.length > 0) ? localMsg.attachments : remoteMsg?.attachments,
                  mediaItems: (localMsg?.mediaItems && localMsg.mediaItems.length > 0) ? localMsg.mediaItems : remoteMsg?.mediaItems,
                  originalImageForEdit: localMsg?.originalImageForEdit || remoteMsg?.originalImageForEdit,
                } as Message;
              });

              sessionMap.set(s.id, {
                ...remote,
                ...s,
                messages: mergedMessages,
              });
            }
          }
          const merged = Array.from(sessionMap.values())
            .filter(isSessionStarted)
            .sort((a, b) => {
              const timeA = a.updatedAt ? a.updatedAt.getTime() : a.createdAt.getTime();
              const timeB = b.updatedAt ? b.updatedAt.getTime() : b.createdAt.getTime();
              return timeB - timeA;
            });
          saveSessionsLocally(merged, userId);
          return merged;
        }

        // If remote has 0 sessions but local has sessions, sync local to remote in background
        if (localSessions.length > 0) {
          for (const s of localSessions) {
            saveSessionToFirebase(userId, s).catch(() => {});
          }
        }
        
        return localSessions;
    } catch (error: any) {
        console.warn("[Firebase] Loading from Firestore failed, preserving IndexedDB sessions:", error?.message || error);
        return localSessions;
    }
}

export const deleteSessionFromFirebase = async (userId: string, sessionId: string) => {
    const path = `users/${userId}/sessions`;
    try {
      await deleteSessionFromIndexedDB(sessionId, userId);
      const existing = await loadSessionsFromIndexedDB(userId);
      const filtered = existing.filter(s => s.id !== sessionId);
      saveSessionsLocally(filtered, userId);
    } catch (e) {}

    if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) return;

    try {
        await deleteDoc(doc(db, path, sessionId));
    } catch (error: any) {
        console.warn("[Firebase] Could not delete remote session:", error?.message || error);
    }
}

export interface UserSettings {
  isDarkMode?: boolean;
  theme?: string;
  textColor?: string;
  accentColor?: string;
  voiceSetting?: string;
  model?: string;
  imageApiModel?: string;
  videoApiModel?: string;
  language?: string;
  threeDGenerationEngine?: string;
  allowThreeDFallback?: boolean;
  photoURL?: string | null;
  displayName?: string;
  
  // Personalization settings
  baseTone?: string;
  customInstructions?: string;
  
  // Codex Mode specific settings
  codexTheme?: string;
  codexBgColor?: string;
  codexBorderColor?: string;
  codexAccentColor?: string;
  codexLanguage?: string;
  codexActiveModel?: string;
  codexAutoVoice?: boolean;
  codexEditorFont?: string;
  codexSyntaxTheme?: string;
  
  activeModel?: string; // codex model
  adiType?: string;
  thinkingLevel?: string;
  adiEngine?: 'adi_ai' | 'gemini' | 'puter';
  adiAstraModel?: 'auto' | 'lite' | 'flux' | 'pro';
}

export const saveUserSettingsToFirebase = async (userId: string, settings: UserSettings) => {
    const path = `userSettings/${userId}`;
    try {
      localStorage.setItem(`adi_user_settings_${userId}`, JSON.stringify(settings));
    } catch (e) {}

    if (isQuotaExhausted) return;

    // Only attempt Firestore write if the authenticated user matches userId
    if (!auth.currentUser || auth.currentUser.uid !== userId) {
      return;
    }

    try {
        await setDoc(doc(db, 'userSettings', userId), settings, { merge: true });
    } catch (error: any) {
        if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
            isQuotaExhausted = true;
            return;
        }
        console.warn(`[Firebase] User settings synced to local storage, Firestore sync skipped/pending: ${error?.message || error}`);
    }
}

export const loadUserSettingsFromFirebase = async (userId: string): Promise<UserSettings | null> => {
    const path = `userSettings/${userId}`;
    const getLocalSettings = (): UserSettings | null => {
      try {
        const saved = localStorage.getItem(`adi_user_settings_${userId}`);
        if (saved) return JSON.parse(saved);
      } catch (e) {}
      return null;
    };

    if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) return getLocalSettings();

    try {
        const docSnap = await getDoc(doc(db, 'userSettings', userId));
        if (docSnap.exists()) {
            const data = docSnap.data() as UserSettings;
            try {
              localStorage.setItem(`adi_user_settings_${userId}`, JSON.stringify(data));
            } catch (e) {}
            return data;
        }
        return getLocalSettings();
    } catch (error: any) {
        if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
            isQuotaExhausted = true;
            return getLocalSettings();
        }
        console.warn("Error loading user settings, using cached settings:", error?.message);
        return getLocalSettings();
    }
}

export const saveStudyPlanToFirebase = async (userId: string, plan: StudyPlan) => {
  if (!userId) return;
  try {
    const saved = localStorage.getItem(`adi_study_plans_${userId}`);
    let plans: StudyPlan[] = saved ? JSON.parse(saved) : [];
    const idx = plans.findIndex(p => p.id === plan.id);
    if (idx >= 0) plans[idx] = plan;
    else plans.unshift(plan);
    localStorage.setItem(`adi_study_plans_${userId}`, JSON.stringify(plans));
  } catch (e) {}

  if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) return;

  try {
    const planRef = doc(db, 'users', userId, 'study_plans', plan.id);
    await setDoc(planRef, plan);
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return;
    }
    console.warn(`[Firebase] Study plan cached locally, Firestore sync pending: ${error?.message || error}`);
  }
};

export const loadStudyPlansFromFirebase = async (userId: string): Promise<StudyPlan[]> => {
  if (!userId) return [];
  const getLocalPlans = (): StudyPlan[] => {
    try {
      const saved = localStorage.getItem(`adi_study_plans_${userId}`);
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return [];
  };

  if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) return getLocalPlans();

  try {
    const plansRef = collection(db, 'users', userId, 'study_plans');
    const plansQuery = query(plansRef, orderBy('createdAt', 'desc'));
    const snapshot = await getDocs(plansQuery);
    const plans = snapshot.docs.map(doc => doc.data() as StudyPlan);
    if (plans.length > 0) {
      try {
        localStorage.setItem(`adi_study_plans_${userId}`, JSON.stringify(plans));
      } catch (e) {}
      return plans;
    }
    return getLocalPlans();
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return getLocalPlans();
    }
    console.warn(`[Firebase] Loading study plans from Firestore failed, using cached plans: ${error?.message || error}`);
    return getLocalPlans();
  }
};

export const deleteStudyPlanFromFirebase = async (userId: string, planId: string) => {
  if (!userId || !planId) return;
  try {
    const saved = localStorage.getItem(`adi_study_plans_${userId}`);
    if (saved) {
      let plans: StudyPlan[] = JSON.parse(saved);
      plans = plans.filter(p => p.id !== planId);
      localStorage.setItem(`adi_study_plans_${userId}`, JSON.stringify(plans));
    }
  } catch (e) {}

  if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) return;

  try {
    const planRef = doc(db, 'users', userId, 'study_plans', planId);
    await deleteDoc(planRef);
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return;
    }
    console.warn(`[Firebase] Could not delete remote study plan: ${error?.message || error}`);
  }
};

export const saveLearningProfileToFirebase = async (userId: string, profile: LearningProfile) => {
  if (!userId) return;
  try {
    localStorage.setItem(`adi_learning_profile_${userId}`, JSON.stringify(profile));
  } catch (e) {}

  if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) return;

  try {
    const profileRef = doc(db, 'users', userId, 'learning_profile', profile.id);
    await setDoc(profileRef, profile);
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return;
    }
    console.warn(`[Firebase] Learning profile saved locally, Firestore sync pending: ${error?.message || error}`);
  }
};

export const loadLearningProfileFromFirebase = async (userId: string): Promise<LearningProfile | null> => {
  if (!userId) return null;
  const getLocalProfile = (): LearningProfile | null => {
    try {
      const saved = localStorage.getItem(`adi_learning_profile_${userId}`);
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return null;
  };

  if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) return getLocalProfile();

  try {
    const profileRef = collection(db, 'users', userId, 'learning_profile');
    const snapshot = await getDocs(profileRef);
    if (snapshot.empty) return getLocalProfile();
    const profile = snapshot.docs[0].data() as LearningProfile;
    try {
      localStorage.setItem(`adi_learning_profile_${userId}`, JSON.stringify(profile));
    } catch (e) {}
    return profile;
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return getLocalProfile();
    }
    console.warn(`[Firebase] Learning profile loading from Firestore failed, using cached profile: ${error?.message || error}`);
    return getLocalProfile();
  }
};

export const createStudyGroup = async (group: StudyGroup) => {
  if (isQuotaExhausted) return;
  try {
    const groupRef = doc(db, 'study_groups', group.id);
    await setDoc(groupRef, group);
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `study_groups/${group.id}`);
  }
};

export const joinStudyGroup = async (groupId: string, userId: string) => {
  if (isQuotaExhausted) return;
  try {
    const groupRef = doc(db, 'study_groups', groupId);
    await updateDoc(groupRef, {
      members: arrayUnion(userId),
      updatedAt: Date.now()
    });
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, `study_groups/${groupId}`);
  }
};

export const getStudyGroups = async (userId: string): Promise<StudyGroup[]> => {
  if (isQuotaExhausted) return [];
  try {
    const groupsRef = collection(db, 'study_groups');
    const q = query(groupsRef, where('members', 'array-contains', userId));
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => doc.data() as StudyGroup);
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return [];
    }
    handleFirestoreError(error, OperationType.GET, 'study_groups');
    return [];
  }
};

export const getPublicStudyGroups = async (): Promise<StudyGroup[]> => {
  if (isQuotaExhausted) return [];
  try {
    const groupsRef = collection(db, 'study_groups');
    const q = query(groupsRef, where('isPublic', '==', true));
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => doc.data() as StudyGroup);
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return [];
    }
    handleFirestoreError(error, OperationType.GET, 'study_groups');
    return [];
  }
};

export const sendGroupMessage = async (groupId: string, message: GroupMessage) => {
  if (isQuotaExhausted) return;
  try {
    const msgRef = doc(db, 'study_groups', groupId, 'messages', message.id);
    await setDoc(msgRef, message);
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `study_groups/${groupId}/messages/${message.id}`);
  }
};

export const getGroupMessages = async (groupId: string): Promise<GroupMessage[]> => {
  if (isQuotaExhausted) return [];
  try {
    const msgsRef = collection(db, 'study_groups', groupId, 'messages');
    const q = query(msgsRef, orderBy('createdAt', 'asc'));
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => doc.data() as GroupMessage);
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return [];
    }
    handleFirestoreError(error, OperationType.GET, `study_groups/${groupId}/messages`);
    return [];
  }
};

export const listenToGroupMessages = (groupId: string, callback: (messages: GroupMessage[]) => void) => {
  if (isQuotaExhausted) return () => {};
  const msgsRef = collection(db, 'study_groups', groupId, 'messages');
  const q = query(msgsRef, orderBy('createdAt', 'asc'));
  return onSnapshot(q, (snapshot) => {
    const messages = snapshot.docs.map(doc => doc.data() as GroupMessage);
    callback(messages);
  }, (error: any) => {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return;
    }
    handleFirestoreError(error, OperationType.GET, `study_groups/${groupId}/messages`);
  });
};

// ==========================================
// User Memory & Context Firestore Storage
// ==========================================

export interface UserMemoryData {
  summary: string;
  memories?: string[];
  updatedAt: number;
}

export const saveUserMemoryToFirebase = async (userId: string, data: Partial<UserMemoryData>) => {
  if (!userId) return;
  try {
    const existingRaw = localStorage.getItem(`adi_memory_${userId}`);
    let existing: any = { summary: "", memories: [] };
    if (existingRaw) {
      try { existing = JSON.parse(existingRaw); } catch { existing = { summary: existingRaw, memories: [] }; }
    }
    const merged: UserMemoryData = {
      summary: data.summary !== undefined ? data.summary : (existing.summary || ""),
      memories: data.memories !== undefined ? data.memories : (existing.memories || []),
      updatedAt: Date.now()
    };
    localStorage.setItem(`adi_memory_${userId}`, JSON.stringify(merged));
    localStorage.setItem(`adi_memory_summary_${userId}`, merged.summary);
  } catch (e) {}

  if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) return;

  try {
    const memoryRef = doc(db, 'userMemory', userId);
    await setDoc(memoryRef, {
      ...data,
      userId,
      updatedAt: Date.now()
    }, { merge: true });
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return;
    }
    console.warn(`[Firebase] User memory saved locally, Firestore sync pending: ${error?.message || error}`);
  }
};

export const loadUserMemoryFromFirebase = async (userId: string): Promise<UserMemoryData | null> => {
  if (!userId) return null;
  const getLocalMemory = (): UserMemoryData | null => {
    try {
      const saved = localStorage.getItem(`adi_memory_${userId}`);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (typeof parsed === 'object' && parsed !== null) return parsed;
        } catch {
          return { summary: saved, memories: [], updatedAt: Date.now() };
        }
      }
      const summaryOnly = localStorage.getItem(`adi_memory_summary_${userId}`);
      if (summaryOnly) {
        return { summary: summaryOnly, memories: [], updatedAt: Date.now() };
      }
    } catch (e) {}
    return null;
  };

  if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) {
    return getLocalMemory();
  }

  try {
    const memoryRef = doc(db, 'userMemory', userId);
    const snap = await getDoc(memoryRef);
    if (snap.exists()) {
      const data = snap.data() as UserMemoryData;
      try {
        localStorage.setItem(`adi_memory_${userId}`, JSON.stringify(data));
        if (data.summary) localStorage.setItem(`adi_memory_summary_${userId}`, data.summary);
      } catch (e) {}
      return data;
    }
    return getLocalMemory();
  } catch (error: any) {
    if (error?.code === 'resource-exhausted' || (error?.message && (error.message.includes('Quota') || error.message.includes('quota')))) {
      isQuotaExhausted = true;
      return getLocalMemory();
    }
    console.warn(`[Firebase] Could not load memory from Firestore, using local cache:`, error?.message || error);
    return getLocalMemory();
  }
};

export const addUserMemoryFact = async (userId: string, fact: string): Promise<UserMemoryData> => {
  const current = (await loadUserMemoryFromFirebase(userId)) || { summary: "", memories: [], updatedAt: Date.now() };
  const memories = current.memories ? [...current.memories] : [];
  if (fact.trim() && !memories.includes(fact.trim())) {
    memories.push(fact.trim());
  }
  const updated: UserMemoryData = {
    summary: current.summary,
    memories,
    updatedAt: Date.now()
  };
  await saveUserMemoryToFirebase(userId, updated);
  return updated;
};

export const deleteUserMemoryFact = async (userId: string, index: number): Promise<UserMemoryData> => {
  const current = (await loadUserMemoryFromFirebase(userId)) || { summary: "", memories: [], updatedAt: Date.now() };
  const memories = current.memories ? [...current.memories] : [];
  if (index >= 0 && index < memories.length) {
    memories.splice(index, 1);
  }
  const updated: UserMemoryData = {
    summary: current.summary,
    memories,
    updatedAt: Date.now()
  };
  await saveUserMemoryToFirebase(userId, updated);
  return updated;
};

export const clearUserMemoryFromFirebase = async (userId: string): Promise<void> => {
  try {
    localStorage.removeItem(`adi_memory_${userId}`);
    localStorage.removeItem(`adi_memory_summary_${userId}`);
  } catch (e) {}
  if (isQuotaExhausted || !auth.currentUser || auth.currentUser.uid !== userId) return;
  try {
    const memoryRef = doc(db, 'userMemory', userId);
    await setDoc(memoryRef, { summary: "", memories: [], updatedAt: Date.now() });
  } catch (err: any) {
    console.warn("[Firebase] Could not clear remote memory:", err?.message || err);
  }
};

