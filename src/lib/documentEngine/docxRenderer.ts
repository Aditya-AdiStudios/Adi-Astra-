/**
 * Native editable Microsoft Word (.docx) renderer using the `docx` library.
 * Consumes the shared DocumentAst and produces genuine OOXML headings, numbering,
 * repeating-header tables, native subscript/superscript and OMML math equations,
 * code blocks, blockquotes, images, page numbers, and per-glyph gradient Adi AI branding.
 */

import type {
  BlockNode,
  DocumentAst,
  InlineNode,
  ListItemNode,
  ListNode,
  TextAlignment,
} from "./astParser";
import { parseDocumentAst, sanitizeFileBaseName } from "./astParser";
import { mathAstToUnicode, type MathNode } from "./mathParser";

export type DocumentPageSize = "a4" | "letter";

export interface DocxRenderOptions {
  title?: string;
  pageSize?: DocumentPageSize;
  onProgress?: (percent: number, stage: string) => void;
}

export interface GeneratedDocxResult {
  blob: Blob;
  size: number;
  filename: string;
  title: string;
}

// Color palette — dark blue → blue → pink → light yellow (clean contrast on white paper)
const BRAND_GRADIENT_GLYPHS: Array<{ char: string; color: string }> = [
  { char: "A", color: "0B1E5B" }, // Dark Blue
  { char: "d", color: "1D4ED8" }, // Royal Blue
  { char: "i", color: "3B82F6" }, // Bright Blue
  { char: " ", color: "3B82F6" },
  { char: "A", color: "EC4899" }, // Pink
  { char: "I", color: "EAB308" }, // Light/Warm Yellow
];

const COLORS = {
  heading1: "0B1E5B",
  heading2: "1D4ED8",
  heading3: "1E3A8A",
  heading4: "334155",
  body: "1E293B",
  muted: "64748B",
  accent: "2563EB",
  border: "CBD5E1",
  borderLight: "E2E8F0",
  tableHeaderBg: "EFF6FF",
  tableZebraBg: "F8FAFC",
  codeBg: "F8FAFC",
  inlineCodeBg: "F1F5F9",
  quoteBg: "F8FAFC",
  mathBg: "F8FAFC",
  black: "000000",
};

const FONT_FAMILY = "Calibri";
const CODE_FONT = "Consolas";

interface ActiveStyle {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  highlight?: boolean;
  color?: string;
  size?: number; // half-points (22 = 11pt)
}

/**
 * Strip XML-invalid control characters & lone surrogates so Word/Google Docs never report corruption.
 */
function sanitizeXmlText(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i] + input[i + 1];
        i++;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd)
    ) {
      out += input[i];
    }
  }
  return out;
}

function containsComplexMathStructure(nodes: MathNode[]): boolean {
  return nodes.some((n) => {
    if (n.type === "frac" || n.type === "sqrt") return true;
    if (n.type === "group") return containsComplexMathStructure(n.children);
    if (n.type === "sub") {
      return containsComplexMathStructure(n.base) || containsComplexMathStructure(n.sub);
    }
    if (n.type === "sup") {
      return containsComplexMathStructure(n.base) || containsComplexMathStructure(n.sup);
    }
    if (n.type === "subsup") {
      return (
        containsComplexMathStructure(n.base) ||
        containsComplexMathStructure(n.sub) ||
        containsComplexMathStructure(n.sup)
      );
    }
    return false;
  });
}

