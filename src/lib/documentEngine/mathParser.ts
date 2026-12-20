/**
 * Shared LaTeX & mathematical expression parser for Adi AI PDF, DOCX, and Markdown exports.
 * Converts LaTeX expressions ($V_3$, $V _ 3$, $x^2$, $\alpha + \beta$, \frac{a}{b}, \sqrt{x}, etc.)
 * into a structured Math AST and clean Unicode text without corrupting currency values.
 */

export type MathNode =
  | { type: "text"; value: string }
  | { type: "symbol"; value: string; latex?: string }
  | { type: "sub"; base: MathNode[]; sub: MathNode[] }
  | { type: "sup"; base: MathNode[]; sup: MathNode[] }
  | { type: "subsup"; base: MathNode[]; sub: MathNode[]; sup: MathNode[] }
  | { type: "frac"; num: MathNode[]; den: MathNode[] }
  | { type: "sqrt"; body: MathNode[]; index?: MathNode[] }
  | { type: "group"; children: MathNode[] };

const LATEX_SYMBOLS: Record<string, string> = {
  // Lowercase Greek
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  omicron: "ο",
  pi: "π",
  varpi: "ϖ",
  rho: "ρ",
  varrho: "ϱ",
  sigma: "σ",
  varsigma: "ς",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  // Uppercase Greek
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Upsilon: "Υ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  // Arithmetic & operators
  times: "×",
  div: "÷",
  cdot: "·",
  pm: "±",
  mp: "∓",
  ast: "∗",
  star: "⋆",
  circ: "∘",
  bullet: "•",
  oplus: "⊕",
  otimes: "⊗",
  sum: "∑",
  prod: "∏",
  coprod: "∐",
  int: "∫",
  iint: "∬",
  iiint: "∭",
  oint: "∮",
  partial: "∂",
  nabla: "∇",
  infty: "∞",
  // Relations
  leq: "≤",
  le: "≤",
  geq: "≥",
  ge: "≥",
  neq: "≠",
  ne: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  simeq: "≃",
  cong: "≅",
  propto: "∝",
  ll: "≪",
  gg: "≫",
  perp: "⊥",
  parallel: "∥",
  // Logic & sets
  in: "∈",
  notin: "∉",
  ni: "∋",
  subset: "⊂",
  supset: "⊃",
  subseteq: "⊆",
  supseteq: "⊇",
  cup: "∪",
  cap: "∩",
  emptyset: "∅",
  varnothing: "∅",
  forall: "∀",
  exists: "∃",
  nexists: "∄",
  neg: "¬",
  land: "∧",
  lor: "∨",
  therefore: "∴",
  because: "∵",
  // Arrows
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  leftrightarrow: "↔",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  Leftrightarrow: "⇔",
  implies: "⇒",
  iff: "⇔",
  uparrow: "↑",
  downarrow: "↓",
  mapsto: "↦",
  // Geometry & misc
  angle: "∠",
  triangle: "△",
  degree: "°",
  deg: "°",
  prime: "′",
  hbar: "ℏ",
  ell: "ℓ",
  Re: "ℜ",
  Im: "ℑ",
  aleph: "ℵ",
  dots: "…",
  ldots: "…",
  cdots: "⋯",
  vdots: "⋮",
  ddots: "⋱",
  quad: "  ",
  qquad: "    ",
  // Standard functions (rendered cleanly as plain text without backslash)
  sin: "sin",
  cos: "cos",
  tan: "tan",
  cot: "cot",
  sec: "sec",
  csc: "csc",
  arcsin: "arcsin",
  arccos: "arccos",
  arctan: "arctan",
  sinh: "sinh",
  cosh: "cosh",
  tanh: "tanh",
  log: "log",
  ln: "ln",
  lg: "lg",
  exp: "exp",
  lim: "lim",
  max: "max",
  min: "min",
  sup: "sup",
  inf: "inf",
  det: "det",
  dim: "dim",
  ker: "ker",
  mod: "mod",
  bmod: "mod",
  pmod: "mod",
  gcd: "gcd",
  lcm: "lcm",
  percent: "%",
  // Delimiters
  left: "",
  right: "",
  big: "",
  Big: "",
  bigg: "",
  Bigg: "",
  displaystyle: "",
  textstyle: "",
  scriptstyle: "",
  limits: "",
  nolimits: "",
};

