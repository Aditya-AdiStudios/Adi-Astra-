/**
 * Shared structured Document AST parser for Adi AI PDF, DOCX, and Markdown generation.
 * Normalizes malformed LLM markdown (**___**, unmatched **, missing spaces, raw LaTeX)
 * into a clean intermediate representation consumed identically by PDF and DOCX renderers.
 */

import {
  isLikelyInlineMath,
  latexToUnicode,
  normalizeMathInText,
  parseLatexToAst,
  type MathNode,
} from "./mathParser";

export type TextAlignment = "left" | "center" | "right";

export type InlineNode =
  | { type: "text"; value: string }
  | { type: "bold"; children: InlineNode[] }
  | { type: "italic"; children: InlineNode[] }
  | { type: "boldItalic"; children: InlineNode[] }
  | { type: "underline"; children: InlineNode[] }
  | { type: "strike"; children: InlineNode[] }
  | { type: "highlight"; children: InlineNode[] }
  | { type: "code"; value: string }
  | { type: "link"; label: InlineNode[]; url: string }
  | { type: "math"; latex: string; ast: MathNode[]; unicode: string }
  | { type: "lineBreak" };

export interface ListItemNode {
  ordered: boolean;
  marker: string;
  level: number;
  inline: InlineNode[];
  /** Distinct continuation sub-lines belonging to this item (e.g. Negative:, Interrogative:) */
  subLines: InlineNode[][];
  children: ListNode[];
}

export interface ListNode {
  type: "list";
  ordered: boolean;
  items: ListItemNode[];
}

export interface TableBlockNode {
  type: "table";
  headers: InlineNode[][];
  rows: InlineNode[][][];
  alignments: TextAlignment[];
}

export type BlockNode =
  | { type: "title"; inline: InlineNode[] }
  | { type: "subtitle"; inline: InlineNode[] }
  | { type: "heading"; level: 1 | 2 | 3 | 4; inline: InlineNode[] }
  | { type: "paragraph"; inline: InlineNode[]; keepWithNext?: boolean }
  | ListNode
  | TableBlockNode
  | { type: "code"; language: string; lines: string[] }
  | { type: "blockquote"; blocks: BlockNode[] }
  | { type: "mathBlock"; latex: string; ast: MathNode[]; unicode: string }
  | { type: "image"; src: string; alt: string }
  | { type: "hr" }
  | { type: "pageBreak" };

export interface DocumentAst {
  brandName: "Adi AI";
  brandSubtitle: "Powered by UI";
  title?: string;
  blocks: BlockNode[];
}

/**
 * Strip internal system tags and legacy auto-generated headers without losing real content.
 */
export function stripInternalTags(raw: string): string {
  return String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "")
    .replace(/<adi-generating-3d[\s\S]*?(?:<\/adi-generating-3d>|\/?>)/gi, "")
    .replace(/<adi-canvas[\s\S]*?(?:<\/adi-canvas>|$)/gi, "")
    .replace(/<adi-video[\s\S]*?(?:<\/adi-video>|\/?>)/gi, "")
    .replace(/<adi-cite[\s\S]*?<\/adi-cite>/gi, "")
    .replace(/<details[\s\S]*?<\/details>/gi, "")
    .replace(/^\s*#*\s*Adi\s*AI\s*[-–—]\s*(HD\s*Notes|Study\s*Notes)\s*$/gim, "")
    .replace(/^\s*Adi\s*AI\s*Answer\s*$/gim, "")
    .replace(/⚆_⚆/g, "")
    .trim();
}

/**
 * Repair common malformed LLM markdown artifacts (such as **___**, spaces inside ** **,
 * or unmatched closing ** like "Interrog.Negative:**") outside fenced/inline code blocks.
 */