function mathNodesToOmml(docx: typeof import("docx"), nodes: MathNode[]): any[] {
  const {
    MathRun,
    MathFraction,
    MathRadical,
    MathSubScript,
    MathSuperScript,
    MathSubSuperScript,
  } = docx;

  return nodes.flatMap((node) => {
    switch (node.type) {
      case "text":
      case "symbol":
        return node.value ? [new MathRun(sanitizeXmlText(node.value))] : [];
      case "group":
        return mathNodesToOmml(docx, node.children);
      case "sub":
        return [
          new MathSubScript({
            children: mathNodesToOmml(docx, node.base),
            subScript: mathNodesToOmml(docx, node.sub),
          }),
        ];
      case "sup":
        return [
          new MathSuperScript({
            children: mathNodesToOmml(docx, node.base),
            superScript: mathNodesToOmml(docx, node.sup),
          }),
        ];
      case "subsup":
        return [
          new MathSubSuperScript({
            children: mathNodesToOmml(docx, node.base),
            subScript: mathNodesToOmml(docx, node.sub),
            superScript: mathNodesToOmml(docx, node.sup),
          }),
        ];
      case "frac":
        return [
          new MathFraction({
            numerator: mathNodesToOmml(docx, node.num),
            denominator: mathNodesToOmml(docx, node.den),
          }),
        ];
      case "sqrt":
        return [
          new MathRadical({
            children: mathNodesToOmml(docx, node.body),
            degree: node.index ? mathNodesToOmml(docx, node.index) : undefined,
          }),
        ];
    }
  });
}

/**
 * Convert simple MathNode[] (sub/sup/greek/symbols) into native Word TextRun[] with
 * real <w:vertAlign w:val="subscript|superscript"/> for universal Word + Google Docs fidelity.
 */
function mathNodesToRuns(
  docx: typeof import("docx"),
  nodes: MathNode[],
  style: ActiveStyle,
  scriptLevel: "normal" | "sub" | "sup" = "normal"
): any[] {
  const { TextRun } = docx;
  const runs: any[] = [];

  for (const node of nodes) {
    if (node.type === "text" || node.type === "symbol") {
      const val = sanitizeXmlText(node.value);
      if (!val) continue;
      runs.push(
        new TextRun({
          text: val,
          font: FONT_FAMILY,
          size: style.size ?? 21,
          color: style.color ?? COLORS.body,
          bold: style.bold,
          italics: style.italics ?? (node.type === "text" && /^[A-Za-z]{1,2}$/.test(val.trim())),
          underline: style.underline ? {} : undefined,
          strike: style.strike,
          subScript: scriptLevel === "sub" ? true : undefined,
          superScript: scriptLevel === "sup" ? true : undefined,
        })
      );
    } else if (node.type === "group") {
      runs.push(...mathNodesToRuns(docx, node.children, style, scriptLevel));
    } else if (node.type === "sub") {
      runs.push(...mathNodesToRuns(docx, node.base, style, "normal"));
      runs.push(...mathNodesToRuns(docx, node.sub, style, "sub"));
    } else if (node.type === "sup") {
      runs.push(...mathNodesToRuns(docx, node.base, style, "normal"));
      runs.push(...mathNodesToRuns(docx, node.sup, style, "sup"));
    } else if (node.type === "subsup") {
      runs.push(...mathNodesToRuns(docx, node.base, style, "normal"));
      runs.push(...mathNodesToRuns(docx, node.sub, style, "sub"));
      runs.push(...mathNodesToRuns(docx, node.sup, style, "sup"));
    } else {
      // Fallback for inline frac/sqrt inside text: clean Unicode text
      runs.push(
        new TextRun({
          text: sanitizeXmlText(mathAstToUnicode([node])),
          font: FONT_FAMILY,
          size: style.size ?? 21,
          color: style.color ?? COLORS.body,
          bold: style.bold,
          italics: style.italics,
        })
      );
    }
  }

  return runs;
}

