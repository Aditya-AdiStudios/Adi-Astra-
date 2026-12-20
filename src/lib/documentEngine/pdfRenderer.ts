/**
 * True flow-based, zero-clipping PDF rendering engine powered by jsPDF.
 * Consumes the shared DocumentAst and measures every heading, wrapped line, list item,
 * sub-line, table row, code line, math block, and image BEFORE drawing — eliminating
 * text clipping, page overflow, orphaned headings, and overlapping footers.
 */

import type { jsPDF as JsPdfType } from "jspdf";
import type {
  BlockNode,
  DocumentAst,
  InlineNode,
  ListNode,
  TextAlignment,
} from "./astParser";
import { parseDocumentAst, sanitizeFileBaseName } from "./astParser";
import { mathAstToUnicode, type MathNode } from "./mathParser";
import type { DocumentPageSize } from "./docxRenderer";

export interface PdfRenderOptions {
  title?: string;
  pageSize?: DocumentPageSize;
  orientation?: "portrait" | "landscape";
  onProgress?: (percent: number, stage: string) => void;
}

export interface GeneratedPdfResult {
  blob: Blob;
  size: number;
  pageCount: number;
  filename: string;
  title: string;
}

interface PdfRgb {
  r: number;
  g: number;
  b: number;
}

const RGB = {
  heading1: { r: 11, g: 30, b: 91 }, // #0B1E5B
  heading2: { r: 29, g: 78, b: 216 }, // #1D4ED8
  heading3: { r: 30, g: 58, b: 138 }, // #1E3A8A
  heading4: { r: 51, g: 65, b: 85 }, // #334155
  body: { r: 30, g: 41, b: 59 }, // #1E293B
  muted: { r: 100, g: 116, b: 139 }, // #64748B
  accent: { r: 37, g: 99, b: 235 }, // #2563EB
  border: { r: 203, g: 213, b: 225 }, // #CBD5E1
  borderLight: { r: 226, g: 232, b: 240 }, // #E2E8F0
  tableHeaderBg: { r: 239, g: 246, b: 255 }, // #EFF6FF
  tableZebraBg: { r: 248, g: 250, b: 252 }, // #F8FAFC
  codeBg: { r: 248, g: 250, b: 252 }, // #F8FAFC
  inlineCodeBg: { r: 241, g: 245, b: 249 }, // #F1F5F9
  highlightBg: { r: 254, g: 249, b: 195 }, // #FEF9C3 (subtle light yellow)
  quoteBg: { r: 248, g: 250, b: 252 }, // #F8FAFC
  mathBg: { r: 248, g: 250, b: 252 }, // #F8FAFC
  pinkTint: { r: 236, g: 72, b: 153 }, // #EC4899
  black: { r: 0, g: 0, b: 0 },
  white: { r: 255, g: 255, b: 255 },
};

const BRAND_GLYPH_HEX: Array<{ char: string; rgb: PdfRgb }> = [
  { char: "A", rgb: { r: 11, g: 30, b: 91 } },
  { char: "d", rgb: { r: 29, g: 78, b: 216 } },
  { char: "i", rgb: { r: 59, g: 130, b: 246 } },
  { char: " ", rgb: { r: 59, g: 130, b: 246 } },
  { char: "A", rgb: { r: 236, g: 72, b: 153 } },
  { char: "I", rgb: { r: 234, g: 179, b: 8 } },
];

const PT_TO_MM = 0.352778;

