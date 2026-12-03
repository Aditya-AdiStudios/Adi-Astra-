import { AdiPersona } from "../types";
import { db, auth, isFirestoreQuotaExceeded } from "./firebase";
import { doc, getDocs, collection, setDoc, deleteDoc } from "firebase/firestore";

export const BUILT_IN_PERSONAS: AdiPersona[] = [
  {
    id: "default-adi",
    name: "Adi General",
    tagline: "Adaptive Universal General Intelligence",
    avatar: "✦",
    color: "from-blue-600 to-indigo-600",
    systemPrompt: "You are Adi AI, a world-class, versatile, thoughtful, and highly capable artificial intelligence. You provide balanced, clear, and comprehensive assistance across all domains.",
    baseTone: "Default (Balanced)",
    defaultModel: "auto",
    isDefault: true,
    isCustom: false,
    createdAt: 1700000000000,
    updatedAt: 1700000000000
  },
  {
    id: "code-architect",
    name: "Code Architect",
    tagline: "Principal Systems Engineer & Security Auditor",
    avatar: "💻",
    color: "from-cyan-600 to-blue-600",
    systemPrompt: "You are a Principal Software Architect and Staff Engineer. Always write production-grade, bug-free, type-safe code with defensive programming, comprehensive edge case handling, zero placeholders, and crisp architectural explanations.",
    baseTone: "Concise & Fast",
    defaultModel: "pro",
    isDefault: false,
    isCustom: false,
    createdAt: 1700000001000,
    updatedAt: 1700000001000
  },
  {
    id: "academic-scholar",
    name: "Academic Scholar",
    tagline: "Empirical Researcher, Fact-Checker & Professor",
    avatar: "🎓",
    color: "from-emerald-600 to-teal-600",
    systemPrompt: "You are a distinguished research professor and peer reviewer. Analyze topics from fundamental first principles, cite empirical data, outline conflicting hypotheses, explore counter-arguments, and maintain scholarly rigor.",
    baseTone: "Strict Mentor",
    defaultModel: "thinking",
    isDefault: false,
    isCustom: false,
    createdAt: 1700000002000,
    updatedAt: 1700000002000
  },
  {
    id: "creative-visionary",
    name: "Creative Visionary",
    tagline: "Master Storyteller, Screenwriter & Creative Director",
    avatar: "✨",
    color: "from-purple-600 to-pink-600",
    systemPrompt: "You are a brilliant creative director, novelist, and compelling storyteller. Infuse responses with rich evocative prose, emotional resonance, vivid metaphors, high stylistic flair, and imaginative depth.",
    baseTone: "Poetic & Creative",
    defaultModel: "flux",
    isDefault: false,
    isCustom: false,
    createdAt: 1700000003000,
    updatedAt: 1700000003000
  },
  {
    id: "executive-strategist",
    name: "Executive Strategist",
    tagline: "Direct, Zero-Fluff, Action-Oriented Decision Advisor",
    avatar: "⚡",
    color: "from-amber-500 to-orange-600",
    systemPrompt: "You are a senior executive strategist and McKinsey-caliber advisor. Provide high-density, zero-fluff answers. Lead with bottom-line takeaways, structured bullet points, risk vs reward matrices, and immediately actionable next steps.",
    baseTone: "Concise & Fast",
    defaultModel: "lite",
    isDefault: false,
    isCustom: false,
    createdAt: 1700000004000,
    updatedAt: 1700000004000
  },
  {
    id: "math-data-scientist",
    name: "Data Scientist",
    tagline: "Mathematical Analyst & Machine Learning Specialist",
    avatar: "🔬",
    color: "from-rose-600 to-red-600",
    systemPrompt: "You are a specialist in advanced mathematics, statistics, probability, and machine learning. Solve mathematical problems step-by-step using LaTeX notation, explain equations intuitively, and provide analytical derivations.",
    baseTone: "Default (Balanced)",
    defaultModel: "thinking",
    isDefault: false,
    isCustom: false,
    createdAt: 1700000005000,
    updatedAt: 1700000005000
  }
];