function inlineNodesToDocxChildren(
  docx: typeof import("docx"),
  inlines: InlineNode[],
  style: ActiveStyle = {}
): any[] {
  const { TextRun, ExternalHyperlink, HighlightColor, Math: DocxMath, ShadingType } = docx;
  const out: any[] = [];

  for (const node of inlines) {
    switch (node.type) {
      case "text": {
        const text = sanitizeXmlText(node.value);
        if (!text) break;
        out.push(
          new TextRun({
            text,
            font: FONT_FAMILY,
            size: style.size ?? 21,
            color: style.color ?? COLORS.body,
            bold: style.bold,
            italics: style.italics,
            underline: style.underline ? {} : undefined,
            strike: style.strike,
            highlight: style.highlight ? HighlightColor.YELLOW : undefined,
          })
        );
        break;
      }
      case "lineBreak":
        out.push(new TextRun({ break: 1 }));
        break;
      case "bold":
        out.push(...inlineNodesToDocxChildren(docx, node.children, { ...style, bold: true }));
        break;
      case "italic":
        out.push(...inlineNodesToDocxChildren(docx, node.children, { ...style, italics: true }));
        break;
      case "boldItalic":
        out.push(
          ...inlineNodesToDocxChildren(docx, node.children, {
            ...style,
            bold: true,
            italics: true,
          })
        );
        break;
      case "underline":
        out.push(...inlineNodesToDocxChildren(docx, node.children, { ...style, underline: true }));
        break;
      case "strike":
        out.push(...inlineNodesToDocxChildren(docx, node.children, { ...style, strike: true }));
        break;
      case "highlight":
        out.push(...inlineNodesToDocxChildren(docx, node.children, { ...style, highlight: true }));
        break;
      case "code":
        out.push(
          new TextRun({
            text: sanitizeXmlText(node.value),
            font: CODE_FONT,
            size: Math.max(17, (style.size ?? 21) - 2),
            color: "0F172A",
            shading: {
              type: ShadingType.CLEAR,
              color: "auto",
              fill: COLORS.inlineCodeBg,
            },
          })
        );
        break;
      case "link": {
        const safeUrl = sanitizeXmlText(node.url);
        const labelRuns = inlineNodesToDocxChildren(docx, node.label, {
          ...style,
          color: COLORS.accent,
          underline: true,
        });
        if (/^https?:\/\//i.test(safeUrl) || /^mailto:/i.test(safeUrl)) {
          out.push(
            new ExternalHyperlink({
              link: safeUrl,
              children: labelRuns,
            })
          );
        } else {
          out.push(...labelRuns);
        }
        break;
      }
      case "math": {
        if (containsComplexMathStructure(node.ast)) {
          out.push(
            new DocxMath({
              children: mathNodesToOmml(docx, node.ast),
            })
          );
        } else {
          out.push(...mathNodesToRuns(docx, node.ast, style));
        }
        break;
      }
    }
  }

  return out;
}

function mapAlignment(docx: typeof import("docx"), align?: TextAlignment) {
  const { AlignmentType } = docx;
  if (align === "center") return AlignmentType.CENTER;
  if (align === "right") return AlignmentType.RIGHT;
  return AlignmentType.LEFT;
}