function hasNonWinAnsi(text: string): boolean {
  // Printable ASCII (0x20-0x7E) + standard Latin-1 symbols commonly safe in WinAnsi
  return /[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/.test(text);
}

function rgbToCss(rgb: PdfRgb): string {
  return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
}

function canUseCanvas(): boolean {
  return typeof document !== "undefined" && typeof document.createElement === "function";
}

/**
 * Render the "Adi AI" brand wordmark with a smooth continuous horizontal linear gradient
 * directly on the text glyphs (dark blue → blue → pink → light yellow) on a transparent canvas.
 */
function renderGradientBrandCanvas(fontPt: number): {
  dataUrl: string;
  widthMm: number;
  heightMm: number;
} | null {
  if (!canUseCanvas()) return null;
  try {
    const scale = 4;
    const pxFont = Math.round(fontPt * (96 / 72) * scale);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const fontSpec = `700 ${pxFont}px "Segoe UI", "Plus Jakarta Sans", system-ui, -apple-system, Helvetica, Arial, sans-serif`;
    ctx.font = fontSpec;
    const label = "Adi AI";
    const metrics = ctx.measureText(label);
    const padX = Math.ceil(pxFont * 0.16);
    const padY = Math.ceil(pxFont * 0.22);
    const w = Math.ceil(metrics.width + padX * 2);
    const h = Math.ceil(pxFont * 1.15 + padY * 2);

    canvas.width = w;
    canvas.height = h;
    ctx.font = fontSpec;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";

    // Smooth horizontal gradient directly on the actual "Adi AI" glyphs
    const grad = ctx.createLinearGradient(padX, 0, padX + metrics.width, 0);
    grad.addColorStop(0.0, "#0B1E5B"); // dark blue
    grad.addColorStop(0.32, "#2563EB"); // blue
    grad.addColorStop(0.68, "#EC4899"); // pink
    grad.addColorStop(1.0, "#F5D04A"); // light yellow

    ctx.fillStyle = grad;
    ctx.fillText(label, padX, h / 2);

    const pxToMm = 25.4 / (96 * scale);
    return {
      dataUrl: canvas.toDataURL("image/png"),
      widthMm: w * pxToMm,
      heightMm: h * pxToMm,
    };
  } catch {
    return null;
  }
}

/**
 * Render a Unicode text fragment (Greek letters, math symbols, Devanagari/Hindi, Emoji)
 * onto a transparent high-DPI canvas strip matched to the exact font size, weight, and color.
 */
const unicodeStripCache = new Map<
  string,
  { dataUrl: string; widthMm: number; heightMm: number; baselineOffsetMm: number }
>();

function renderUnicodeCanvasStrip(
  text: string,
  fontPt: number,
  bold: boolean,
  italic: boolean,
  color: PdfRgb,
  mono: boolean
): { dataUrl: string; widthMm: number; heightMm: number; baselineOffsetMm: number } | null {
  if (!canUseCanvas() || !text) return null;
  const cacheKey = `${text}|${fontPt.toFixed(1)}|${bold ? 1 : 0}|${italic ? 1 : 0}|${color.r},${color.g},${color.b}|${mono ? 1 : 0}`;
  const cached = unicodeStripCache.get(cacheKey);
  if (cached) return cached;

  try {
    const scale = 3.5;
    const pxFont = Math.max(8, fontPt * (96 / 72) * scale);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const family = mono
      ? '"Consolas", "Courier New", monospace'
      : '"Segoe UI", "Noto Sans", "Noto Sans Devanagari", "DejaVu Sans", Helvetica, Arial, sans-serif';
    const fontSpec = `${italic ? "italic " : ""}${bold ? "700 " : "400 "}${pxFont}px ${family}`;
    ctx.font = fontSpec;
    const metrics = ctx.measureText(text);
    const padX = Math.max(1, Math.ceil(pxFont * 0.04));
    const ascent = metrics.actualBoundingBoxAscent || pxFont * 0.82;
    const descent = metrics.actualBoundingBoxDescent || pxFont * 0.24;
    const padTop = Math.ceil(pxFont * 0.14);
    const padBottom = Math.ceil(pxFont * 0.16);

    const w = Math.max(2, Math.ceil(metrics.width + padX * 2));
    const h = Math.max(4, Math.ceil(ascent + descent + padTop + padBottom));

    canvas.width = w;
    canvas.height = h;
    ctx.font = fontSpec;
    ctx.fillStyle = rgbToCss(color);
    ctx.textBaseline = "alphabetic";
    ctx.fillText(text, padX, padTop + ascent);

    const pxToMm = 25.4 / (96 * scale);
    const result = {
      dataUrl: canvas.toDataURL("image/png"),
      widthMm: w * pxToMm,
      heightMm: h * pxToMm,
      baselineOffsetMm: (padTop + ascent) * pxToMm,
    };

    if (unicodeStripCache.size < 400) {
      unicodeStripCache.set(cacheKey, result);
    }
    return result;
  } catch {
    return null;
  }
}

interface TextStyle {
  fontPt: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  highlight: boolean;
  code: boolean;
  color: PdfRgb;
  url?: string;
}

/**
 * Atomic inline piece ready for exact width-measuring and line-wrapping.
 */
interface LayoutAtom {
  kind: "text" | "space" | "break" | "math";
  text: string;
  style: TextStyle;
  widthMm: number;
  mathNodes?: MathNode[];
  shiftYMm?: number; // vertical shift for subscript/superscript
  scriptScale?: number;
}

function setDocFont(doc: JsPdfType, style: TextStyle, overridePt?: number) {
  const family = style.code ? "courier" : "helvetica";
  let weight = "normal";
  if (style.bold && style.italic) weight = "bolditalic";
  else if (style.bold) weight = "bold";
  else if (style.italic) weight = "italic";
  doc.setFont(family, weight);
  doc.setFontSize(overridePt ?? style.fontPt);
}

/**
 * Safely measure width of a string (including Unicode/non-WinAnsi via canvas when available).
 */
function measureTextMm(doc: JsPdfType, text: string, style: TextStyle, overridePt?: number): number {
  if (!text) return 0;
  const pt = overridePt ?? style.fontPt;
  if (hasNonWinAnsi(text)) {
    const strip = renderUnicodeCanvasStrip(text, pt, style.bold, style.italic, style.color, style.code);
    if (strip) return strip.widthMm;
  }
  setDocFont(doc, style, pt);
  return doc.getTextWidth(text);
}

/**
 * Draw a string at baseline (x, y) — uses crisp vector jsPDF text for WinAnsi,
 * and high-DPI transparent canvas glyph strip for non-WinAnsi Unicode/Devanagari/Greek/math.
 */
function drawTextAtBaseline(
  doc: JsPdfType,
  text: string,
  x: number,
  baselineY: number,
  style: TextStyle,
  overridePt?: number
) {
  if (!text) return;
  const pt = overridePt ?? style.fontPt;
  if (hasNonWinAnsi(text)) {
    const strip = renderUnicodeCanvasStrip(text, pt, style.bold, style.italic, style.color, style.code);
    if (strip) {
      doc.addImage(
        strip.dataUrl,
        "PNG",
        x,
        baselineY - strip.baselineOffsetMm,
        strip.widthMm,
        strip.heightMm
      );
      return;
    }
  }
  setDocFont(doc, style, pt);
  doc.setTextColor(style.color.r, style.color.g, style.color.b);
  doc.text(text, x, baselineY);
}

function measureMathNodesWidth(doc: JsPdfType, nodes: MathNode[], style: TextStyle): number {
  let w = 0;
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        w += measureTextMm(doc, node.value, style);
        break;
      case "symbol":
        w += measureTextMm(doc, node.value, style);
        break;
      case "group":
        w += measureMathNodesWidth(doc, node.children, style);
        break;
      case "sub": {
        const subStyle = { ...style, fontPt: style.fontPt * 0.68 };
        w +=
          measureMathNodesWidth(doc, node.base, style) +
          measureMathNodesWidth(doc, node.sub, subStyle) +
          0.15;
        break;
      }
      case "sup": {
        const supStyle = { ...style, fontPt: style.fontPt * 0.68 };
        w +=
          measureMathNodesWidth(doc, node.base, style) +
          measureMathNodesWidth(doc, node.sup, supStyle) +
          0.15;
        break;
      }
      case "subsup": {
        const sStyle = { ...style, fontPt: style.fontPt * 0.66 };
        w +=
          measureMathNodesWidth(doc, node.base, style) +
          Math.max(
            measureMathNodesWidth(doc, node.sub, sStyle),
            measureMathNodesWidth(doc, node.sup, sStyle)
          ) +
          0.25;
        break;
      }
      case "frac": {
        const fStyle = { ...style, fontPt: style.fontPt * 0.78 };
        const nw = measureMathNodesWidth(doc, node.num, fStyle);
        const dw = measureMathNodesWidth(doc, node.den, fStyle);
        w += Math.max(nw, dw) + 2.0;
        break;
      }
      case "sqrt": {
        const bw = measureMathNodesWidth(doc, node.body, style);
        const idxW = node.index
          ? measureMathNodesWidth(doc, node.index, { ...style, fontPt: style.fontPt * 0.55 })
          : 0;
        w += idxW + 2.4 + bw + 0.6;
        break;
      }
    }
  }
  return w;
}