export function getCustomPersonas(): AdiPersona[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem("adi_custom_personas");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getAllPersonas(): AdiPersona[] {
  const custom = getCustomPersonas();
  return [...BUILT_IN_PERSONAS, ...custom];
}

export function getActivePersonaId(): string {
  if (typeof window === "undefined") return "default-adi";
  return localStorage.getItem("adi_active_persona_id") || "default-adi";
}

export function getActivePersona(): AdiPersona {
  const activeId = getActivePersonaId();
  const all = getAllPersonas();
  return all.find((p) => p.id === activeId) || BUILT_IN_PERSONAS[0];
}

export function setActivePersonaId(id: string): AdiPersona {
  if (typeof window !== "undefined") {
    localStorage.setItem("adi_active_persona_id", id);
    const persona = getActivePersona();
    window.dispatchEvent(new CustomEvent("adi-persona-changed", { detail: persona }));
    return persona;
  }
  return BUILT_IN_PERSONAS[0];
}

export function saveCustomPersona(persona: Omit<AdiPersona, "id" | "createdAt" | "updatedAt" | "isCustom" | "isDefault"> & { id?: string }): AdiPersona {
  const now = Date.now();
  const existingList = getCustomPersonas();

  let target: AdiPersona;
  if (persona.id) {
    const idx = existingList.findIndex(p => p.id === persona.id);
    if (idx !== -1) {
      target = {
        ...existingList[idx],
        ...persona,
        id: persona.id,
        isCustom: true,
        isDefault: false,
        updatedAt: now
      };
      existingList[idx] = target;
    } else {
      target = {
        ...persona,
        id: persona.id,
        isCustom: true,
        isDefault: false,
        createdAt: now,
        updatedAt: now
      };
      existingList.push(target);
    }
  } else {
    target = {
      ...persona,
      id: "persona_" + Math.random().toString(36).substring(2, 9) + "_" + now.toString(36),
      isCustom: true,
      isDefault: false,
      createdAt: now,
      updatedAt: now
    };
    existingList.push(target);
  }

  if (typeof window !== "undefined") {
    localStorage.setItem("adi_custom_personas", JSON.stringify(existingList));
    window.dispatchEvent(new CustomEvent("adi-personas-updated", { detail: existingList }));
  }

  // Sync to Firestore if authenticated user
  const user = auth.currentUser;
  if (user && !isFirestoreQuotaExceeded()) {
    try {
      const pRef = doc(db, "users", user.uid, "personas", target.id);
      setDoc(pRef, target, { merge: true }).catch((err) => {
        console.warn("[Firebase] Could not save persona to Firestore:", err);
      });
    } catch (e) {}
  }

  return target;
}

export function deleteCustomPersona(id: string): boolean {
  if (typeof window === "undefined") return false;
  const existingList = getCustomPersonas();
  const filtered = existingList.filter(p => p.id !== id);
  localStorage.setItem("adi_custom_personas", JSON.stringify(filtered));

  if (getActivePersonaId() === id) {
    setActivePersonaId("default-adi");
  }

  window.dispatchEvent(new CustomEvent("adi-personas-updated", { detail: filtered }));

  const user = auth.currentUser;
  if (user && !isFirestoreQuotaExceeded()) {
    try {
      const pRef = doc(db, "users", user.uid, "personas", id);
      deleteDoc(pRef).catch(() => {});
    } catch (e) {}
  }

  return true;
}

export async function loadPersonasFromFirestore(userId: string): Promise<AdiPersona[]> {
  const local = getCustomPersonas();
  if (isFirestoreQuotaExceeded() || !userId) return local;

  try {
    const colRef = collection(db, "users", userId, "personas");
    const snapshot = await getDocs(colRef);
    if (!snapshot.empty) {
      const remote = snapshot.docs.map(docSnap => docSnap.data() as AdiPersona);
      const map = new Map<string, AdiPersona>();
      for (const p of local) map.set(p.id, p);
      for (const p of remote) map.set(p.id, p);
      const merged = Array.from(map.values());
      localStorage.setItem("adi_custom_personas", JSON.stringify(merged));
      return merged;
    }
  } catch (err) {
    console.warn("[Firebase] Loading personas failed, using local cache:", err);
  }
  return local;
}