export function repairMalformedMarkdownLine(line: string): string {
  if (!line) return "";

  const codeParts: string[] = [];
  let text = line.replace(/`[^`\n]+`/g, (m) => {
    const idx = codeParts.length;
    codeParts.push(m);
    return `\uE002CODE${idx}\uE003`;
  });

  // Remove broken placeholder emphasis tokens like **___**, ** __ **, ****, __ __
  text = text.replace(/\*{2,3}\s*_{2,}\s*\*{2,3}/g, "");
  text = text.replace(/_{2,}\s*\*{1,3}\s*_{2,}/g, "");
  text = text.replace(/\*{4,}/g, "");

  // Normalize missing space inside stuck dotted label like "Interrog.Negative:" -> "Interrog. Negative:"
  text = text.replace(/([A-Za-z]{2,}\.)([A-Z][a-z]{2,}:)/g, "$1 $2");

  // Fix ** word ** -> **word** (CommonMark refuses to render bold with inner spaces)
  text = text.replace(/\*\*([^\n*]+?)\*\*/g, (full, inner) => {
    const trimmed = inner.trim();
    if (!trimmed || /^[_*\s]+$/.test(trimmed)) return "";
    // Preserve outer boundary spacing cleanly
    const leading = inner.startsWith(" ") ? " " : "";
    const trailing = inner.endsWith(" ") ? " " : "";
    return `${leading}**${trimmed}**${trailing}`;
  });

  // Repair unmatched "**" right after a label colon (e.g., "Interrog. Negative:** text")
  const starPairs = (text.match(/\*\*/g) || []).length;
  if (starPairs % 2 === 1) {
    // Check for orphan closing "**" immediately after "Label:"
    const orphanLabelRe = /(?:^|(?<=[.?!,;)\s]))([A-Z][A-Za-z0-9./' -]{0,30}:)\*\*/;
    if (orphanLabelRe.test(text)) {
      text = text.replace(orphanLabelRe, "**$1**");
    } else if (/^\s*\*\*[A-Za-z0-9][^*\n]{0,60}$/.test(text)) {
      // Unclosed opening ** at start of a short line
      const colonIdx = text.indexOf(":");
      if (colonIdx > 2 && colonIdx < 45) {
        text = text.slice(0, colonIdx + 1) + "**" + text.slice(colonIdx + 1);
      } else {
        text = text + "**";
      }
    } else {
      // Strip lone stray ** so it never shows as raw asterisks
      text = text.replace(/\*\*/, "");
    }
  }

  // Restore inline code
  text = text.replace(/\uE002CODE(\d+)\uE003/g, (_, idx) => codeParts[Number(idx)] ?? "");

  return text;
}

/**
 * Strip HTML <br> tags to newline markers inside text lines.
 */
function normalizeHtmlBreaks(text: string): string {
  return text.replace(/<br\s*\/?>/gi, "\n");
}

/**
 * Parse inline markdown (bold, italic, boldItalic, underline, strike, highlight, code, links,
 * inline LaTeX math, HTML <b>/<strong>/<i>/<em>/<u>/<mark>) recursively into InlineNode[].
 */
export function parseInline(rawInput: string): InlineNode[] {
  const input = normalizeHtmlBreaks(rawInput || "");
  if (!input) return [];

  const nodes: InlineNode[] = [];
  let i = 0;

  const pushText = (val: string) => {
    if (!val) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === "text") {
      prev.value += val;
    } else {
      nodes.push({ type: "text", value: val });
    }
  };

  while (i < input.length) {
    // Explicit newline
    if (input[i] === "\n") {
      nodes.push({ type: "lineBreak" });
      i++;
      continue;
    }

    // Inline HTML tags for formatting (<b>, <strong>, <i>, <em>, <u>, <mark>, <s>, <del>)
    if (input[i] === "<") {
      const htmlTagMatch = input
        .slice(i)
        .match(/^<(strong|b|em|i|u|mark|s|del|code)\b[^>]*>([\s\S]*?)<\/\1>/i);
      if (htmlTagMatch) {
        const tag = htmlTagMatch[1].toLowerCase();
        const inner = htmlTagMatch[2];
        i += htmlTagMatch[0].length;
        if (tag === "code") {
          nodes.push({ type: "code", value: inner });
        } else if (tag === "strong" || tag === "b") {
          nodes.push({ type: "bold", children: parseInline(inner) });
        } else if (tag === "em" || tag === "i") {
          nodes.push({ type: "italic", children: parseInline(inner) });
        } else if (tag === "u") {
          nodes.push({ type: "underline", children: parseInline(inner) });
        } else if (tag === "mark") {
          nodes.push({ type: "highlight", children: parseInline(inner) });
        } else {
          nodes.push({ type: "strike", children: parseInline(inner) });
        }
        continue;
      }

      // <sub> / <sup> HTML tags
      const subSupMatch = input.slice(i).match(/^<(sub|sup)>([\s\S]*?)<\/\1>/i);
      if (subSupMatch) {
        const isSub = subSupMatch[1].toLowerCase() === "sub";
        const inner = subSupMatch[2];
        const latex = isSub ? `_{${inner}}` : `^{${inner}}`;
        nodes.push({
          type: "math",
          latex,
          ast: parseLatexToAst(latex),
          unicode: latexToUnicode(latex),
        });
        i += subSupMatch[0].length;
        continue;
      }
    }

    // Escaped markdown characters: \*, \_, \$, \\, \`
    if (input[i] === "\\" && i + 1 < input.length) {
      const next = input[i + 1];
      // Inline LaTeX \(...\)
      if (next === "(") {
        const end = input.indexOf("\\)", i + 2);
        if (end !== -1) {
          const latex = input.slice(i + 2, end).trim();
          const ast = parseLatexToAst(latex);
          nodes.push({
            type: "math",
            latex,
            ast,
            unicode: latexToUnicode(latex),
          });
          i = end + 2;
          continue;
        }
      }
      // Inline display LaTeX \[...\]
      if (next === "[") {
        const end = input.indexOf("\\]", i + 2);
        if (end !== -1) {
          const latex = input.slice(i + 2, end).trim();
          const ast = parseLatexToAst(latex);
          nodes.push({
            type: "math",
            latex,
            ast,
            unicode: latexToUnicode(latex),
          });
          i = end + 2;
          continue;
        }
      }
      if ("*_`$[](){}#+-!\\".includes(next)) {
        pushText(next);
        i += 2;
        continue;
      }
    }

    // Inline code `...`
    if (input[i] === "`") {
      const end = input.indexOf("`", i + 1);
      if (end !== -1) {
        nodes.push({ type: "code", value: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Display math inside inline context $$...$$
    if (input.startsWith("$$", i)) {
      const end = input.indexOf("$$", i + 2);
      if (end !== -1) {
        const latex = input.slice(i + 2, end).trim();
        nodes.push({
          type: "math",
          latex,
          ast: parseLatexToAst(latex),
          unicode: latexToUnicode(latex),
        });
        i = end + 2;
        continue;
      }
    }

    // Inline math $...$
    if (input[i] === "$") {
      const end = input.indexOf("$", i + 1);
      if (end !== -1 && end > i + 1 && !input.slice(i + 1, end).includes("\n")) {
        const inner = input.slice(i + 1, end);
        if (isLikelyInlineMath(inner)) {
          const latex = inner.trim();
          nodes.push({
            type: "math",
            latex,
            ast: parseLatexToAst(latex),
            unicode: latexToUnicode(latex),
          });
          i = end + 1;
          continue;
        }
      }
    }

    // Link [label](url)
    if (input[i] === "[") {
      const linkMatch = input.slice(i).match(/^\[([^\]]+)\]\(([^)\s]+)\)/);
      if (linkMatch) {
        nodes.push({
          type: "link",
          label: parseInline(linkMatch[1]),
          url: linkMatch[2],
        });
        i += linkMatch[0].length;
        continue;
      }
    }

    // Bold-italic ***...***
    if (input.startsWith("***", i)) {
      const end = input.indexOf("***", i + 3);
      if (end !== -1 && end > i + 3) {
        const inner = input.slice(i + 3, end).trim();
        if (inner && !/^_+$/.test(inner)) {
          nodes.push({ type: "boldItalic", children: parseInline(inner) });
          i = end + 3;
          continue;
        }
      }
    }

    // Bold **...**
    if (input.startsWith("**", i)) {
      const end = input.indexOf("**", i + 2);
      if (end !== -1 && end > i + 2) {
        const inner = input.slice(i + 2, end).trim();
        if (inner && !/^_+$/.test(inner)) {
          nodes.push({ type: "bold", children: parseInline(inner) });
          i = end + 2;
          continue;
        }
      }
    }

    // Bold __...__
    if (input.startsWith("__", i)) {
      const end = input.indexOf("__", i + 2);
      if (end !== -1 && end > i + 2) {
        const inner = input.slice(i + 2, end).trim();
        if (inner && !/^_+$/.test(inner)) {
          nodes.push({ type: "bold", children: parseInline(inner) });
          i = end + 2;
          continue;
        }
      }
    }

    // Highlight ==...==
    if (input.startsWith("==", i)) {
      const end = input.indexOf("==", i + 2);
      if (end !== -1 && end > i + 2) {
        nodes.push({ type: "highlight", children: parseInline(input.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if (input.startsWith("~~", i)) {
      const end = input.indexOf("~~", i + 2);
      if (end !== -1 && end > i + 2) {
        nodes.push({ type: "strike", children: parseInline(input.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    // Italic *...* (single asterisk, not followed by space)
    if (input[i] === "*" && i + 1 < input.length && !/\s/.test(input[i + 1]) && input[i + 1] !== "*") {
      const end = input.indexOf("*", i + 1);
      if (end !== -1 && end > i + 1 && !/\s/.test(input[end - 1])) {
        nodes.push({ type: "italic", children: parseInline(input.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }

    // Bare math token with explicit subscript or superscript (e.g. "V_3", "V _ 3", "x^2")
    const bareScriptMatch = input.slice(i).match(/^([A-Za-z])\s*([_^])\s*(\{[^}]+\}|[0-9n+-]+)(?![A-Za-z_])/);
    if (
      bareScriptMatch &&
      (i === 0 || !/[A-Za-z0-9_]/.test(input[i - 1])) &&
      !(bareScriptMatch[2] === "_" && /^[a-z]$/.test(bareScriptMatch[1]) && /^[a-zA-Z]/.test(bareScriptMatch[3]))
    ) {
      const latex = `${bareScriptMatch[1]}${bareScriptMatch[2]}${bareScriptMatch[3]}`;
      nodes.push({
        type: "math",
        latex,
        ast: parseLatexToAst(latex),
        unicode: latexToUnicode(latex),
      });
      i += bareScriptMatch[0].length;
      continue;
    }

    // Regular character
    pushText(input[i]);
    i++;
  }

  return nodes;
}

export function inlineToPlainText(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case "text":
        case "code":
          return n.value;
        case "math":
          return n.unicode;
        case "lineBreak":
          return "\n";
        case "link":
          return inlineToPlainText(n.label);
        default:
          return inlineToPlainText(n.children);
      }
    })
    .join("");
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      current += "|";
      i++;
      continue;
    }
    if (ch === "`") inCode = !inCode;
    if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-") || !trimmed.includes("|")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.replace(/\s/g, "")));
}

function parseTableAlignments(separatorLine: string): TextAlignment[] {
  return splitTableRow(separatorLine).map((cell) => {
    const c = cell.replace(/\s/g, "");
    if (c.startsWith(":") && c.endsWith(":")) return "center";
    if (c.endsWith(":")) return "right";
    return "left";
  });
}

function isLabeledContinuationLine(line: string): boolean {
  const trimmed = line.trim();
  // Starts with bold label like "**Negative:**" or plain grammar/section label "Negative:" / "Example:"
  return (
    /^\*\*[A-Za-z0-9][A-Za-z0-9.\s/'()&-]{0,36}:\*\*/.test(trimmed) ||
    /^(Affirmative|Negative|Interrogative|Interrog\.?\s*Negative|Structure|Formula|Example|Note|Tip|Summary|Rule|Answer|Solution|Explanation|Definition|Result|Step\s+\d+)\s*:/i.test(
      trimmed
    )
  );
}

/**
 * Split collapsed grammar sub-lines (e.g. "Negative: ... Interrogative: ... **Interrog. Negative:** ...")
 * into separate lines so they never collapse onto a single paragraph line in DOCX, PDF, or Markdown.
 */
function splitCollapsedLabelLines(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  const labelPattern =
    /(?<=[.?!)\]]\s+)(?<!\bInterrog\.\s+)(?=(?:\*{0,2})(?:Affirmative|Negative|Interrogative|Interrog\.?\s*Negative)\s*:)/gi;
  const parts = trimmed
    .split(labelPattern)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.map((p) => {
    // Strip accidental leftover ** at start of label if paired with :**
    const cleanP = p.replace(/^\*\*((?:Affirmative|Negative|Interrogative|Interrog\.?\s*Negative)\s*:)\*\*\s*\*\*/i, "**$1** ");
    // Normalize bare grammar label prefix like "Negative: ..." -> "**Negative:** ..."
    const bareMatch = cleanP.match(
      /^(Affirmative|Negative|Interrogative|Interrog\.?\s*Negative)\s*:\s*(.*)$/i
    );
    if (bareMatch && !cleanP.startsWith("**")) {
      return `**${bareMatch[1].replace(/\s+/g, " ")}:** ${bareMatch[2]}`.trim();
    }
    return cleanP;
  });
}

function getIndentWidth(line: string): number {
  let width = 0;
  for (const ch of line) {
    if (ch === " ") width += 1;
    else if (ch === "\t") width += 2;
    else break;
  }
  return width;
}

function isBlockStarter(lines: string[], idx: number): boolean {
  const line = lines[idx];
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^(```|~~~)/.test(trimmed)) return true;
  if (/^(#{1,6})\s+/.test(trimmed)) return true;
  if (trimmed.startsWith(">")) return true;
  if (/^(\s*)[-*+•]\s+/.test(line)) return true;
  if (/^(\s*)\d+[.)]\s+/.test(line)) return true;
  if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) return true;
  if (/^(?:<!--\s*pagebreak\s*-->|\\newpage|\\pagebreak)$/i.test(trimmed)) return true;
  if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) return true;
  if (/^!\[[^\]]*\]\([^)]+\)$/.test(trimmed)) return true;
  if (line.includes("|") && idx + 1 < lines.length && isTableSeparatorRow(lines[idx + 1])) {
    return true;
  }
  return false;
}

function parseListBlock(lines: string[], startIdx: number): { node: ListNode; nextIdx: number } {
  const firstLine = lines[startIdx];
  const firstOrdered = /^(\s*)\d+[.)]\s+/.test(firstLine);
  const baseIndent = getIndentWidth(firstLine);
  const items: ListItemNode[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      // Peek ahead: if next non-empty line is another item of same list level, skip blank
      let peek = i + 1;
      while (peek < lines.length && !lines[peek].trim()) peek++;
      if (peek < lines.length) {
        const nextLine = lines[peek];
        const nextIndent = getIndentWidth(nextLine);
        const nextMatchBullet = /^(\s*)[-*+•]\s+/.test(nextLine);
        const nextMatchOrd = /^(\s*)\d+[.)]\s+/.test(nextLine);
        if ((nextMatchOrd && firstOrdered && nextIndent === baseIndent) || (nextMatchBullet && !firstOrdered && nextIndent === baseIndent)) {
          i = peek;
          continue;
        }
      }
      break;
    }

    const indent = getIndentWidth(line);
    const bulletMatch = line.match(/^(\s*)[-*+•]\s+(.+)$/);
    const orderedMatch = line.match(/^(\s*)(\d+)[.)]\s+(.+)$/);

    if (orderedMatch || bulletMatch) {
      const isItemOrdered = Boolean(orderedMatch);
      if (indent > baseIndent) {
        // Nested list belongs to the previous list item
        if (items.length > 0) {
          const nested = parseListBlock(lines, i);
          items[items.length - 1].children.push(nested.node);
          i = nested.nextIdx;
          continue;
        }
      } else if (indent < baseIndent || isItemOrdered !== firstOrdered) {
        break;
      }

      const rawText = orderedMatch ? orderedMatch[3] : bulletMatch![2];
      const repairedParts = splitCollapsedLabelLines(repairMalformedMarkdownLine(rawText));
      const marker = orderedMatch ? `${orderedMatch[2]}.` : "•";
      const item: ListItemNode = {
        ordered: isItemOrdered,
        marker,
        level: Math.min(3, Math.floor(indent / 2)),
        inline: parseInline(repairedParts[0] || repairMalformedMarkdownLine(rawText)),
        subLines: repairedParts.slice(1).map((p) => parseInline(p)),
        children: [],
      };
      items.push(item);
      i++;

      // Gather continuation lines attached to this list item
      while (i < lines.length) {
        const contLine = lines[i];
        const contTrim = contLine.trim();
        if (!contTrim) break;
        if (isBlockStarter(lines, i)) {
          // If it's a nested list item, let outer loop handle attaching to this item
          const cIndent = getIndentWidth(contLine);
          if (cIndent > baseIndent && (/^(\s*)[-*+•]\s+/.test(contLine) || /^(\s*)\d+[.)]\s+/.test(contLine))) {
            break;
          }
          break;
        }
        const contRepaired = repairMalformedMarkdownLine(contTrim);
        if (isLabeledContinuationLine(contRepaired) || item.subLines.length > 0) {
          // Keep each labeled sub-line strictly on its own separate line!
          const parts = splitCollapsedLabelLines(contRepaired);
          for (const part of parts) {
            item.subLines.push(parseInline(part));
          }
        } else {
          // Ordinary wrapped sentence continuation
          item.inline.push({ type: "text", value: " " });
          item.inline.push(...parseInline(contRepaired));
        }
        i++;
      }
      continue;
    }

    break;
  }

  return {
    node: { type: "list", ordered: firstOrdered, items },
    nextIdx: i,
  };
}

/**
 * Parse raw AI markdown content into a full structured DocumentAst.
 */
export function parseDocumentAst(rawMarkdown: string, explicitTitle?: string): DocumentAst {
  const cleaned = stripInternalTags(rawMarkdown);
  const lines = cleaned.split("\n");
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Explicit page break
    if (/^(?:<!--\s*pagebreak\s*-->|\\newpage|\\pagebreak)$/i.test(trimmed)) {
      blocks.push({ type: "pageBreak" });
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = trimmed.match(/^(```|~~~)\s*([a-zA-Z0-9_+-]*)/);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const lang = fenceMatch[2] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", language: lang, lines: codeLines });
      continue;
    }

    // Display math block $$...$$ (single-line or multi-line)
    if (trimmed.startsWith("$$")) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        const latex = trimmed.slice(2, -2).trim();
        blocks.push({
          type: "mathBlock",
          latex,
          ast: parseLatexToAst(latex),
          unicode: latexToUnicode(latex),
        });
        i++;
        continue;
      }
      const mathLines: string[] = [];
      const firstPart = trimmed.slice(2).trim();
      if (firstPart) mathLines.push(firstPart);
      i++;
      while (i < lines.length) {
        const ml = lines[i].trim();
        if (ml.endsWith("$$")) {
          const lastPart = ml.slice(0, -2).trim();
          if (lastPart) mathLines.push(lastPart);
          i++;
          break;
        }
        mathLines.push(ml);
        i++;
      }
      const latex = mathLines.join(" ").trim();
      if (latex) {
        blocks.push({
          type: "mathBlock",
          latex,
          ast: parseLatexToAst(latex),
          unicode: latexToUnicode(latex),
        });
      }
      continue;
    }

    // Display math block \[...\]
    if (trimmed.startsWith("\\[")) {
      if (trimmed.endsWith("\\]") && trimmed.length > 4) {
        const latex = trimmed.slice(2, -2).trim();
        blocks.push({
          type: "mathBlock",
          latex,
          ast: parseLatexToAst(latex),
          unicode: latexToUnicode(latex),
        });
        i++;
        continue;
      }
      const mathLines: string[] = [];
      const firstPart = trimmed.slice(2).trim();
      if (firstPart) mathLines.push(firstPart);
      i++;
      while (i < lines.length) {
        const ml = lines[i].trim();
        if (ml.endsWith("\\]")) {
          const lastPart = ml.slice(0, -2).trim();
          if (lastPart) mathLines.push(lastPart);
          i++;
          break;
        }
        mathLines.push(ml);
        i++;
      }
      const latex = mathLines.join(" ").trim();
      if (latex) {
        blocks.push({
          type: "mathBlock",
          latex,
          ast: parseLatexToAst(latex),
          unicode: latexToUnicode(latex),
        });
      }
      continue;
    }

    // Image ![alt](src)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      blocks.push({ type: "image", alt: imgMatch[1] || "Image", src: imgMatch[2].trim() });
      i++;
      continue;
    }

    // Markdown table
    if (line.includes("|") && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1])) {
      const alignments = parseTableAlignments(lines[i + 1]);
      const headers = splitTableRow(line).map((c) => parseInline(repairMalformedMarkdownLine(c)));
      const rows: InlineNode[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]).map((c) => parseInline(repairMalformedMarkdownLine(c))));
        i++;
      }
      blocks.push({ type: "table", headers, rows, alignments });
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Headings (# .. ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length) as 1 | 2 | 3 | 4;
      const headingText = repairMalformedMarkdownLine(
        headingMatch[2].replace(/\s+#+$/, "").trim()
      );
      blocks.push({ type: "heading", level, inline: parseInline(headingText) });
      i++;
      continue;
    }

    // Explicit "Title: ..." or "Subtitle: ..." directive at top of response
    if (blocks.length <= 1 && /^title\s*:\s*(.+)$/i.test(trimmed)) {
      const m = trimmed.match(/^title\s*:\s*(.+)$/i)!;
      blocks.push({ type: "title", inline: parseInline(repairMalformedMarkdownLine(m[1].trim())) });
      i++;
      continue;
    }
    if (blocks.length <= 2 && /^subtitle\s*:\s*(.+)$/i.test(trimmed)) {
      const m = trimmed.match(/^subtitle\s*:\s*(.+)$/i)!;
      blocks.push({ type: "subtitle", inline: parseInline(repairMalformedMarkdownLine(m[1].trim())) });
      i++;
      continue;
    }

    // Blockquote (recursive block parsing)
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      const nestedDoc = parseDocumentAst(quoteLines.join("\n"));
      blocks.push({ type: "blockquote", blocks: nestedDoc.blocks });
      continue;
    }

    // Ordered or unordered list (supports nested sub-lists and labeled continuation lines!)
    if (/^(\s*)[-*+•]\s+/.test(line) || /^(\s*)\d+[.)]\s+/.test(line)) {
      const parsed = parseListBlock(lines, i);
      blocks.push(parsed.node);
      i = parsed.nextIdx;
      continue;
    }

    // Regular paragraph — keep distinct labeled lines separate instead of mushing together
    const paraLines: string[] = [];
    while (i < lines.length && !isBlockStarter(lines, i)) {
      const curTrim = lines[i].trim();
      const repaired = repairMalformedMarkdownLine(curTrim);
      if (paraLines.length > 0 && isLabeledContinuationLine(repaired)) {
        break;
      }
      if (repaired) paraLines.push(repaired);
      i++;
    }

    if (paraLines.length > 0) {
      const combined = paraLines.join(" ");
      // Treat standalone short bold section header line (e.g., "**1. Present Simple Tense**") as heading level 3!
      const standaloneBoldHeading = combined.match(/^\*\*([^*\n]{2,90})\*\*$/);
      if (standaloneBoldHeading && !standaloneBoldHeading[1].endsWith(".")) {
        blocks.push({
          type: "heading",
          level: 3,
          inline: parseInline(standaloneBoldHeading[1].trim()),
        });
      } else {
        blocks.push({
          type: "paragraph",
          inline: parseInline(combined),
          keepWithNext: /:\s*$/.test(combined),
        });
      }
    }
  }

  // Filter out consecutive redundant HRs
  const dedupedBlocks = blocks.filter((b, idx) => {
    if (b.type === "hr" && (idx === 0 || blocks[idx - 1].type === "hr")) return false;
    return true;
  });

  const derived = deriveDocumentTitle(rawMarkdown, explicitTitle);

  return {
    brandName: "Adi AI",
    brandSubtitle: "Powered by UI",
    title: derived,
    blocks: dedupedBlocks,
  };
}

