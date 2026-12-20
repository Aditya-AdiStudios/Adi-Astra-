import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Download,
  FileText,
  AlertCircle,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Check,
  Loader2,
  Maximize2,
  Copy,
} from "lucide-react";
import {
  deriveDocumentTitle,
  exportCleanMarkdown,
  generateAdiDocx,
  generateAdiPdf,
  parseDocumentAst,
  sanitizeFileBaseName,
  triggerFileDownload,
  type BlockNode,
  type DocumentPageSize,
  type InlineNode,
  type ListNode,
  type MathNode,
} from "../lib/documentEngine";

export type ExportFormat = "pdf" | "docx" | "markdown";

export interface DocumentExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialFormat: ExportFormat;
  markdownContent: string;
  initialTitle?: string;
  isDarkMode?: boolean;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function renderMathNodes(nodes: MathNode[], keyPrefix: string): React.ReactNode {
  return nodes.map((node, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (node.type) {
      case "text":
      case "symbol":
        return <React.Fragment key={key}>{node.value}</React.Fragment>;
      case "group":
        return <React.Fragment key={key}>{renderMathNodes(node.children, key)}</React.Fragment>;
      case "sub":
        return (
          <React.Fragment key={key}>
            {renderMathNodes(node.base, `${key}-b`)}
            <sub className="text-[0.75em] leading-none">{renderMathNodes(node.sub, `${key}-s`)}</sub>
          </React.Fragment>
        );
      case "sup":
        return (
          <React.Fragment key={key}>
            {renderMathNodes(node.base, `${key}-b`)}
            <sup className="text-[0.75em] leading-none">{renderMathNodes(node.sup, `${key}-p`)}</sup>
          </React.Fragment>
        );
      case "subsup":
        return (
          <React.Fragment key={key}>
            {renderMathNodes(node.base, `${key}-b`)}
            <sub className="text-[0.75em] leading-none">{renderMathNodes(node.sub, `${key}-s`)}</sub>
            <sup className="text-[0.75em] leading-none">{renderMathNodes(node.sup, `${key}-p`)}</sup>
          </React.Fragment>
        );
      case "frac":
        return (
          <span key={key} className="inline-flex flex-col items-center align-middle mx-0.5 leading-tight text-[0.88em]">
            <span className="border-b border-current px-1 pb-0.5">{renderMathNodes(node.num, `${key}-n`)}</span>
            <span className="px-1 pt-0.5">{renderMathNodes(node.den, `${key}-d`)}</span>
          </span>
        );
      case "sqrt":
        return (
          <span key={key} className="inline-flex items-baseline">
            {node.index ? (
              <sup className="text-[0.65em] mr-0.5">{renderMathNodes(node.index, `${key}-i`)}</sup>
            ) : null}
            <span className="mr-0.5">√</span>
            <span className="border-t border-current px-0.5">{renderMathNodes(node.body, `${key}-r`)}</span>
          </span>
        );
      default:
        return null;
    }
  });
}

function renderInlineNodes(nodes: InlineNode[], keyPrefix: string): React.ReactNode {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case "text":
        return <React.Fragment key={key}>{node.value}</React.Fragment>;
      case "bold":
        return (
          <strong key={key} className="font-semibold text-slate-900">
            {renderInlineNodes(node.children, key)}
          </strong>
        );
      case "italic":
        return (
          <em key={key} className="italic">
            {renderInlineNodes(node.children, key)}
          </em>
        );
      case "boldItalic":
        return (
          <strong key={key} className="font-semibold italic text-slate-900">
            {renderInlineNodes(node.children, key)}
          </strong>
        );
      case "underline":
        return (
          <span key={key} className="underline">
            {renderInlineNodes(node.children, key)}
          </span>
        );
      case "strike":
        return (
          <del key={key} className="line-through text-slate-500">
            {renderInlineNodes(node.children, key)}
          </del>
        );
      case "highlight":
        return (
          <mark key={key} className="bg-yellow-100 text-slate-900 px-0.5 rounded-sm">
            {renderInlineNodes(node.children, key)}
          </mark>
        );
      case "code":
        return (
          <code
            key={key}
            className="font-mono text-[0.86em] bg-slate-100 text-slate-800 px-1 py-0.5 rounded"
          >
            {node.value}
          </code>
        );
      case "link":
        return (
          <a
            key={key}
            href={node.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 underline decoration-blue-300"
          >
            {renderInlineNodes(node.label, key)}
          </a>
        );
      case "math":
        return (
          <span key={key} className="font-serif italic text-slate-900">
            {node.ast.length > 0 ? renderMathNodes(node.ast, key) : node.unicode}
          </span>
        );
      case "lineBreak":
        return <br key={key} />;
      default:
        return null;
    }
  });
}