function drawMathNodesAtBaseline(
  doc: JsPdfType,
  nodes: MathNode[],
  startX: number,
  baselineY: number,
  style: TextStyle
): number {
  let x = startX;
  for (const node of nodes) {
    switch (node.type) {
      case "text": {
        const italicVar = /^[A-Za-z]{1,2}$/.test(node.value.trim()) ? true : style.italic;
        const tStyle = { ...style, italic: italicVar };
        drawTextAtBaseline(doc, node.value, x, baselineY, tStyle);
        x += measureTextMm(doc, node.value, tStyle);
        break;
      }
      case "symbol": {
        drawTextAtBaseline(doc, node.value, x, baselineY, style);
        x += measureTextMm(doc, node.value, style);
        break;
      }
      case "group": {
        x = drawMathNodesAtBaseline(doc, node.children, x, baselineY, style);
        break;
      }
      case "sub": {
        x = drawMathNodesAtBaseline(doc, node.base, x, baselineY, style);
        const subStyle = { ...style, fontPt: style.fontPt * 0.68 };
        const subShift = style.fontPt * PT_TO_MM * 0.28;
        x = drawMathNodesAtBaseline(doc, node.sub, x + 0.05, baselineY + subShift, subStyle);
        x += 0.1;
        break;
      }
      case "sup": {
        x = drawMathNodesAtBaseline(doc, node.base, x, baselineY, style);
        const supStyle = { ...style, fontPt: style.fontPt * 0.68 };
        const supShift = style.fontPt * PT_TO_MM * 0.42;
        x = drawMathNodesAtBaseline(doc, node.sup, x + 0.05, baselineY - supShift, supStyle);
        x += 0.1;
        break;
      }
      case "subsup": {
        x = drawMathNodesAtBaseline(doc, node.base, x, baselineY, style);
        const sStyle = { ...style, fontPt: style.fontPt * 0.66 };
        const subShift = style.fontPt * PT_TO_MM * 0.28;
        const supShift = style.fontPt * PT_TO_MM * 0.42;
        const subEnd = drawMathNodesAtBaseline(doc, node.sub, x + 0.05, baselineY + subShift, sStyle);
        const supEnd = drawMathNodesAtBaseline(doc, node.sup, x + 0.05, baselineY - supShift, sStyle);
        x = Math.max(subEnd, supEnd) + 0.15;
        break;
      }
      case "frac": {
        const fStyle = { ...style, fontPt: style.fontPt * 0.78 };
        const nw = measureMathNodesWidth(doc, node.num, fStyle);
        const dw = measureMathNodesWidth(doc, node.den, fStyle);
        const barW = Math.max(nw, dw) + 1.2;
        const barY = baselineY - style.fontPt * PT_TO_MM * 0.34;
        // Draw vinculum bar
        doc.setDrawColor(style.color.r, style.color.g, style.color.b);
        doc.setLineWidth(0.22);
        doc.line(x + 0.4, barY, x + 0.4 + barW, barY);
        // Draw numerator above bar
        const numX = x + 0.4 + (barW - nw) / 2;
        drawMathNodesAtBaseline(doc, node.num, numX, barY - 0.9, fStyle);
        // Draw denominator below bar
        const denX = x + 0.4 + (barW - dw) / 2;
        drawMathNodesAtBaseline(doc, node.den, denX, barY + fStyle.fontPt * PT_TO_MM + 0.3, fStyle);
        x += barW + 0.8;
        break;
      }
      case "sqrt": {
        const bw = measureMathNodesWidth(doc, node.body, style);
        const hMm = style.fontPt * PT_TO_MM * 1.15;
        if (node.index) {
          const iStyle = { ...style, fontPt: style.fontPt * 0.55 };
          drawMathNodesAtBaseline(doc, node.index, x, baselineY - hMm * 0.52, iStyle);
          x += measureMathNodesWidth(doc, node.index, iStyle) + 0.15;
        }
        const radTopY = baselineY - hMm * 0.85;
        const radBotY = baselineY + 0.2;
        doc.setDrawColor(style.color.r, style.color.g, style.color.b);
        doc.setLineWidth(0.22);
        doc.line(x + 0.1, baselineY - hMm * 0.35, x + 0.7, radBotY);
        doc.line(x + 0.7, radBotY, x + 1.65, radTopY);
        doc.line(x + 1.65, radTopY, x + 2.0 + bw + 0.3, radTopY);
        drawMathNodesAtBaseline(doc, node.body, x + 2.0, baselineY, style);
        x += 2.4 + bw + 0.6;
        break;
      }
    }
  }
  return x;
}

function flattenInlineToAtoms(
  doc: JsPdfType,
  inlines: InlineNode[],
  style: TextStyle,
  out: LayoutAtom[] = []
): LayoutAtom[] {
  for (const node of inlines) {
    switch (node.type) {
      case "lineBreak":
        out.push({ kind: "break", text: "", style, widthMm: 0 });
        break;
      case "text": {
        const parts = node.value.split(/(\s+)/);
        for (const p of parts) {
          if (!p) continue;
          if (/^\s+$/.test(p)) {
            const spaceW = measureTextMm(doc, " ", style);
            out.push({ kind: "space", text: " ", style, widthMm: spaceW });
          } else {
            out.push({
              kind: "text",
              text: p,
              style,
              widthMm: measureTextMm(doc, p, style),
            });
          }
        }
        break;
      }
      case "code": {
        const cStyle: TextStyle = {
          ...style,
          code: true,
          fontPt: Math.max(7.5, style.fontPt - 0.9),
          color: { r: 15, g: 23, b: 42 },
        };
        const parts = node.value.split(/(\s+)/);
        for (const p of parts) {
          if (!p) continue;
          if (/^\s+$/.test(p)) {
            out.push({ kind: "space", text: " ", style: cStyle, widthMm: measureTextMm(doc, " ", cStyle) });
          } else {
            out.push({
              kind: "text",
              text: p,
              style: cStyle,
              widthMm: measureTextMm(doc, p, cStyle),
            });
          }
        }
        break;
      }
      case "bold":
        flattenInlineToAtoms(doc, node.children, { ...style, bold: true }, out);
        break;
      case "italic":
        flattenInlineToAtoms(doc, node.children, { ...style, italic: true }, out);
        break;
      case "boldItalic":
        flattenInlineToAtoms(doc, node.children, { ...style, bold: true, italic: true }, out);
        break;
      case "underline":
        flattenInlineToAtoms(doc, node.children, { ...style, underline: true }, out);
        break;
      case "strike":
        flattenInlineToAtoms(doc, node.children, { ...style, strike: true }, out);
        break;
      case "highlight":
        flattenInlineToAtoms(doc, node.children, { ...style, highlight: true }, out);
        break;
      case "link":
        flattenInlineToAtoms(
          doc,
          node.label,
          { ...style, color: RGB.accent, underline: true, url: node.url },
          out
        );
        break;
      case "math": {
        const mWidth = measureMathNodesWidth(doc, node.ast, style);
        out.push({
          kind: "math",
          text: node.unicode,
          style,
          widthMm: mWidth,
          mathNodes: node.ast,
        });
        break;
      }
    }
  }
  return out;
}