const SUBSCRIPT_MAP: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  a: "ₐ",
  e: "ₑ",
  h: "ₕ",
  i: "ᵢ",
  j: "ⱼ",
  k: "ₖ",
  l: "ₗ",
  m: "ₘ",
  n: "ₙ",
  o: "ₒ",
  p: "ₚ",
  r: "ᵣ",
  s: "ₛ",
  t: "ₜ",
  u: "ᵤ",
  v: "ᵥ",
  x: "ₓ",
  "β": "ᵦ",
  "γ": "ᵧ",
  "ρ": "ᵨ",
  "φ": "ᵩ",
  "χ": "ᵪ",
};

const SUPERSCRIPT_MAP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  a: "ᵃ",
  b: "ᵇ",
  c: "ᶜ",
  d: "ᵈ",
  e: "ᵉ",
  f: "ᶠ",
  g: "ᵍ",
  h: "ʰ",
  i: "ⁱ",
  j: "ʲ",
  k: "ᵏ",
  l: "ˡ",
  m: "ᵐ",
  n: "ⁿ",
  o: "ᵒ",
  p: "ᵖ",
  r: "ʳ",
  s: "ˢ",
  t: "ᵗ",
  u: "ᵘ",
  v: "ᵛ",
  w: "ʷ",
  x: "ˣ",
  y: "ʸ",
  z: "ᶻ",
  A: "ᴬ",
  B: "ᴮ",
  D: "ᴰ",
  E: "ᴱ",
  G: "ᴳ",
  H: "ᴴ",
  I: "ᴵ",
  J: "ᴶ",
  K: "ᴷ",
  L: "ᴸ",
  M: "ᴹ",
  N: "ᴺ",
  O: "ᴼ",
  P: "ᴾ",
  R: "ᴿ",
  T: "ᵀ",
  U: "ᵁ",
  V: "ⱽ",
  W: "ᵂ",
  "−": "⁻",
};

export function toUnicodeSubscript(str: string): string | null {
  let out = "";
  for (const ch of str) {
    if (SUBSCRIPT_MAP[ch]) {
      out += SUBSCRIPT_MAP[ch];
    } else if (ch === " ") {
      continue;
    } else {
      return null;
    }
  }
  return out || null;
}

export function toUnicodeSuperscript(str: string): string | null {
  let out = "";
  for (const ch of str) {
    if (SUPERSCRIPT_MAP[ch]) {
      out += SUPERSCRIPT_MAP[ch];
    } else if (ch === " ") {
      continue;
    } else {
      return null;
    }
  }
  return out || null;
}

function skipWhitespace(src: string, pos: number): number {
  while (pos < src.length && /\s/.test(src[pos])) pos++;
  return pos;
}

function readBracedGroup(src: string, pos: number): { content: string; nextPos: number } {
  pos = skipWhitespace(src, pos);
  if (pos >= src.length) return { content: "", nextPos: pos };
  if (src[pos] === "{") {
    let depth = 1;
    let i = pos + 1;
    while (i < src.length && depth > 0) {
      if (src[i] === "\\" && i + 1 < src.length) {
        i += 2;
        continue;
      }
      if (src[i] === "{") depth++;
      else if (src[i] === "}") depth--;
      i++;
    }
    const end = depth === 0 ? i - 1 : i;
    return { content: src.slice(pos + 1, end), nextPos: i };
  }
  if (src[pos] === "\\") {
    const cmdMatch = src.slice(pos + 1).match(/^([a-zA-Z]+|[^a-zA-Z])/);
    if (cmdMatch) {
      return { content: "\\" + cmdMatch[1], nextPos: pos + 1 + cmdMatch[1].length };
    }
  }
  return { content: src[pos], nextPos: pos + 1 };
}