/**
 * Derive a clean human-readable document title when the caller passes a generic placeholder.
 */
export function deriveDocumentTitle(rawMarkdown: string, explicitTitle?: string): string | undefined {
  const cleanedExplicit = String(explicitTitle || "").trim();
  const isGeneric =
    !cleanedExplicit ||
    /^adi\s*ai\s*(answer|document|notes|hd\s*notes|study\s*notes)?$/i.test(cleanedExplicit);

  if (!isGeneric) {
    return cleanedExplicit;
  }

  const lines = stripInternalTags(rawMarkdown).split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const hMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (hMatch) {
      const titleText = normalizeMathInText(
        hMatch[1].replace(/\*\*/g, "").replace(/\s+#+$/, "").trim()
      );
      if (titleText.length >= 2 && titleText.length <= 80) return titleText;
    }
    const tMatch = trimmed.match(/^title\s*:\s*(.+)$/i);
    if (tMatch) {
      const titleText = normalizeMathInText(tMatch[1].replace(/\*\*/g, "").trim());
      if (titleText.length >= 2 && titleText.length <= 80) return titleText;
    }
  }

  return undefined;
}

/**
 * Clean and normalize a Markdown export (.md) so:
 * - Bold formatting renders properly everywhere (no spaces inside ** **, no **___**, no unmatched **)
 * - All LaTeX expressions ($V_3$, $V _ 3$, $x^2$, $\alpha + \beta$, ^, $) convert to crisp Unicode math
 * - Stuck/collapsed labeled lines stay cleanly separated
 * - Internal <adi-...> tags and "Adi AI - HD Notes" headers are removed
 * - Clean branded header (# Adi AI / *Powered by UI* / ---) sits at the top
 */