function splitLongWordToFit(
  doc: JsPdfType,
  atom: LayoutAtom,
  maxWidthMm: number
): LayoutAtom[] {
  if (atom.widthMm <= maxWidthMm || atom.text.length <= 2) return [atom];
  const chunks: LayoutAtom[] = [];
  let current = "";
  for (const ch of atom.text) {
    const candidate = current + ch;
    const w = measureTextMm(doc, candidate, atom.style);
    if (w > maxWidthMm && current.length > 0) {
      chunks.push({
        ...atom,
        text: current,
        widthMm: measureTextMm(doc, current, atom.style),
      });
      current = ch;
    } else {
      current = candidate;
    }
  }
  if (current) {
    chunks.push({
      ...atom,
      text: current,
      widthMm: measureTextMm(doc, current, atom.style),
    });
  }
  return chunks;
}

function wrapAtomsIntoLines(
  doc: JsPdfType,
  atoms: LayoutAtom[],
  maxWidthMm: number
): LayoutAtom[][] {
  const lines: LayoutAtom[][] = [];
  let currentLine: LayoutAtom[] = [];
  let currentWidth = 0;

  const pushLine = () => {
    // Trim trailing spaces
    while (currentLine.length > 0 && currentLine[currentLine.length - 1].kind === "space") {
      currentLine.pop();
    }
    lines.push(currentLine);
    currentLine = [];
    currentWidth = 0;
  };

  for (const atom of atoms) {
    if (atom.kind === "break") {
      pushLine();
      continue;
    }
    if (atom.kind === "space" && currentLine.length === 0) {
      continue;
    }
    if (atom.widthMm > maxWidthMm && atom.kind === "text") {
      const splitChunks = splitLongWordToFit(doc, atom, maxWidthMm);
      for (const ch of splitChunks) {
        if (currentWidth + ch.widthMm > maxWidthMm && currentLine.length > 0) {
          pushLine();
        }
        currentLine.push(ch);
        currentWidth += ch.widthMm;
      }
      continue;
    }
    if (currentWidth + atom.widthMm > maxWidthMm && currentLine.length > 0) {
      pushLine();
      if (atom.kind === "space") continue;
    }
    currentLine.push(atom);
    currentWidth += atom.widthMm;
  }

  if (currentLine.length > 0 || lines.length === 0) {
    pushLine();
  }
  return lines;
}

function computeLineWidth(line: LayoutAtom[]): number {
  return line.reduce((sum, a) => sum + a.widthMm, 0);
}

function drawAtomLine(
  doc: JsPdfType,
  line: LayoutAtom[],
  startX: number,
  baselineY: number,
  maxWidthMm: number,
  align: TextAlignment = "left"
) {
  const totalW = computeLineWidth(line);
  let x = startX;
  if (align === "center") x = startX + Math.max(0, (maxWidthMm - totalW) / 2);
  else if (align === "right") x = startX + Math.max(0, maxWidthMm - totalW);

  for (const atom of line) {
    const ascentMm = atom.style.fontPt * PT_TO_MM * 0.85;
    const lineH = atom.style.fontPt * PT_TO_MM * 1.18;

    if (atom.style.highlight && atom.kind !== "space") {
      doc.setFillColor(RGB.highlightBg.r, RGB.highlightBg.g, RGB.highlightBg.b);
      doc.rect(x - 0.3, baselineY - ascentMm - 0.3, atom.widthMm + 0.6, lineH, "F");
    }
    if (atom.style.code && atom.kind !== "space") {
      doc.setFillColor(RGB.inlineCodeBg.r, RGB.inlineCodeBg.g, RGB.inlineCodeBg.b);
      doc.roundedRect(x - 0.5, baselineY - ascentMm - 0.2, atom.widthMm + 1.0, lineH, 0.6, 0.6, "F");
    }

    if (atom.kind === "math" && atom.mathNodes) {
      drawMathNodesAtBaseline(doc, atom.mathNodes, x, baselineY, atom.style);
    } else if (atom.kind === "text") {
      drawTextAtBaseline(doc, atom.text, x, baselineY, atom.style);
    }

    if (atom.style.underline && atom.widthMm > 0) {
      doc.setDrawColor(atom.style.color.r, atom.style.color.g, atom.style.color.b);
      doc.setLineWidth(0.18);
      doc.line(x, baselineY + 0.65, x + atom.widthMm, baselineY + 0.65);
    }
    if (atom.style.strike && atom.widthMm > 0) {
      doc.setDrawColor(atom.style.color.r, atom.style.color.g, atom.style.color.b);
      doc.setLineWidth(0.18);
      const midY = baselineY - atom.style.fontPt * PT_TO_MM * 0.32;
      doc.line(x, midY, x + atom.widthMm, midY);
    }
    if (atom.style.url && atom.widthMm > 0) {
      try {
        doc.link(x, baselineY - ascentMm, atom.widthMm, lineH, { url: atom.style.url });
      } catch {}
    }

    x += atom.widthMm;
  }
}