async function fetchImageData(
  src: string
): Promise<{ data: Uint8Array; type: "png" | "jpg" | "gif" | "bmp"; width: number; height: number } | null> {
  try {
    let bytes: Uint8Array;
    let mime = "image/png";
    if (src.startsWith("data:")) {
      const m = src.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!m) return null;
      mime = m[1].toLowerCase();
      const bin = atob(m[2]);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else if (typeof fetch !== "undefined" && (/^https?:\/\//i.test(src) || src.startsWith("/"))) {
      const resp = await fetch(src);
      if (!resp.ok) return null;
      mime = (resp.headers.get("content-type") || "image/png").toLowerCase();
      const buf = await resp.arrayBuffer();
      bytes = new Uint8Array(buf);
    } else {
      return null;
    }

    const type: "png" | "jpg" | "gif" | "bmp" = mime.includes("jpeg") || mime.includes("jpg")
      ? "jpg"
      : mime.includes("gif")
        ? "gif"
        : mime.includes("bmp")
          ? "bmp"
          : "png";

    // Measure natural dimensions if browser Image API exists
    let width = 460;
    let height = 280;
    if (typeof Image !== "undefined" && typeof URL !== "undefined" && typeof Blob !== "undefined") {
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      try {
        const dims = await new Promise<{ w: number; h: number }>((resolve) => {
          const img = new Image();
          img.onload = () => resolve({ w: img.naturalWidth || 460, h: img.naturalHeight || 280 });
          img.onerror = () => resolve({ w: 460, h: 280 });
          img.src = url;
        });
        const maxW = 480;
        const scale = dims.w > maxW ? maxW / dims.w : 1;
        width = Math.max(40, Math.round(dims.w * scale));
        height = Math.max(40, Math.round(dims.h * scale));
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    return { data: bytes, type, width, height };
  } catch {
    return null;
  }
}

async function buildBlockParagraphs(
  docx: typeof import("docx"),
  block: BlockNode,
  contentWidthTwips: number,
  orderedRefCounter: { next: number }
): Promise<any[]> {
  const {
    AlignmentType,
    BorderStyle,
    HeadingLevel,
    ImageRun,
    Math: DocxMath,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = docx;

  switch (block.type) {
    case "pageBreak":
      return [new Paragraph({ pageBreakBefore: true, children: [] })];

    case "hr":
      return [
        new Paragraph({
          spacing: { before: 120, after: 160 },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: COLORS.border, space: 4 },
          },
          children: [],
        }),
      ];

    case "title":
      return [
        new Paragraph({
          heading: HeadingLevel.TITLE,
          keepNext: true,
          spacing: { before: 120, after: 100 },
          children: inlineNodesToDocxChildren(docx, block.inline, {
            bold: true,
            size: 36,
            color: COLORS.heading1,
          }),
        }),
      ];

    case "subtitle":
      return [
        new Paragraph({
          keepNext: true,
          spacing: { before: 0, after: 160 },
          children: inlineNodesToDocxChildren(docx, block.inline, {
            italics: true,
            size: 22,
            color: COLORS.muted,
          }),
        }),
      ];

    case "heading": {
      const levelMap = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3,
        4: HeadingLevel.HEADING_4,
      };
      const sizeMap = { 1: 30, 2: 26, 3: 23, 4: 21 };
      const colorMap = {
        1: COLORS.heading1,
        2: COLORS.heading2,
        3: COLORS.heading3,
        4: COLORS.heading4,
      };
      return [
        new Paragraph({
          heading: levelMap[block.level],
          keepNext: true,
          spacing: {
            before: block.level === 1 ? 260 : block.level === 2 ? 220 : 180,
            after: 80,
          },
          children: inlineNodesToDocxChildren(docx, block.inline, {
            bold: true,
            size: sizeMap[block.level],
            color: colorMap[block.level],
          }),
        }),
      ];
    }

    case "paragraph":
      return [
        new Paragraph({
          keepNext: block.keepWithNext,
          spacing: { before: 40, after: 110, line: 288 },
          children: inlineNodesToDocxChildren(docx, block.inline, {
            size: 21,
            color: COLORS.body,
          }),
        }),
      ];

    case "mathBlock":
      return [
        new Table({
          width: { size: contentWidthTwips, type: WidthType.DXA },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            left: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            right: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
            insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          },
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  width: { size: contentWidthTwips, type: WidthType.DXA },
                  shading: { type: ShadingType.CLEAR, color: "auto", fill: COLORS.mathBg },
                  margins: { top: 140, bottom: 140, left: 200, right: 200 },
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      spacing: { before: 20, after: 20 },
                      children: [
                        new DocxMath({
                          children: mathNodesToOmml(docx, block.ast),
                        }),
                      ],
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
        new Paragraph({ spacing: { before: 0, after: 80 }, children: [] }),
      ];

    case "code": {
      const cellChildren: any[] = [];
      if (block.language) {
        cellChildren.push(
          new Paragraph({
            spacing: { before: 0, after: 60 },
            children: [
              new TextRun({
                text: block.language.toUpperCase(),
                font: CODE_FONT,
                size: 16,
                bold: true,
                color: COLORS.muted,
              }),
            ],
          })
        );
      }
      const codeLines = block.lines.length > 0 ? block.lines : [""];
      for (const line of codeLines) {
        cellChildren.push(
          new Paragraph({
            spacing: { before: 0, after: 20, line: 240 },
            children: [
              new TextRun({
                text: sanitizeXmlText(line),
                font: CODE_FONT,
                size: 18,
                color: "0F172A",
              }),
            ],
          })
        );
      }
      return [
        new Table({
          width: { size: contentWidthTwips, type: WidthType.DXA },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            left: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            right: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
            insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          },
          rows: [
            new TableRow({
              children: [
                new TableCell({
                  width: { size: contentWidthTwips, type: WidthType.DXA },
                  shading: { type: ShadingType.CLEAR, color: "auto", fill: COLORS.codeBg },
                  margins: { top: 140, bottom: 140, left: 200, right: 200 },
                  children: cellChildren,
                }),
              ],
            }),
          ],
        }),
        new Paragraph({ spacing: { before: 0, after: 100 }, children: [] }),
      ];
    }

    case "blockquote": {
      const innerNodes: any[] = [];
      for (const sub of block.blocks) {
        if (sub.type === "paragraph") {
          innerNodes.push(
            new Paragraph({
              spacing: { before: 20, after: 40, line: 280 },
              children: inlineNodesToDocxChildren(docx, sub.inline, {
                italics: true,
                size: 20,
                color: "475569",
              }),
            })
          );
        } else {
          innerNodes.push(
            ...(await buildBlockParagraphs(docx, sub, contentWidthTwips - 400, orderedRefCounter))
          );
        }
      }
      return [
        new Table({
          width: { size: contentWidthTwips, type: WidthType.DXA },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 4, color: COLORS.border },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: COLORS.border },
            left: { style: BorderStyle.SINGLE, size: 4, color: COLORS.border },
            right: { style: BorderStyle.SINGLE, size: 4, color: COLORS.border },
            insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
            insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          },
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  width: { size: contentWidthTwips, type: WidthType.DXA },
                  shading: { type: ShadingType.CLEAR, color: "auto", fill: COLORS.quoteBg },
                  margins: { top: 120, bottom: 120, left: 220, right: 200 },
                  children: innerNodes.length > 0 ? innerNodes : [new Paragraph({ children: [] })],
                }),
              ],
            }),
          ],
        }),
        new Paragraph({ spacing: { before: 0, after: 100 }, children: [] }),
      ];
    }

    case "table": {
      const colCount = Math.max(
        1,
        block.headers.length,
        ...block.rows.map((r) => r.length)
      );
      const colWidth = Math.floor(contentWidthTwips / colCount);
      const colWidths = Array.from({ length: colCount }, () => colWidth);

      const headerRow = new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: Array.from({ length: colCount }, (_, colIdx) => {
          const cellInlines = block.headers[colIdx] || [];
          const align = mapAlignment(docx, block.alignments[colIdx]);
          return new TableCell({
            width: { size: colWidth, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, color: "auto", fill: COLORS.tableHeaderBg },
            margins: { top: 100, bottom: 100, left: 130, right: 130 },
            children: [
              new Paragraph({
                alignment: align,
                spacing: { before: 20, after: 20 },
                children: inlineNodesToDocxChildren(docx, cellInlines, {
                  bold: true,
                  size: 20,
                  color: COLORS.heading1,
                }),
              }),
            ],
          });
        }),
      });

      const bodyRows = block.rows.map((row, rowIdx) =>
        new TableRow({
          cantSplit: true,
          children: Array.from({ length: colCount }, (_, colIdx) => {
            const cellInlines = row[colIdx] || [];
            const align = mapAlignment(docx, block.alignments[colIdx]);
            return new TableCell({
              width: { size: colWidth, type: WidthType.DXA },
              shading:
                rowIdx % 2 === 1
                  ? { type: ShadingType.CLEAR, color: "auto", fill: COLORS.tableZebraBg }
                  : undefined,
              margins: { top: 85, bottom: 85, left: 130, right: 130 },
              children: [
                new Paragraph({
                  alignment: align,
                  spacing: { before: 10, after: 10, line: 260 },
                  children: inlineNodesToDocxChildren(docx, cellInlines, {
                    size: 19,
                    color: COLORS.body,
                  }),
                }),
              ],
            });
          }),
        })
      );

      return [
        new Table({
          width: { size: contentWidthTwips, type: WidthType.DXA },
          columnWidths: colWidths,
          borders: {
            top: { style: BorderStyle.SINGLE, size: 6, color: COLORS.accent },
            bottom: { style: BorderStyle.SINGLE, size: 6, color: COLORS.border },
            left: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            right: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
            insideVertical: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight },
          },
          rows: [headerRow, ...bodyRows],
        }),
        new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }),
      ];
    }

    case "list": {
      return buildListParagraphs(docx, block, 0, orderedRefCounter);
    }

    case "image": {
      const img = await fetchImageData(block.src);
      if (img) {
        return [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 120, after: 60 },
            keepNext: Boolean(block.alt),
            children: [
              new ImageRun({
                data: img.data,
                transformation: { width: img.width, height: img.height },
                type: img.type,
              }),
            ],
          }),
          ...(block.alt
            ? [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 140 },
                  children: [
                    new TextRun({
                      text: sanitizeXmlText(block.alt),
                      italics: true,
                      size: 18,
                      color: COLORS.muted,
                      font: FONT_FAMILY,
                    }),
                  ],
                }),
              ]
            : []),
        ];
      }
      return [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 80, after: 100 },
          children: [
            new TextRun({
              text: `[Image: ${sanitizeXmlText(block.alt || "Embedded media")}]`,
              italics: true,
              size: 19,
              color: COLORS.muted,
              font: FONT_FAMILY,
            }),
          ],
        }),
      ];
    }
  }
}