function readOptionalBracketGroup(
  src: string,
  pos: number
): { content: string; nextPos: number } | null {
  pos = skipWhitespace(src, pos);
  if (src[pos] !== "[") return null;
  let depth = 1;
  let i = pos + 1;
  while (i < src.length && depth > 0) {
    if (src[i] === "[") depth++;
    else if (src[i] === "]") depth--;
    i++;
  }
  const end = depth === 0 ? i - 1 : i;
  return { content: src.slice(pos + 1, end), nextPos: i };
}

/**
 * Parse a LaTeX math string (without surrounding $ delimiters) into a structured MathNode[].
 */
export function parseLatexToAst(rawLatex: string): MathNode[] {
  // Normalize whitespace around _ and ^ (e.g. "V _ 3" -> "V_3", "x ^ 2" -> "x^2")
  const src = String(rawLatex || "")
    .replace(/\\,/g, " ")
    .replace(/\\;/g, " ")
    .replace(/\\:/g, " ")
    .replace(/\\!/g, "")
    .replace(/\\\s/g, " ")
    .replace(/\s*_\s*/g, "_")
    .replace(/\s*\^\s*/g, "^")
    .trim();

  const nodes: MathNode[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    // Commands starting with backslash
    if (ch === "\\") {
      if (i + 1 >= src.length) {
        i++;
        continue;
      }
      const next = src[i + 1];
      if (!/[a-zA-Z]/.test(next)) {
        // Escaped punctuation: \{ \} \% \_ \$ \& \#
        if (next === "\\") {
          nodes.push({ type: "text", value: " " });
        } else {
          nodes.push({ type: "text", value: next });
        }
        i += 2;
        continue;
      }

      const cmdMatch = src.slice(i + 1).match(/^[a-zA-Z]+/);
      const cmd = cmdMatch ? cmdMatch[0] : "";
      i += 1 + cmd.length;

      if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
        const num = readBracedGroup(src, i);
        const den = readBracedGroup(src, num.nextPos);
        i = den.nextPos;
        nodes.push({
          type: "frac",
          num: parseLatexToAst(num.content),
          den: parseLatexToAst(den.content),
        });
        continue;
      }

      if (cmd === "sqrt") {
        const optIdx = readOptionalBracketGroup(src, i);
        const body = readBracedGroup(src, optIdx ? optIdx.nextPos : i);
        i = body.nextPos;
        nodes.push({
          type: "sqrt",
          body: parseLatexToAst(body.content),
          index: optIdx ? parseLatexToAst(optIdx.content) : undefined,
        });
        continue;
      }

      if (
        cmd === "text" ||
        cmd === "mathrm" ||
        cmd === "mathbf" ||
        cmd === "mathit" ||
        cmd === "mathsf" ||
        cmd === "mathtt" ||
        cmd === "operatorname"
      ) {
        const grp = readBracedGroup(src, i);
        i = grp.nextPos;
        nodes.push({ type: "text", value: grp.content });
        continue;
      }

      if (cmd === "vec" || cmd === "bar" || cmd === "hat" || cmd === "tilde" || cmd === "overline") {
        const grp = readBracedGroup(src, i);
        i = grp.nextPos;
        const inner = parseLatexToAst(grp.content);
        const accentMap: Record<string, string> = {
          vec: "\u20D7",
          bar: "\u0304",
          overline: "\u0304",
          hat: "\u0302",
          tilde: "\u0303",
        };
        const unicode = mathAstToUnicode(inner);
        nodes.push({
          type: "symbol",
          value: unicode.length === 1 ? unicode + accentMap[cmd] : unicode,
          latex: `\\${cmd}{${grp.content}}`,
        });
        continue;
      }

      if (cmd in LATEX_SYMBOLS) {
        const mapped = LATEX_SYMBOLS[cmd];
        if (mapped) {
          nodes.push({ type: "symbol", value: mapped, latex: `\\${cmd}` });
        }
        continue;
      }

      // Unknown command fallback: strip backslash cleanly
      nodes.push({ type: "text", value: cmd });
      continue;
    }

    // Grouped expression {...}
    if (ch === "{") {
      const grp = readBracedGroup(src, i);
      i = grp.nextPos;
      nodes.push({ type: "group", children: parseLatexToAst(grp.content) });
      continue;
    }

    // Subscript / Superscript attached to preceding node
    if (ch === "_" || ch === "^") {
      const isSub = ch === "_";
      const arg = readBracedGroup(src, i + 1);
      i = arg.nextPos;
      const argNodes = parseLatexToAst(arg.content);

      const prev = nodes.length > 0 ? nodes.pop()! : { type: "text" as const, value: "" };

      // Check if previous node is a multi-char text token; attach script to its last character
      let baseNodes: MathNode[];
      if (prev.type === "text" && prev.value.length > 1 && !/\s$/.test(prev.value)) {
        const prefix = prev.value.slice(0, -1);
        const lastChar = prev.value.slice(-1);
        nodes.push({ type: "text", value: prefix });
        baseNodes = [{ type: "text", value: lastChar }];
      } else if (prev.type === "sub" && !isSub) {
        nodes.push({ type: "subsup", base: prev.base, sub: prev.sub, sup: argNodes });
        continue;
      } else if (prev.type === "sup" && isSub) {
        nodes.push({ type: "subsup", base: prev.base, sub: argNodes, sup: prev.sup });
        continue;
      } else {
        baseNodes = [prev];
      }

      nodes.push(
        isSub
          ? { type: "sub", base: baseNodes, sub: argNodes }
          : { type: "sup", base: baseNodes, sup: argNodes }
      );
      continue;
    }

    // Handle ASCII hyphen-minus as math minus only between expressions
    if (ch === "-") {
      nodes.push({ type: "symbol", value: "−" });
      i++;
      continue;
    }

    // Collapse multiple spaces into one
    if (/\s/.test(ch)) {
      if (nodes.length > 0) {
        const last = nodes[nodes.length - 1];
        if (!(last.type === "text" && last.value.endsWith(" "))) {
          nodes.push({ type: "text", value: " " });
        }
      }
      i = skipWhitespace(src, i);
      continue;
    }

    // Accumulate plain text run
    let text = "";
    while (
      i < src.length &&
      src[i] !== "\\" &&
      src[i] !== "{" &&
      src[i] !== "}" &&
      src[i] !== "_" &&
      src[i] !== "^" &&
      src[i] !== "-" &&
      !/\s/.test(src[i])
    ) {
      text += src[i];
      i++;
    }
    if (text) {
      nodes.push({ type: "text", value: text });
    }
  }

  return nodes;
}