async function loadPdfImage(
  src: string
): Promise<{ dataUrl: string; format: "PNG" | "JPEG"; wMm: number; hMm: number } | null> {
  if (!canUseCanvas()) return null;
  try {
    let url = src;
    let revokeUrl = false;
    if (!src.startsWith("data:")) {
      const resp = await fetch(src);
      if (!resp.ok) return null;
      const blob = await resp.blob();
      url = URL.createObjectURL(blob);
      revokeUrl = true;
    }

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = "anonymous";
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const canvas = document.createElement("canvas");
      const maxPx = 1200;
      const scale = Math.min(1, maxPx / Math.max(1, img.naturalWidth));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const isJpg = /^data:image\/jpe?g/i.test(src);
      return {
        dataUrl: canvas.toDataURL(isJpg ? "image/jpeg" : "image/png", 0.92),
        format: isJpg ? "JPEG" : "PNG",
        wMm: canvas.width * 0.264583,
        hMm: canvas.height * 0.264583,
      };
    } finally {
      if (revokeUrl) URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

function hasComplexFractionOrRadical(nodes: MathNode[]): boolean {
  return nodes.some(
    (n) =>
      n.type === "frac" ||
      n.type === "sqrt" ||
      (n.type === "group" && hasComplexFractionOrRadical(n.children))
  );
}

/**
 * Generate a validated, flow-paginated, zero-clipping PDF Blob from raw markdown content.
 */
export async function generateAdiPdf(
  rawMarkdown: string,
  options: PdfRenderOptions = {}
): Promise<GeneratedPdfResult> {
  const { onProgress } = options;
  onProgress?.(10, "Parsing document structure...");

  const ast = parseDocumentAst(rawMarkdown, options.title);
  onProgress?.(25, "Loading PDF rendering engine...");

  const { jsPDF } = await import("jspdf");
  const pageSize = options.pageSize || "a4";
  const orientation = options.orientation || "portrait";

  const doc = new jsPDF({
    unit: "mm",
    format: pageSize,
    orientation,
    compress: true,
  });

  const docTitle = ast.title || "Adi AI Document";
  doc.setProperties({
    title: docTitle,
    author: "Adi AI",
    subject: "Powered by UI",
    creator: "Adi AI",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const marginTop = 15;
  const footerZone = 18; // Reserved strictly for footer + breathing room
  const bottomLimit = pageHeight - footerZone;
  const contentWidth = pageWidth - marginX * 2;
  const usablePageHeight = bottomLimit - marginTop;

  let cursorY = marginTop;

  const startNewPage = () => {
    doc.addPage();
    cursorY = marginTop;
  };

  const ensureSpace = (neededMm: number) => {
    if (cursorY + neededMm > bottomLimit && cursorY > marginTop + 0.5) {
      startNewPage();
    }
  };

  const bodyBaseStyle: TextStyle = {
    fontPt: 10.5,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    highlight: false,
    code: false,
    color: RGB.body,
  };

  const lineHeightFor = (pt: number, factor = 1.42) => pt * PT_TO_MM * factor;

  const drawBrandHeader = () => {
    const brandPt = 25;
    const brandImg = renderGradientBrandCanvas(brandPt);
    const centerX = pageWidth / 2;

    if (brandImg) {
      // Invisible selectable text layer behind the smooth gradient wordmark
      doc.setFont("helvetica", "bold");
      doc.setFontSize(brandPt);
      doc.setTextColor(255, 255, 255);
      doc.text("Adi AI", centerX, cursorY + brandImg.heightMm * 0.68, {
        align: "center",
        renderingMode: "invisible",
      });
      doc.addImage(
        brandImg.dataUrl,
        "PNG",
        centerX - brandImg.widthMm / 2,
        cursorY,
        brandImg.widthMm,
        brandImg.heightMm
      );
      cursorY += brandImg.heightMm - 0.6;
    } else {
      // Fallback for headless Node test environment: per-glyph gradient vector text
      doc.setFont("helvetica", "bold");
      doc.setFontSize(brandPt);
      const totalW = BRAND_GLYPH_HEX.reduce((s, g) => s + doc.getTextWidth(g.char), 0);
      let gx = centerX - totalW / 2;
      const gy = cursorY + brandPt * PT_TO_MM * 0.85;
      for (const g of BRAND_GLYPH_HEX) {
        doc.setTextColor(g.rgb.r, g.rgb.g, g.rgb.b);
        doc.text(g.char, gx, gy);
        gx += doc.getTextWidth(g.char);
      }
      cursorY += brandPt * PT_TO_MM + 2.2;
    }

    // Directly underneath: centered small black "Powered by UI" subtitle
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(RGB.black.r, RGB.black.g, RGB.black.b);
    doc.text(ast.brandSubtitle, centerX, cursorY + 2.6, { align: "center" });
    cursorY += 5.4;

    // Subtle thin divider underneath the header
    doc.setDrawColor(RGB.border.r, RGB.border.g, RGB.border.b);
    doc.setLineWidth(0.32);
    doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
    cursorY += 6.5;

    // Add derived document title if not already the first heading
    const firstBlock = ast.blocks[0];
    const firstIsTitleOrH1 =
      firstBlock &&
      (firstBlock.type === "title" || (firstBlock.type === "heading" && firstBlock.level === 1));
    if (ast.title && !firstIsTitleOrH1) {
      const tStyle: TextStyle = {
        ...bodyBaseStyle,
        fontPt: 15.5,
        bold: true,
        color: RGB.heading1,
      };
      const tLines = wrapAtomsIntoLines(
        doc,
        flattenInlineToAtoms(doc, [{ type: "text", value: ast.title }], tStyle),
        contentWidth
      );
      const tLineH = lineHeightFor(tStyle.fontPt, 1.32);
      ensureSpace(tLines.length * tLineH + 6);
      for (const line of tLines) {
        drawAtomLine(doc, line, marginX, cursorY + tStyle.fontPt * PT_TO_MM * 0.85, contentWidth);
        cursorY += tLineH;
      }
      cursorY += 2.5;
    }
  };

  const renderInlineBlock = (
    inlines: InlineNode[],
    style: TextStyle,
    indentX: number,
    widthMm: number,
    factor = 1.42,
    align: TextAlignment = "left",
    afterGapMm = 2.6,
    keepTogether = false
  ) => {
    const atoms = flattenInlineToAtoms(doc, inlines, style);
    const lines = wrapAtomsIntoLines(doc, atoms, widthMm);
    const lineH = lineHeightFor(style.fontPt, factor);

    if (keepTogether && lines.length * lineH <= usablePageHeight * 0.45) {
      ensureSpace(lines.length * lineH);
    }

    for (let li = 0; li < lines.length; li++) {
      ensureSpace(lineH);
      drawAtomLine(doc, lines[li], indentX, cursorY + style.fontPt * PT_TO_MM * 0.82, widthMm, align);
      cursorY += lineH;
    }
    cursorY += afterGapMm;
  };

  const renderList = (list: ListNode, depth: number) => {
    const safeDepth = Math.min(3, depth);
    const indentStep = 5.6;
    const baseIndent = marginX + safeDepth * indentStep;
    const markerWidth = list.ordered ? 6.2 : 4.2;
    const textX = baseIndent + markerWidth;
    const textW = contentWidth - (textX - marginX);
    const itemLineH = lineHeightFor(bodyBaseStyle.fontPt, 1.4);

    for (let idx = 0; idx < list.items.length; idx++) {
      const item = list.items[idx];
      const itemAtoms = flattenInlineToAtoms(doc, item.inline, bodyBaseStyle);
      const itemLines = wrapAtomsIntoLines(doc, itemAtoms, textW);

      // Measure continuation sub-lines so small grammar/example groups stay cleanly together
      const subLineGroups = item.subLines.map((sl) => {
        const slAtoms = flattenInlineToAtoms(doc, sl, { ...bodyBaseStyle, fontPt: 10 });
        return wrapAtomsIntoLines(doc, slAtoms, textW);
      });
      const subLineH = lineHeightFor(10, 1.38);
      const totalGroupH =
        itemLines.length * itemLineH +
        subLineGroups.reduce((s, g) => s + g.length * subLineH + 0.6, 0);

      if (totalGroupH <= usablePageHeight * 0.38) {
        ensureSpace(totalGroupH + 1.5);
      } else {
        // Always keep marker with at least the first 2 lines
        ensureSpace(Math.min(itemLines.length, 2) * itemLineH);
      }

      // Draw list marker aligned cleanly on baseline of first line
      const markerBaselineY = cursorY + bodyBaseStyle.fontPt * PT_TO_MM * 0.82;
      const markerText = list.ordered
        ? item.marker
        : safeDepth === 0
          ? "•"
          : safeDepth === 1
            ? "◦"
            : "▪";
      const markerStyle: TextStyle = {
        ...bodyBaseStyle,
        bold: list.ordered || safeDepth === 0,
        color: RGB.accent,
      };
      drawTextAtBaseline(doc, markerText, baseIndent, markerBaselineY, markerStyle);

      // Draw item primary wrapped lines
      for (const line of itemLines) {
        ensureSpace(itemLineH);
        drawAtomLine(doc, line, textX, cursorY + bodyBaseStyle.fontPt * PT_TO_MM * 0.82, textW);
        cursorY += itemLineH;
      }

      // Draw distinct continuation sub-lines (Negative:, Interrogative:, Interrog. Negative:)
      for (const slWrapped of subLineGroups) {
        cursorY += 0.4;
        for (const slLine of slWrapped) {
          ensureSpace(subLineH);
          drawAtomLine(doc, slLine, textX, cursorY + 10 * PT_TO_MM * 0.82, textW);
          cursorY += subLineH;
        }
      }

      // Render nested sub-lists
      for (const child of item.children) {
        cursorY += 0.8;
        renderList(child, depth + 1);
      }

      cursorY += safeDepth === 0 ? 1.8 : 0.8;
    }

    if (depth === 0) cursorY += 1.6;
  };

  const renderBlock = async (block: BlockNode, indentX = marginX, availWidth = contentWidth) => {
    switch (block.type) {
      case "pageBreak":
        startNewPage();
        return;

      case "hr": {
        ensureSpace(6);
        cursorY += 2;
        doc.setDrawColor(RGB.borderLight.r, RGB.borderLight.g, RGB.borderLight.b);
        doc.setLineWidth(0.28);
        doc.line(indentX, cursorY, indentX + availWidth, cursorY);
        cursorY += 4.2;
        return;
      }

      case "title": {
        const style: TextStyle = { ...bodyBaseStyle, fontPt: 17, bold: true, color: RGB.heading1 };
        ensureSpace(lineHeightFor(17, 1.35) + 8);
        cursorY += 1.2;
        renderInlineBlock(block.inline, style, indentX, availWidth, 1.3, "left", 3);
        return;
      }

      case "subtitle": {
        const style: TextStyle = { ...bodyBaseStyle, fontPt: 11, italic: true, color: RGB.muted };
        ensureSpace(lineHeightFor(11, 1.35) + 6);
        renderInlineBlock(block.inline, style, indentX, availWidth, 1.35, "left", 3.5);
        return;
      }

      case "heading": {
        const cfg = {
          1: { pt: 14.5, color: RGB.heading1, before: 4.5, after: 2.2 },
          2: { pt: 12.8, color: RGB.heading2, before: 4.0, after: 2.0 },
          3: { pt: 11.4, color: RGB.heading3, before: 3.2, after: 1.6 },
          4: { pt: 10.6, color: RGB.heading4, before: 2.6, after: 1.2 },
        }[block.level];
        const style: TextStyle = { ...bodyBaseStyle, fontPt: cfg.pt, bold: true, color: cfg.color };
        const lines = wrapAtomsIntoLines(doc, flattenInlineToAtoms(doc, block.inline, style), availWidth);
        const hLineH = lineHeightFor(cfg.pt, 1.32);
        // CRITICAL: keep heading with at least one line of following content so headings never orphan!
        ensureSpace(cfg.before + lines.length * hLineH + 10);
        if (cursorY > marginTop + 0.5) cursorY += cfg.before;
        for (const line of lines) {
          drawAtomLine(doc, line, indentX, cursorY + cfg.pt * PT_TO_MM * 0.85, availWidth);
          cursorY += hLineH;
        }
        cursorY += cfg.after;
        return;
      }

      case "paragraph": {
        renderInlineBlock(
          block.inline,
          bodyBaseStyle,
          indentX,
          availWidth,
          1.44,
          "left",
          2.6,
          Boolean(block.keepWithNext)
        );
        return;
      }

      case "mathBlock": {
        const mathStyle: TextStyle = { ...bodyBaseStyle, fontPt: 11.5, color: RGB.heading1 };
        const isComplex = hasComplexFractionOrRadical(block.ast);
        const boxH = isComplex ? 16 : 11.5;
        ensureSpace(boxH + 4);
        cursorY += 1.2;
        doc.setFillColor(RGB.mathBg.r, RGB.mathBg.g, RGB.mathBg.b);
        doc.setDrawColor(RGB.borderLight.r, RGB.borderLight.g, RGB.borderLight.b);
        doc.setLineWidth(0.25);
        doc.roundedRect(indentX, cursorY, availWidth, boxH, 1.5, 1.5, "FD");
        const mw = measureMathNodesWidth(doc, block.ast, mathStyle);
        const mx = indentX + Math.max(4, (availWidth - mw) / 2);
        const my = cursorY + boxH / 2 + (isComplex ? 1.5 : 1.3);
        drawMathNodesAtBaseline(doc, block.ast, mx, my, mathStyle);
        cursorY += boxH + 3.2;
        return;
      }

      case "code": {
        const codeStyle: TextStyle = {
          ...bodyBaseStyle,
          fontPt: 8.6,
          code: true,
          color: { r: 15, g: 23, b: 42 },
        };
        const codeLineH = lineHeightFor(8.6, 1.38);
        const padX = 3.5;
        const padY = 2.8;
        const innerW = availWidth - padX * 2;
        const wrappedCodeLines: string[] = [];
        for (const rawLine of block.lines.length > 0 ? block.lines : [""]) {
          doc.setFont("courier", "normal");
          doc.setFontSize(8.6);
          const safeLine = rawLine.length === 0 ? " " : rawLine.replace(/\t/g, "  ");
          const parts = doc.splitTextToSize(safeLine, innerW) as string[];
          wrappedCodeLines.push(...parts);
        }

        const labelH = block.language ? 4.8 : 0;
        let lineIdx = 0;

        while (lineIdx < wrappedCodeLines.length) {
          const minChunk = labelH + codeLineH * 2 + padY * 2;
          ensureSpace(minChunk);
          const availH = bottomLimit - cursorY;
          const maxFit = Math.max(1, Math.floor((availH - labelH - padY * 2) / codeLineH));
          const chunk = wrappedCodeLines.slice(lineIdx, lineIdx + maxFit);
          const chunkH = labelH + chunk.length * codeLineH + padY * 2;

          doc.setFillColor(RGB.codeBg.r, RGB.codeBg.g, RGB.codeBg.b);
          doc.setDrawColor(RGB.borderLight.r, RGB.borderLight.g, RGB.borderLight.b);
          doc.setLineWidth(0.25);
          doc.roundedRect(indentX, cursorY, availWidth, chunkH, 1.2, 1.2, "FD");

          let innerY = cursorY + padY;
          if (block.language) {
            doc.setFont("courier", "bold");
            doc.setFontSize(7.2);
            doc.setTextColor(RGB.muted.r, RGB.muted.g, RGB.muted.b);
            const lbl = lineIdx > 0 ? `${block.language.toUpperCase()} (cont.)` : block.language.toUpperCase();
            doc.text(lbl, indentX + padX, innerY + 2.4);
            innerY += labelH;
          }

          for (const cl of chunk) {
            drawTextAtBaseline(doc, cl, indentX + padX, innerY + 8.6 * PT_TO_MM * 0.85, codeStyle);
            innerY += codeLineH;
          }

          cursorY += chunkH + 2.2;
          lineIdx += chunk.length;
          if (lineIdx < wrappedCodeLines.length) {
            startNewPage();
          }
        }
        cursorY += 1.2;
        return;
      }

      case "blockquote": {
        const padX = 4.5;
        const padY = 2.8;
        const innerW = availWidth - padX * 2;
        const qStyle: TextStyle = {
          ...bodyBaseStyle,
          fontPt: 10,
          italic: true,
          color: { r: 71, g: 85, b: 105 },
        };
        const qLineH = lineHeightFor(10, 1.4);
        const allLines: LayoutAtom[][] = [];
        for (const sub of block.blocks) {
          if (sub.type === "paragraph") {
            allLines.push(...wrapAtomsIntoLines(doc, flattenInlineToAtoms(doc, sub.inline, qStyle), innerW));
          } else {
            const plain = JSON.stringify(sub);
            if (plain) continue;
          }
        }
        if (allLines.length === 0) return;

        let idx = 0;
        while (idx < allLines.length) {
          ensureSpace(qLineH * 2 + padY * 2);
          const availH = bottomLimit - cursorY;
          const maxFit = Math.max(1, Math.floor((availH - padY * 2) / qLineH));
          const chunk = allLines.slice(idx, idx + maxFit);
          const chunkH = chunk.length * qLineH + padY * 2;

          doc.setFillColor(RGB.quoteBg.r, RGB.quoteBg.g, RGB.quoteBg.b);
          doc.setDrawColor(RGB.border.r, RGB.border.g, RGB.border.b);
          doc.setLineWidth(0.24);
          doc.roundedRect(indentX, cursorY, availWidth, chunkH, 1.2, 1.2, "FD");

          let innerY = cursorY + padY;
          for (const ql of chunk) {
            drawAtomLine(doc, ql, indentX + padX, innerY + 10 * PT_TO_MM * 0.84, innerW);
            innerY += qLineH;
          }

          cursorY += chunkH + 2.8;
          idx += chunk.length;
          if (idx < allLines.length) startNewPage();
        }
        return;
      }

      case "list": {
        renderList(block, 0);
        return;
      }

      case "table": {
        const colCount = Math.max(
          1,
          block.headers.length,
          ...block.rows.map((r) => r.length)
        );
        const colWidth = availWidth / colCount;
        const cellPadX = 2.4;
        const cellPadY = 2.0;
        const cellInnerW = Math.max(8, colWidth - cellPadX * 2);

        const headerStyle: TextStyle = {
          ...bodyBaseStyle,
          fontPt: 9.5,
          bold: true,
          color: RGB.heading1,
        };
        const cellStyle: TextStyle = {
          ...bodyBaseStyle,
          fontPt: 9.2,
          color: RGB.body,
        };
        const hLineH = lineHeightFor(9.5, 1.32);
        const cLineH = lineHeightFor(9.2, 1.34);

        const measureRow = (cells: InlineNode[][], style: TextStyle, lH: number) => {
          const wrappedCells = Array.from({ length: colCount }, (_, ci) => {
            const cInlines = cells[ci] || [];
            return wrapAtomsIntoLines(doc, flattenInlineToAtoms(doc, cInlines, style), cellInnerW);
          });
          const maxLines = Math.max(1, ...wrappedCells.map((wc) => wc.length));
          return { wrappedCells, height: maxLines * lH + cellPadY * 2 };
        };

        const headerInfo = measureRow(block.headers, headerStyle, hLineH);
        const drawHeaderRow = () => {
          doc.setFillColor(RGB.tableHeaderBg.r, RGB.tableHeaderBg.g, RGB.tableHeaderBg.b);
          doc.rect(indentX, cursorY, availWidth, headerInfo.height, "F");
          // Accent top border in brand blue
          doc.setDrawColor(RGB.accent.r, RGB.accent.g, RGB.accent.b);
          doc.setLineWidth(0.45);
          doc.line(indentX, cursorY, indentX + availWidth, cursorY);
          // Grid borders
          doc.setDrawColor(RGB.borderLight.r, RGB.borderLight.g, RGB.borderLight.b);
          doc.setLineWidth(0.2);
          doc.rect(indentX, cursorY, availWidth, headerInfo.height, "S");

          for (let ci = 0; ci < colCount; ci++) {
            const cx = indentX + ci * colWidth;
            if (ci > 0) doc.line(cx, cursorY, cx, cursorY + headerInfo.height);
            let cy = cursorY + cellPadY;
            const align = block.alignments[ci] || "left";
            for (const line of headerInfo.wrappedCells[ci]) {
              drawAtomLine(doc, line, cx + cellPadX, cy + 9.5 * PT_TO_MM * 0.84, cellInnerW, align);
              cy += hLineH;
            }
          }
          cursorY += headerInfo.height;
        };

        // Ensure header + at least the first data row fit together
        const firstRowH =
          block.rows.length > 0 ? measureRow(block.rows[0], cellStyle, cLineH).height : 0;
        ensureSpace(headerInfo.height + firstRowH + 2);
        cursorY += 1.0;
        drawHeaderRow();

        for (let ri = 0; ri < block.rows.length; ri++) {
          const rowInfo = measureRow(block.rows[ri], cellStyle, cLineH);
          // Page break + repeat table header row cleanly!
          if (cursorY + rowInfo.height > bottomLimit && cursorY > marginTop + 0.5) {
            startNewPage();
            drawHeaderRow();
          }

          if (ri % 2 === 1) {
            doc.setFillColor(RGB.tableZebraBg.r, RGB.tableZebraBg.g, RGB.tableZebraBg.b);
            doc.rect(indentX, cursorY, availWidth, rowInfo.height, "F");
          }
          doc.setDrawColor(RGB.borderLight.r, RGB.borderLight.g, RGB.borderLight.b);
          doc.setLineWidth(0.2);
          doc.rect(indentX, cursorY, availWidth, rowInfo.height, "S");

          for (let ci = 0; ci < colCount; ci++) {
            const cx = indentX + ci * colWidth;
            if (ci > 0) doc.line(cx, cursorY, cx, cursorY + rowInfo.height);
            let cy = cursorY + cellPadY;
            const align = block.alignments[ci] || "left";
            for (const line of rowInfo.wrappedCells[ci]) {
              drawAtomLine(doc, line, cx + cellPadX, cy + 9.2 * PT_TO_MM * 0.84, cellInnerW, align);
              cy += cLineH;
            }
          }
          cursorY += rowInfo.height;
        }

        cursorY += 3.5;
        return;
      }

      case "image": {
        const img = await loadPdfImage(block.src);
        if (img) {
          const maxW = availWidth;
          const maxH = Math.min(usablePageHeight * 0.65, 130);
          const scale = Math.min(1, maxW / img.wMm, maxH / img.hMm);
          const drawW = img.wMm * scale;
          const drawH = img.hMm * scale;
          ensureSpace(drawH + 8);
          const ix = indentX + (availWidth - drawW) / 2;
          doc.addImage(img.dataUrl, img.format, ix, cursorY, drawW, drawH);
          cursorY += drawH + 1.8;
          if (block.alt) {
            renderInlineBlock(
              [{ type: "text", value: block.alt }],
              { ...bodyBaseStyle, fontPt: 8.5, italic: true, color: RGB.muted },
              indentX,
              availWidth,
              1.3,
              "center",
              2.8
            );
          }
        }
        return;
      }
    }
  };

  onProgress?.(45, "Typesetting pages...");
  drawBrandHeader();

  for (let bi = 0; bi < ast.blocks.length; bi++) {
    await renderBlock(ast.blocks[bi]);
    if (bi % 6 === 0) {
      const pct = 45 + Math.round((bi / Math.max(1, ast.blocks.length)) * 38);
      onProgress?.(pct, "Laying out document pages...");
    }
  }

  // Draw clean subtle footer with "Page 1", "Page 2", etc. strictly inside the reserved footer zone
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    const dividerY = pageHeight - 13.5;
    doc.setDrawColor(RGB.borderLight.r, RGB.borderLight.g, RGB.borderLight.b);
    doc.setLineWidth(0.22);
    doc.line(marginX, dividerY, pageWidth - marginX, dividerY);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.setTextColor(RGB.muted.r, RGB.muted.g, RGB.muted.b);
    doc.text(`Page ${p}`, pageWidth / 2, pageHeight - 9.2, { align: "center" });
  }

  onProgress?.(88, "Validating PDF file...");
  const arrayBuf = doc.output("arraybuffer");
  const bytes = new Uint8Array(arrayBuf);

  // Verify real %PDF- signature
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
  if (bytes.byteLength < 500 || magic !== "%PDF-") {
    throw new Error("Generated PDF failed integrity validation.");
  }

  const blob = new Blob([bytes], { type: "application/pdf" });
  const filename = `${sanitizeFileBaseName(docTitle)}.pdf`;

  onProgress?.(100, "PDF ready");
  return {
    blob,
    size: blob.size,
    pageCount: totalPages,
    filename,
    title: docTitle,
  };
}