function buildListParagraphs(
  docx: typeof import("docx"),
  list: ListNode,
  depth: number,
  orderedRefCounter: { next: number }
): any[] {
  const { Paragraph } = docx;
  const paragraphs: any[] = [];
  const safeDepth = Math.min(3, depth);
  const instance = orderedRefCounter.next++;

  const renderItem = (item: ListItemNode) => {
    const hasFollowingSub = item.subLines.length > 0 || item.children.length > 0;
    const numberingConfig = list.ordered
      ? { reference: "adi-ordered-list", level: safeDepth, instance }
      : { reference: "adi-bullet-list", level: safeDepth };

    paragraphs.push(
      new Paragraph({
        numbering: numberingConfig,
        keepNext: hasFollowingSub && item.subLines.length <= 4,
        spacing: {
          before: safeDepth === 0 ? 50 : 20,
          after: hasFollowingSub ? 30 : 60,
          line: 280,
        },
        children: inlineNodesToDocxChildren(docx, item.inline, {
          size: 21,
          color: COLORS.body,
        }),
      })
    );

    // Distinct continuation sub-lines (e.g. Negative:, Interrogative:, Interrog. Negative:)
    item.subLines.forEach((subLine, sIdx) => {
      const isLast = sIdx === item.subLines.length - 1 && item.children.length === 0;
      paragraphs.push(
        new Paragraph({
          indent: { left: 720 + safeDepth * 360 },
          keepNext: !isLast && item.subLines.length <= 4,
          spacing: {
            before: 10,
            after: isLast ? 80 : 25,
            line: 276,
          },
          children: inlineNodesToDocxChildren(docx, subLine, {
            size: 20,
            color: COLORS.body,
          }),
        })
      );
    });

    // Nested sub-lists
    for (const childList of item.children) {
      paragraphs.push(...buildListParagraphs(docx, childList, depth + 1, orderedRefCounter));
    }
  };

  for (const item of list.items) {
    renderItem(item);
  }

  if (depth === 0) {
    paragraphs.push(new Paragraph({ spacing: { before: 0, after: 40 }, children: [] }));
  }

  return paragraphs;
}