/**
 * Convert a MathNode[] AST into clean, readable Unicode string (zero raw LaTeX delimiters).
 */
export function mathAstToUnicode(nodes: MathNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
        case "symbol":
          return node.value;
        case "group":
          return mathAstToUnicode(node.children);
        case "sub": {
          const base = mathAstToUnicode(node.base);
          const subRaw = mathAstToUnicode(node.sub);
          const uni = toUnicodeSubscript(subRaw);
          return base + (uni ?? `_${subRaw}`);
        }
        case "sup": {
          const base = mathAstToUnicode(node.base);
          const supRaw = mathAstToUnicode(node.sup);
          const uni = toUnicodeSuperscript(supRaw);
          return base + (uni ?? `^${supRaw}`);
        }
        case "subsup": {
          const base = mathAstToUnicode(node.base);
          const subRaw = mathAstToUnicode(node.sub);
          const supRaw = mathAstToUnicode(node.sup);
          const uniSub = toUnicodeSubscript(subRaw) ?? `_${subRaw}`;
          const uniSup = toUnicodeSuperscript(supRaw) ?? `^${supRaw}`;
          return base + uniSub + uniSup;
        }
        case "frac": {
          const num = mathAstToUnicode(node.num).trim();
          const den = mathAstToUnicode(node.den).trim();
          const numFmt = num.length > 2 && /[+\-−\s]/.test(num) ? `(${num})` : num;
          const denFmt = den.length > 2 && /[+\-−\s]/.test(den) ? `(${den})` : den;
          return `${numFmt}/${denFmt}`;
        }
        case "sqrt": {
          const body = mathAstToUnicode(node.body).trim();
          const idx = node.index ? mathAstToUnicode(node.index).trim() : "";
          const rootSymbol = idx === "3" ? "∛" : idx === "4" ? "∜" : idx ? `${toUnicodeSuperscript(idx) ?? idx}√` : "√";
          return body.length > 1 ? `${rootSymbol}(${body})` : `${rootSymbol}${body}`;
        }
      }
    })
    .join("")
    .replace(/\s{2,}/g, " ");
}