function renderListNode(list: ListNode, keyPrefix: string): React.ReactNode {
  const Tag = list.ordered ? "ol" : "ul";
  return (
    <Tag
      key={keyPrefix}
      className={`space-y-1.5 my-2 pl-5 ${list.ordered ? "list-decimal" : "list-disc"} marker:text-blue-600 marker:font-medium`}
    >
      {list.items.map((item, idx) => {
        const key = `${keyPrefix}-${idx}`;
        return (
          <li key={key} className="text-[13px] leading-relaxed text-slate-800 pl-1">
            <div>{renderInlineNodes(item.inline, `${key}-in`)}</div>
            {item.subLines.length > 0 && (
              <div className="mt-1 space-y-1 pl-2">
                {item.subLines.map((sub, sIdx) => (
                  <div key={`${key}-sub-${sIdx}`} className="text-[12.5px] leading-relaxed text-slate-700">
                    {renderInlineNodes(sub, `${key}-sub-${sIdx}`)}
                  </div>
                ))}
              </div>
            )}
            {item.children.map((child, cIdx) => renderListNode(child, `${key}-ch-${cIdx}`))}
          </li>
        );
      })}
    </Tag>
  );
}

function renderAstBlocks(blocks: BlockNode[], keyPrefix: string): React.ReactNode {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (block.type) {
      case "title":
        return (
          <h1 key={key} className="text-[20px] font-bold text-[#0B1E5B] mt-3 mb-2 leading-tight">
            {renderInlineNodes(block.inline, key)}
          </h1>
        );
      case "subtitle":
        return (
          <p key={key} className="text-[13.5px] text-slate-600 mb-3 leading-relaxed">
            {renderInlineNodes(block.inline, key)}
          </p>
        );
      case "heading": {
        const cls =
          block.level === 1
            ? "text-[18px] font-bold text-[#0B1E5B] mt-4 mb-2"
            : block.level === 2
              ? "text-[15.5px] font-bold text-[#1D4ED8] mt-3.5 mb-1.5"
              : block.level === 3
                ? "text-[14px] font-semibold text-[#1E3A8A] mt-3 mb-1"
                : "text-[13px] font-semibold text-slate-700 mt-2.5 mb-1";
        return (
          <div key={key} className={`${cls} leading-snug`}>
            {renderInlineNodes(block.inline, key)}
          </div>
        );
      }
      case "paragraph":
        return (
          <p key={key} className="text-[13px] leading-relaxed text-slate-800 my-1.5">
            {renderInlineNodes(block.inline, key)}
          </p>
        );
      case "list":
        return renderListNode(block, key);
      case "table":
        return (
          <div key={key} className="overflow-x-auto my-3 rounded border border-slate-200">
            <table className="w-full border-collapse text-[12px]">
              {block.headers.length > 0 && (
                <thead className="bg-blue-50">
                  <tr>
                    {block.headers.map((cell, ci) => {
                      const align = block.alignments[ci] || "left";
                      return (
                        <th
                          key={`${key}-h-${ci}`}
                          className="border-b border-r last:border-r-0 border-slate-200 px-2.5 py-1.5 font-semibold text-[#0B1E5B]"
                          style={{ textAlign: align }}
                        >
                          {renderInlineNodes(cell, `${key}-h-${ci}`)}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
              )}
              <tbody>
                {block.rows.map((row, ri) => (
                  <tr key={`${key}-r-${ri}`} className={ri % 2 === 1 ? "bg-slate-50" : "bg-white"}>
                    {row.map((cell, ci) => {
                      const align = block.alignments[ci] || "left";
                      return (
                        <td
                          key={`${key}-r-${ri}-c-${ci}`}
                          className="border-b last:border-b-0 border-r last:border-r-0 border-slate-200 px-2.5 py-1.5 text-slate-800 align-top"
                          style={{ textAlign: align }}
                        >
                          {renderInlineNodes(cell, `${key}-r-${ri}-c-${ci}`)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "code":
        return (
          <div key={key} className="my-2.5 rounded border border-slate-200 bg-slate-50 overflow-hidden">
            {block.language && (
              <div className="px-3 py-1 border-b border-slate-200 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                {block.language}
              </div>
            )}
            <pre className="px-3 py-2 text-[11.5px] leading-relaxed font-mono text-slate-900 overflow-x-auto whitespace-pre-wrap break-words">
              {block.lines.join("\n")}
            </pre>
          </div>
        );
      case "blockquote":
        return (
          <blockquote
            key={key}
            className="my-2.5 pl-3 pr-2 py-1.5 border-l-2 border-blue-500 bg-slate-50 text-slate-700 italic text-[12.5px]"
          >
            {renderAstBlocks(block.blocks, key)}
          </blockquote>
        );
      case "mathBlock":
        return (
          <div
            key={key}
            className="my-2.5 px-3 py-2.5 rounded border border-slate-200 bg-slate-50 text-center font-serif italic text-[14px] text-slate-900"
          >
            {block.ast.length > 0 ? renderMathNodes(block.ast, key) : block.unicode}
          </div>
        );
      case "image":
        return (
          <div key={key} className="my-3 text-center">
            <img
              src={block.src}
              alt={block.alt || "Embedded image"}
              className="max-w-full max-h-64 mx-auto rounded border border-slate-200 object-contain"
            />
            {block.alt && <p className="text-[11px] text-slate-500 mt-1 italic">{block.alt}</p>}
          </div>
        );
      case "hr":
        return <hr key={key} className="my-3 border-slate-200" />;
      case "pageBreak":
        return (
          <div key={key} className="my-4 flex items-center gap-2 text-[10px] text-slate-400 uppercase tracking-wider">
            <span className="flex-1 border-t border-dashed border-slate-300" />
            Page Break
            <span className="flex-1 border-t border-dashed border-slate-300" />
          </div>
        );
      default:
        return null;
    }
  });
}

function BrandPaperHeader() {
  return (
    <div className="mb-4 text-center">
      <div
        className="inline-block text-[26px] font-bold tracking-tight leading-tight select-none"
        style={{
          backgroundImage: "linear-gradient(90deg, #0B1E5B 0%, #2563EB 38%, #EC4899 72%, #EAB308 100%)",
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          color: "transparent",
        }}
      >
        Adi AI
      </div>
      <div className="text-[10.5px] font-medium text-black tracking-wide mt-0.5">
        Powered by UI
      </div>
      <div className="h-px bg-slate-200 w-full mt-3" />
    </div>
  );
}

interface PdfCanvasPreviewProps {
  blob: Blob;
  zoom: number;
  currentPage: number;
  onPageCountDetected: (count: number) => void;
  onPageChange: (page: number) => void;
}

function PdfCanvasPreview({
  blob,
  zoom,
  currentPage,
  onPageCountDetected,
  onPageChange,
}: PdfCanvasPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [pageCount, setPageCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());

  useEffect(() => {
    let cancelled = false;
    let loadedDoc: any = null;

    async function loadPdf() {
      setLoading(true);
      setRenderError(null);
      try {
        const pdfjsLib = await import("pdfjs-dist");
        if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;
        }
        const buf = await blob.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
        loadedDoc = await loadingTask.promise;
        if (cancelled) {
          loadedDoc.destroy?.();
          return;
        }
        setPdfDoc(loadedDoc);
        setPageCount(loadedDoc.numPages);
        onPageCountDetected(loadedDoc.numPages);
      } catch (err: any) {
        if (!cancelled) {
          setRenderError(err?.message || "Unable to render PDF preview canvas.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadPdf();
    return () => {
      cancelled = true;
      loadedDoc?.destroy?.();
    };
  }, [blob, onPageCountDetected]);

  useEffect(() => {
    if (!pdfDoc || pageCount === 0) return;
    let cancelled = false;
    const renderTasks: any[] = [];

    async function renderPages() {
      const containerWidth = containerRef.current?.clientWidth || 680;
      const targetMaxWidth = Math.max(260, Math.min(containerWidth - 28, 760));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      for (let p = 1; p <= pageCount; p++) {
        if (cancelled) break;
        const canvas = canvasRefs.current.get(p);
        if (!canvas) continue;

        try {
          const page = await pdfDoc.getPage(p);
          if (cancelled) break;
          const baseViewport = page.getViewport({ scale: 1 });
          const fitScale = targetMaxWidth / baseViewport.width;
          const finalScale = fitScale * zoom;
          const viewport = page.getViewport({ scale: finalScale * dpr });

          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${Math.floor(baseViewport.width * finalScale)}px`;
          canvas.style.height = `${Math.floor(baseViewport.height * finalScale)}px`;

          const ctx = canvas.getContext("2d");
          if (!ctx) continue;

          const task = page.render({ canvasContext: ctx, viewport, canvas });
          renderTasks.push(task);
          await task.promise;
        } catch (err: any) {
          if (err?.name !== "RenderingCancelledException" && !cancelled) {
            setRenderError(err?.message || "Failed while painting PDF page.");
          }
        }
      }
    }

    renderPages();
    return () => {
      cancelled = true;
      renderTasks.forEach((t) => {
        try {
          t.cancel?.();
        } catch {
          // ignore
        }
      });
    };
  }, [pdfDoc, pageCount, zoom]);

  useEffect(() => {
    const canvas = canvasRefs.current.get(currentPage);
    if (canvas && pageCount > 1) {
      canvas.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [currentPage, pageCount]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3 text-sm opacity-75">
        <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
        <span>Rendering exact PDF pages...</span>
      </div>
    );
  }

  if (renderError) {
    return (
      <div className="flex flex-col items-center justify-center py-12 px-6 text-center gap-2">
        <AlertCircle className="w-7 h-7 text-amber-500" />
        <p className="text-sm font-medium">Live page preview unavailable</p>
        <p className="text-xs opacity-70 max-w-sm">
          Your PDF file is already built and validated — you can download it directly below. ({renderError})
        </p>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex flex-col items-center gap-5 py-4 px-2">
      {Array.from({ length: pageCount }, (_, i) => i + 1).map((pageNum) => (
        <div
          key={pageNum}
          className="flex flex-col items-center gap-1.5"
          onClick={() => onPageChange(pageNum)}
        >
          <canvas
            ref={(el) => {
              if (el) canvasRefs.current.set(pageNum, el);
              else canvasRefs.current.delete(pageNum);
            }}
            className="bg-white rounded-sm shadow-[0_6px_24px_rgba(15,23,42,0.16)] border border-slate-200/80 block"
          />
          <span className="text-[11px] opacity-60 tabular-nums">
            Page {pageNum} of {pageCount}
          </span>
        </div>
      ))}
    </div>
  );
}

export const DocumentExportModal: React.FC<DocumentExportModalProps> = ({
  isOpen,
  onClose,
  initialFormat,
  markdownContent,
  initialTitle,
  isDarkMode = true,
}) => {
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [pageSize, setPageSize] = useState<DocumentPageSize>("a4");
  const [title, setTitle] = useState<string>(() =>
    deriveDocumentTitle(markdownContent, initialTitle) || "Adi AI Document"
  );
  const [mdView, setMdView] = useState<"formatted" | "raw">("formatted");

  // Generation state
  const [status, setStatus] = useState<"idle" | "generating" | "ready" | "error">("idle");
  const [progress, setProgress] = useState<number>(0);
  const [stage, setStage] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [attemptKey, setAttemptKey] = useState<number>(0);

  // Ready output artifacts
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState<number>(0);
  const [docxBlob, setDocxBlob] = useState<Blob | null>(null);
  const [outputFilename, setOutputFilename] = useState<string>("");
  const [outputSize, setOutputSize] = useState<number>(0);

  // PDF viewer controls
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1);
  const [copiedMd, setCopiedMd] = useState<boolean>(false);
  const [downloadedFlash, setDownloadedFlash] = useState<boolean>(false);

  // Sync format & title when modal re-opens
  useEffect(() => {
    if (isOpen) {
      setFormat(initialFormat);
      setTitle(deriveDocumentTitle(markdownContent, initialTitle) || "Adi AI Document");
      setCurrentPage(1);
      setZoom(1);
      setDownloadedFlash(false);
    }
  }, [isOpen, initialFormat, markdownContent, initialTitle]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const cleanMarkdown = useMemo(
    () => exportCleanMarkdown(markdownContent, title.trim() || undefined),
    [markdownContent, title]
  );

  const previewAst = useMemo(
    () => parseDocumentAst(markdownContent, title.trim() || undefined),
    [markdownContent, title]
  );

  // Debounced real artifact generation whenever format, title, pageSize, or retry changes
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const cleanTitle = title.trim() || "Adi AI Document";
    const baseName = sanitizeFileBaseName(cleanTitle);

    setStatus("generating");
    setErrorMsg(null);
    setProgress(12);
    setStage(
      format === "pdf"
        ? "Parsing document..."
        : format === "docx"
          ? "Building Word structure..."
          : "Cleaning Markdown..."
    );

    const timer = window.setTimeout(async () => {
      try {
        if (format === "pdf") {
          setDocxBlob(null);
          const result = await generateAdiPdf(markdownContent, {
            title: cleanTitle,
            pageSize,
            onProgress: (pct, msg) => {
              if (!cancelled) {
                setProgress(pct);
                setStage(msg);
              }
            },
          });
          if (cancelled) return;
          setPdfBlob(result.blob);
          setPdfPageCount(result.pageCount);
          setCurrentPage(1);
          setOutputFilename(result.filename);
          setOutputSize(result.size);
          setProgress(100);
          setStage("Ready to download");
          setStatus("ready");
        } else if (format === "docx") {
          setPdfBlob(null);
          setPdfPageCount(0);
          const result = await generateAdiDocx(markdownContent, {
            title: cleanTitle,
            pageSize,
            onProgress: (pct, msg) => {
              if (!cancelled) {
                setProgress(pct);
                setStage(msg);
              }
            },
          });
          if (cancelled) return;
          setDocxBlob(result.blob);
          setOutputFilename(result.filename);
          setOutputSize(result.size);
          setProgress(100);
          setStage("Ready to download");
          setStatus("ready");
        } else {
          setPdfBlob(null);
          setDocxBlob(null);
          setPdfPageCount(0);
          const mdBlob = new Blob([cleanMarkdown], { type: "text/markdown;charset=utf-8" });
          if (cancelled) return;
          setOutputFilename(`${baseName}.md`);
          setOutputSize(mdBlob.size);
          setProgress(100);
          setStage("Ready to download");
          setStatus("ready");
        }
      } catch (err: any) {
        if (!cancelled) {
          setStatus("error");
          setErrorMsg(err?.message || "Document generation failed. Please try again.");
          setStage("Generation failed");
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, format, pageSize, title, markdownContent, cleanMarkdown, attemptKey]);

  const handleDownload = useCallback(() => {
    if (status !== "ready") return;
    if (format === "pdf" && pdfBlob) {
      triggerFileDownload(pdfBlob, outputFilename || "Adi-AI-Document.pdf");
    } else if (format === "docx" && docxBlob) {
      triggerFileDownload(docxBlob, outputFilename || "Adi-AI-Document.docx");
    } else if (format === "markdown") {
      const mdBlob = new Blob([cleanMarkdown], { type: "text/markdown;charset=utf-8" });
      triggerFileDownload(mdBlob, outputFilename || "Adi-AI-Document.md");
    } else {
      return;
    }
    setDownloadedFlash(true);
    window.setTimeout(() => setDownloadedFlash(false), 2200);
  }, [status, format, pdfBlob, docxBlob, cleanMarkdown, outputFilename]);

  const handleCopyMarkdown = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(cleanMarkdown);
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  }, [cleanMarkdown]);

  if (!isOpen || typeof document === "undefined") return null;

  const surfaceCls = isDarkMode
    ? "bg-[#111318] text-slate-100 border-white/10"
    : "bg-white text-slate-900 border-slate-200";
  const subtleSurfaceCls = isDarkMode
    ? "bg-[#0B0D12] border-white/10"
    : "bg-slate-100 border-slate-200";
  const mutedTextCls = isDarkMode ? "text-slate-400" : "text-slate-500";
  const inputCls = isDarkMode
    ? "bg-white/5 border-white/10 text-slate-100 placeholder:text-slate-500 focus:border-blue-500"
    : "bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-blue-500";

  const tabs: Array<{ id: ExportFormat; label: string; shortLabel: string }> = [
    { id: "pdf", label: "PDF", shortLabel: "PDF" },
    { id: "docx", label: "Word (.docx)", shortLabel: ".docx" },
    { id: "markdown", label: "Markdown (.md)", shortLabel: ".md" },
  ];

  const metaParts: string[] = [];
  if (status === "ready") {
    metaParts.push(formatBytes(outputSize));
    if (format === "pdf" && pdfPageCount > 0) {
      metaParts.push(`${pdfPageCount} ${pdfPageCount === 1 ? "page" : "pages"}`);
    }
    if (format !== "markdown") {
      metaParts.push(pageSize === "a4" ? "A4" : "Letter");
    }
    metaParts.push("Validated");
  } else if (status === "generating") {
    metaParts.push(stage || "Generating...");
  } else if (status === "error") {
    metaParts.push("Failed");
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Export Document"
    >
      <div
        className={`w-full sm:max-w-4xl h-[94dvh] sm:h-[88vh] flex flex-col sm:rounded-2xl border shadow-2xl overflow-hidden ${surfaceCls}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-inherit shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-5 h-5 text-blue-500 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold tracking-tight truncate">
                Export Document
              </h2>
              <p className={`text-[12px] truncate ${mutedTextCls}`}>
                {metaParts.join(" · ") || "Adi AI Document Engine"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
              isDarkMode ? "hover:bg-white/10 text-slate-300" : "hover:bg-slate-100 text-slate-600"
            }`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Controls Bar */}
        <div className="flex flex-col gap-3 px-4 sm:px-5 py-3 border-b border-inherit shrink-0">
          {/* Format Tabs + Page Size */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div
              className={`inline-flex p-1 rounded-xl border ${
                isDarkMode ? "bg-white/5 border-white/10" : "bg-slate-100 border-slate-200"
              }`}
              role="tablist"
              aria-label="Document format"
            >
              {tabs.map((tab) => {
                const active = format === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFormat(tab.id)}
                    className={`min-h-[36px] px-3 sm:px-4 rounded-lg text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-blue-600 text-white shadow-sm"
                        : isDarkMode
                          ? "text-slate-300 hover:text-white hover:bg-white/5"
                          : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                    }`}
                  >
                    <span className="hidden sm:inline">{tab.label}</span>
                    <span className="sm:hidden">{tab.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {format !== "markdown" ? (
              <div className="flex items-center gap-1.5 text-[12px]">
                <span className={mutedTextCls}>Page:</span>
                {(["a4", "letter"] as DocumentPageSize[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setPageSize(sz)}
                    className={`min-h-[34px] px-2.5 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer ${
                      pageSize === sz
                        ? "border-blue-500 text-blue-500 bg-blue-500/10"
                        : isDarkMode
                          ? "border-white/10 text-slate-300 hover:bg-white/5"
                          : "border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {sz === "a4" ? "A4" : "Letter"}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-[12px]">
                {(["formatted", "raw"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setMdView(mode)}
                    className={`min-h-[34px] px-2.5 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer ${
                      mdView === mode
                        ? "border-blue-500 text-blue-500 bg-blue-500/10"
                        : isDarkMode
                          ? "border-white/10 text-slate-300 hover:bg-white/5"
                          : "border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {mode === "formatted" ? "Formatted" : "Raw .md"}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Editable Title + PDF Viewer Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <label className="flex-1 flex items-center gap-2 min-w-0">
              <span className={`text-[12px] font-medium shrink-0 ${mutedTextCls}`}>Title</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Document title"
                className={`w-full min-h-[38px] px-3 rounded-lg border text-[13px] outline-none transition-colors ${inputCls}`}
              />
            </label>

            {format === "pdf" && status === "ready" && pdfPageCount > 0 && (
              <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0">
                <div className={`flex items-center gap-0.5 rounded-lg border px-1 ${isDarkMode ? "border-white/10" : "border-slate-200"}`}>
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage <= 1}
                    aria-label="Previous page"
                    className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded hover:bg-blue-500/10 disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-1.5 text-[12px] tabular-nums">
                    {currentPage} / {pdfPageCount}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.min(pdfPageCount, p + 1))}
                    disabled={currentPage >= pdfPageCount}
                    aria-label="Next page"
                    className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded hover:bg-blue-500/10 disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className={`flex items-center gap-0.5 rounded-lg border px-1 ${isDarkMode ? "border-white/10" : "border-slate-200"}`}>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.15).toFixed(2))))}
                    aria-label="Zoom out"
                    className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded hover:bg-blue-500/10 cursor-pointer"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    title="Reset zoom to fit"
                    className="min-h-[32px] px-1.5 text-[11px] tabular-nums hover:bg-blue-500/10 rounded cursor-pointer flex items-center gap-1"
                  >
                    {zoom === 1 ? <Maximize2 className="w-3 h-3" /> : `${Math.round(zoom * 100)}%`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(1.85, Number((z + 0.15).toFixed(2))))}
                    aria-label="Zoom in"
                    className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded hover:bg-blue-500/10 cursor-pointer"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Progress Bar while generating */}
          {status === "generating" && (
            <div className="space-y-1">
              <div className={`h-1 w-full rounded-full overflow-hidden ${isDarkMode ? "bg-white/10" : "bg-slate-200"}`}>
                <div
                  className="h-full bg-blue-600 transition-all duration-200 ease-out"
                  style={{ width: `${Math.max(8, Math.min(100, progress))}%` }}
                />
              </div>
              <div className={`flex items-center justify-between text-[11px] ${mutedTextCls}`}>
                <span>{stage || "Preparing document..."}</span>
                <span className="tabular-nums">{progress}%</span>
              </div>
            </div>
          )}
        </div>

        {/* Preview Canvas */}
        <div className={`flex-1 min-h-0 overflow-y-auto ${subtleSurfaceCls}`}>
          {status === "error" ? (
            <div className="flex flex-col items-center justify-center h-full px-6 py-12 text-center gap-3">
              <AlertCircle className="w-9 h-9 text-red-500" />
              <div className="space-y-1">
                <p className="text-sm font-semibold">Could not generate {format.toUpperCase()} file</p>
                <p className={`text-xs max-w-md ${mutedTextCls}`}>{errorMsg}</p>
              </div>
              <button
                type="button"
                onClick={() => setAttemptKey((k) => k + 1)}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium cursor-pointer transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                Retry Generation
              </button>
            </div>
          ) : format === "pdf" ? (
            pdfBlob && status === "ready" ? (
              <PdfCanvasPreview
                blob={pdfBlob}
                zoom={zoom}
                currentPage={currentPage}
                onPageCountDetected={(count) => setPdfPageCount(count)}
                onPageChange={(p) => setCurrentPage(p)}
              />
            ) : (
              <div className="flex flex-col items-center justify-center h-full gap-3 py-16">
                <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
                <p className={`text-sm ${mutedTextCls}`}>{stage || "Generating PDF..."}</p>
              </div>
            )
          ) : format === "docx" ? (
            <div className="py-5 px-3 sm:px-6 flex justify-center">
              <div
                className={`w-full ${
                  pageSize === "a4" ? "max-w-[710px]" : "max-w-[740px]"
                } bg-white text-slate-900 rounded-sm shadow-[0_6px_24px_rgba(15,23,42,0.16)] border border-slate-200 px-6 sm:px-11 py-8 sm:py-10 min-h-[540px] flex flex-col`}
              >
                <BrandPaperHeader />
                <div className="flex-1">{renderAstBlocks(previewAst.blocks, "docx-prev")}</div>
                <div className="mt-8 pt-3 border-t border-slate-100 text-center text-[10.5px] text-slate-400">
                  Page 1 of 1 (exact pagination applied in Word)
                </div>
              </div>
            </div>
          ) : mdView === "raw" ? (
            <div className="p-4 sm:p-6">
              <pre
                className={`w-full rounded-xl border p-4 text-[12px] leading-relaxed font-mono whitespace-pre-wrap break-words overflow-x-auto ${
                  isDarkMode
                    ? "bg-[#151821] border-white/10 text-slate-200"
                    : "bg-white border-slate-200 text-slate-800"
                }`}
              >
                {cleanMarkdown}
              </pre>
            </div>
          ) : (
            <div className="py-5 px-3 sm:px-6 flex justify-center">
              <div className="w-full max-w-[710px] bg-white text-slate-900 rounded-sm shadow-[0_6px_24px_rgba(15,23,42,0.14)] border border-slate-200 px-6 sm:px-10 py-8">
                <BrandPaperHeader />
                {renderAstBlocks(previewAst.blocks, "md-prev")}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-t border-inherit shrink-0">
          <div className={`text-[12px] truncate hidden sm:block ${mutedTextCls}`}>
            {outputFilename || `${sanitizeFileBaseName(title)}.${format === "markdown" ? "md" : format}`}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            {format === "markdown" && (
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className={`min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 rounded-xl border text-[13px] font-medium transition-colors cursor-pointer ${
                  isDarkMode
                    ? "border-white/15 text-slate-200 hover:bg-white/10"
                    : "border-slate-300 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {copiedMd ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                <span>{copiedMd ? "Copied" : "Copy"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleDownload}
              disabled={status !== "ready"}
              className="flex-1 sm:flex-none min-h-[44px] inline-flex items-center justify-center gap-2 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-600/45 disabled:cursor-not-allowed text-white text-[13.5px] font-semibold transition-colors cursor-pointer"
            >
              {status === "generating" ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Preparing...</span>
                </>
              ) : downloadedFlash ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Downloaded</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>
                    {format === "pdf"
                      ? "Download PDF"
                      : format === "docx"
                        ? "Download Word (.docx)"
                        : "Download Markdown (.md)"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default DocumentExportModal;