function buildBrandingHeader(docx: typeof import("docx"), ast: DocumentAst): any[] {
  const { AlignmentType, BorderStyle, Paragraph, TextRun } = docx;
  const paragraphs: any[] = [
    // "Adi AI" with per-glyph color gradient: dark blue -> blue -> pink -> light yellow
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { before: 0, after: 20 },
      children: BRAND_GRADIENT_GLYPHS.map(
        ({ char, color }) =>
          new TextRun({
            text: char,
            color,
            bold: true,
            size: 52, // 26pt
            font: "Segoe UI",
            characterSpacing: 20,
          })
      ),
    }),
    // "Powered by UI" subtitle in small crisp black text
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { before: 0, after: 140 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 6, color: COLORS.border, space: 10 },
      },
      children: [
        new TextRun({
          text: ast.brandSubtitle,
          color: COLORS.black,
          size: 17, // 8.5pt
          font: FONT_FAMILY,
        }),
      ],
    }),
  ];

  // Add derived document title if present and not already duplicated as the first H1
  const firstBlock = ast.blocks[0];
  const firstHeadingMatches =
    firstBlock && (firstBlock.type === "title" || (firstBlock.type === "heading" && firstBlock.level === 1));
  if (ast.title && !firstHeadingMatches) {
    paragraphs.push(
      new Paragraph({
        keepNext: true,
        spacing: { before: 140, after: 100 },
        children: [
          new TextRun({
            text: sanitizeXmlText(ast.title),
            bold: true,
            size: 32,
            color: COLORS.heading1,
            font: FONT_FAMILY,
          }),
        ],
      })
    );
  }

  return paragraphs;
}