export function latexToUnicode(latex: string): string {
  return mathAstToUnicode(parseLatexToAst(latex));
}

/**
 * Determine whether the content between two single `$` characters is a real math expression
 * rather than two currency amounts like "$50 and $100".
 */
export function isLikelyInlineMath(inner: string): boolean {
  const trimmed = inner.trim();
  if (!trimmed) return false;
  // Pure currency numbers or starting/ending with space inside `$ ... $`
  if (/^\s|\s$/.test(inner)) return false;
  // Currency pattern: "$50,000" or "$10.99"
  if (/^\d[\d,]*(\.\d+)?\s*(and|or|to|per|–|-)\s*/i.test(trimmed)) return false;
  if (/^\d[\d,]*(\.\d+)?$/.test(trimmed)) return false;
  // Unmistakable math markers: LaTeX commands, subscripts, superscripts, Greek/math symbols, single variable
  if (/\\[a-zA-Z]+|[_^=+\-*/<>≤≥≠≈±×÷→√∑∫]|^[a-zA-Z]$|^[a-zA-Z]\d+$/.test(trimmed)) {
    return true;
  }
  // Short alphanumeric equation fragment like "a + b", "2x", "PV = nRT"
  if (trimmed.length <= 60 && !/[.?!]{2}/.test(trimmed) && /^[a-zA-Z0-9\s()[\]{},+\-*/=<>^_\\.'′]+$/.test(trimmed)) {
    const words = trimmed.split(/\s+/).filter((w) => /^[a-zA-Z]{3,}$/.test(w));
    return words.length <= 1;
  }
  return false;
}

/**
 * Normalize all inline and display LaTeX expressions in a text string to clean Unicode math,
 * preserving fenced code blocks, inline code, and real currency figures.
 */
export function normalizeMathInText(input: string): string {
  if (!input) return "";

  const codePlaceholders: string[] = [];
  let text = input.replace(/```[\s\S]*?```|`[^`\n]+`/g, (match) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(match);
    return `\uE000CODE${idx}\uE001`;
  });

  // 1. Display math $$...$$ and \[...\]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => latexToUnicode(expr));
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr) => latexToUnicode(expr));

  // 2. Inline math \(...\)
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, expr) => latexToUnicode(expr));

  // 3. Inline math $...$ (including spaced forms like "$V _ 3$", skipping currency)
  text = text.replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (full, inner) => {
    if (!isLikelyInlineMath(inner)) return full;
    return latexToUnicode(inner);
  });

  // 4. Bare chemical/grammar/math tokens with explicit spaced subscripts like "V _ 3" or "V_1", "V_2", "V_3"
  text = text.replace(/\b([A-Z])\s*_\s*([0-9n])\b/g, (full, letter, sub) => {
    const uni = toUnicodeSubscript(sub);
    return uni ? `${letter}${uni}` : full;
  });

  // 5. Bare superscripts like "x^2", "10^6", "cm^2", "m^3" outside code/URLs
  text = text.replace(/\b([a-zA-Z0-9])\s*\^\s*([0-9n+-]+)\b/g, (full, base, sup) => {
    const uni = toUnicodeSuperscript(sup);
    return uni ? `${base}${uni}` : full;
  });

  // Restore code blocks
  text = text.replace(/\uE000CODE(\d+)\uE001/g, (_, idx) => codePlaceholders[Number(idx)] ?? "");

  return text;
}