export function exportCleanMarkdown(rawMarkdown: string, title?: string): string {
  const stripped = stripInternalTags(rawMarkdown);
  const lines = stripped.split("\n");
  const outLines: string[] = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      outLines.push(line);
      continue;
    }

    if (inFence) {
      outLines.push(line);
      continue;
    }

    // Drop orphan placeholder lines like "***", "**___**", "___" that aren't clean rules
    if (/^\s*\*{2,}\s*_{2,}\s*\*{2,}\s*$/.test(line)) {
      continue;
    }

    // Display math lines $$...$$ -> clean Unicode equation line
    if (/^\$\$([\s\S]+)\$\$$/.test(trimmed)) {
      const expr = trimmed.slice(2, -2).trim();
      outLines.push(latexToUnicode(expr));
      continue;
    }

    let fixed = repairMalformedMarkdownLine(line);
    fixed = normalizeMathInText(fixed);

    // Ensure clean bold formatting around markdown labels and split collapsed grammar lines
    fixed = fixed.replace(/  {2,}/g, (spaces, offset) => (offset === 0 ? spaces : " "));
    const leadingIndent = fixed.match(/^(\s*)/)?.[1] || "";
    const splitParts = splitCollapsedLabelLines(fixed.trim());
    if (splitParts.length > 1 && isLabeledContinuationLine(fixed)) {
      for (const part of splitParts) {
        outLines.push(`${leadingIndent}${part}`);
      }
    } else {
      outLines.push(fixed);
    }
  }

  const body = outLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const safeTitle = deriveDocumentTitle(rawMarkdown, title);

  const headerParts = ["# Adi AI", "*Powered by UI*", "---"];
  if (safeTitle && !body.startsWith(`# ${safeTitle}`)) {
    headerParts.push(`## ${safeTitle}`);
  }

  return `${headerParts.join("\n\n")}\n\n${body}\n`;
}

export function sanitizeFileBaseName(rawTitle?: string): string {
  const cleaned = String(rawTitle || "Adi-AI-Document")
    .replace(/<[^>]*>/g, "")
    .replace(/[^a-zA-Z0-9_\u0900-\u097F\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 48);
  return cleaned || "Adi-AI-Document";
}