/**
 * Generate a validated, fully editable native OOXML .docx Blob from raw markdown content.
 */
export async function generateAdiDocx(
  rawMarkdown: string,
  options: DocxRenderOptions = {}
): Promise<GeneratedDocxResult> {
  const { onProgress } = options;
  onProgress?.(10, "Parsing document structure...");

  const ast = parseDocumentAst(rawMarkdown, options.title);
  onProgress?.(30, "Loading Word document engine...");

  const docx = await import("docx");
  const {
    AlignmentType,
    BorderStyle,
    Document,
    Footer,
    LevelFormat,
    Packer,
    PageNumber,
    Paragraph,
    TextRun,
  } = docx;

  const isA4 = (options.pageSize || "a4") === "a4";
  const pageWidthTwips = isA4 ? 11906 : 12240; // 210mm vs 8.5in
  const pageHeightTwips = isA4 ? 16838 : 15840; // 297mm vs 11in
  const marginSide = 1080; // 0.75 in
  const marginTop = 960; // 0.67 in
  const marginBottom = 960; // 0.67 in
  const contentWidthTwips = pageWidthTwips - marginSide * 2;

  onProgress?.(55, "Building formatted Word layout...");

  const children: any[] = [...buildBrandingHeader(docx, ast)];
  const orderedRefCounter = { next: 1 };

  for (const block of ast.blocks) {
    const nodes = await buildBlockParagraphs(docx, block, contentWidthTwips, orderedRefCounter);
    children.push(...nodes);
  }

  const docTitle = ast.title || "Adi AI Document";

  const doc = new Document({
    title: docTitle,
    creator: "Adi AI",
    description: "Generated by Adi AI — Powered by UI",
    styles: {
      default: {
        document: {
          run: {
            font: FONT_FAMILY,
            size: 21,
            color: COLORS.body,
          },
          paragraph: {
            spacing: { line: 280, after: 100 },
          },
        },
        heading1: {
          run: { font: FONT_FAMILY, size: 30, bold: true, color: COLORS.heading1 },
          paragraph: { spacing: { before: 260, after: 80 }, keepNext: true },
        },
        heading2: {
          run: { font: FONT_FAMILY, size: 26, bold: true, color: COLORS.heading2 },
          paragraph: { spacing: { before: 220, after: 70 }, keepNext: true },
        },
        heading3: {
          run: { font: FONT_FAMILY, size: 23, bold: true, color: COLORS.heading3 },
          paragraph: { spacing: { before: 180, after: 60 }, keepNext: true },
        },
        heading4: {
          run: { font: FONT_FAMILY, size: 21, bold: true, color: COLORS.heading4 },
          paragraph: { spacing: { before: 140, after: 40 }, keepNext: true },
        },
      },
    },
    numbering: {
      config: [
        {
          reference: "adi-bullet-list",
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: "•",
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: { indent: { left: 480, hanging: 240 } },
                run: { color: COLORS.accent, bold: true },
              },
            },
            {
              level: 1,
              format: LevelFormat.BULLET,
              text: "◦",
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: { indent: { left: 840, hanging: 240 } },
                run: { color: COLORS.accent },
              },
            },
            {
              level: 2,
              format: LevelFormat.BULLET,
              text: "▪",
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: { indent: { left: 1200, hanging: 240 } },
                run: { color: COLORS.muted },
              },
            },
            {
              level: 3,
              format: LevelFormat.BULLET,
              text: "–",
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: { indent: { left: 1560, hanging: 240 } },
                run: { color: COLORS.muted },
              },
            },
          ],
        },
        {
          reference: "adi-ordered-list",
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: "%1.",
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: { indent: { left: 480, hanging: 280 } },
                run: { color: COLORS.accent, bold: true },
              },
            },
            {
              level: 1,
              format: LevelFormat.LOWER_LETTER,
              text: "%2)",
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: { indent: { left: 840, hanging: 280 } },
                run: { color: COLORS.accent, bold: true },
              },
            },
            {
              level: 2,
              format: LevelFormat.LOWER_ROMAN,
              text: "%3.",
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: { indent: { left: 1200, hanging: 280 } },
                run: { color: COLORS.muted },
              },
            },
            {
              level: 3,
              format: LevelFormat.DECIMAL,
              text: "%4.",
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: { indent: { left: 1560, hanging: 280 } },
                run: { color: COLORS.muted },
              },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: pageWidthTwips,
              height: pageHeightTwips,
            },
            margin: {
              top: marginTop,
              right: marginSide,
              bottom: marginBottom,
              left: marginSide,
              header: 400,
              footer: 480,
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                border: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: COLORS.borderLight, space: 6 },
                },
                spacing: { before: 40, after: 0 },
                children: [
                  new TextRun({
                    text: "Page ",
                    size: 16,
                    color: COLORS.muted,
                    font: FONT_FAMILY,
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 16,
                    color: COLORS.muted,
                    font: FONT_FAMILY,
                  }),
                  new TextRun({
                    text: " of ",
                    size: 16,
                    color: COLORS.muted,
                    font: FONT_FAMILY,
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    size: 16,
                    color: COLORS.muted,
                    font: FONT_FAMILY,
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  onProgress?.(80, "Packaging DOCX archive...");

  const blob = await Packer.toBlob(doc);
  onProgress?.(94, "Validating DOCX file...");

  // Validate ZIP/OOXML signature (PK\x03\x04)
  const headerBytes = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (blob.size < 500 || headerBytes[0] !== 0x50 || headerBytes[1] !== 0x4b) {
    throw new Error("Generated DOCX failed integrity validation.");
  }

  const filename = `${sanitizeFileBaseName(docTitle)}.docx`;
  onProgress?.(100, "DOCX ready");

  return {
    blob,
    size: blob.size,
    filename,
    title: docTitle,
  };
}
