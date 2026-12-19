"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Eraser,
  Eye,
  Highlighter,
  Loader2,
  NotebookPen,
  PenTool,
  RotateCcw,
  Sparkles,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { NotebookMindMapView } from "./NotebookMindMapView";

type BoardMode = "edit" | "preview" | "draw" | "mindmap";
type DrawTool = "pen" | "highlighter" | "eraser";

const PEN_COLORS = [
  { id: "ink", value: "#1e293b", label: "أسود" },
  { id: "blue", value: "#2563eb", label: "أزرق" },
  { id: "red", value: "#dc2626", label: "أحمر" },
  { id: "green", value: "#16a34a", label: "أخضر" },
  { id: "amber", value: "#d97706", label: "برتقالي" },
] as const;

function renderSimpleBoardMarkdown(text: string) {
  const lines = text.split("\n");
  return lines.map((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return <div key={idx} className="h-2" />;
    if (line.startsWith("### ")) {
      return (
        <h4 key={idx} className="m-0 mt-3 text-sm font-black text-ink">
          {formatInlineBold(line.slice(4))}
        </h4>
      );
    }
    if (line.startsWith("## ")) {
      return (
        <h3 key={idx} className="m-0 mt-4 border-b border-rule pb-1 text-base font-black text-ink">
          {formatInlineBold(line.slice(3))}
        </h3>
      );
    }
    if (line.startsWith("# ")) {
      return (
        <h2 key={idx} className="m-0 mt-2 text-lg font-black text-ink">
          {formatInlineBold(line.slice(2))}
        </h2>
      );
    }
    if (/^[-*•]\s+/.test(line)) {
      return (
        <li key={idx} className="ms-4 list-disc text-sm leading-relaxed text-ink">
          {formatInlineBold(line.replace(/^[-*•]\s+/, ""))}
        </li>
      );
    }
    if (/^\d+[.)]\s+/.test(line)) {
      return (
        <p key={idx} className="m-0 text-sm leading-relaxed text-ink font-medium">
          {formatInlineBold(line)}
        </p>
      );
    }
    return (
      <p key={idx} className="m-0 text-sm leading-relaxed text-ink">
        {formatInlineBold(line)}
      </p>
    );
  });
}

function formatInlineBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-black text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

export function NotebookBoardPanel({
  title,
  text,
  onChangeText,
  drawingKey,
  writing,
  onAiWrite,
  onSaveAsNote,
  onClose,
}: {
  title: string;
  text: string;
  onChangeText: (next: string) => void;
  drawingKey: string;
  writing: boolean;
  onAiWrite: (focusTopic?: string) => void;
  onSaveAsNote?: (content: string) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<BoardMode>(text.trim() ? "preview" : "edit");
  const [focusTopic, setFocusTopic] = useState("");
  const [copied, setCopied] = useState(false);

  // حالة الرسم الحر على الـ Canvas
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [drawTool, setDrawTool] = useState<DrawTool>("pen");
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[0].value);
  const [strokeWidth, setStrokeWidth] = useState<number>(3);
  const [undoStack, setUndoStack] = useState<string[]>([]);

  // تحميل الرسم المحفوظ للدفتر عند فتح تبويب الرسم أو تغيير الدفتر
  useEffect(() => {
    if (mode !== "draw") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    try {
      const saved = window.localStorage.getItem(drawingKey);
      if (saved) {
        const img = new Image();
        img.onload = () => {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        };
        img.src = saved;
      }
    } catch {
      // التخزين مقفول
    }
  }, [mode, drawingKey]);

  const persistDrawing = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      window.localStorage.setItem(drawingKey, canvas.toDataURL("image/png"));
    } catch {
      // التخزين ممتلئ أو مقفول
    }
  };

  const pushUndoSnapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const snap = canvas.toDataURL("image/png");
      setUndoStack((prev) => [...prev.slice(-12), snap]);
    } catch {
      // best-effort
    }
  };

  const canvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    pushUndoSnapshot();
    drawingRef.current = true;
    lastPointRef.current = canvasPoint(e);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !lastPointRef.current) return;

    const pt = canvasPoint(e);
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (drawTool === "eraser") {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(12, strokeWidth * 4);
      ctx.globalAlpha = 1;
    } else if (drawTool === "highlighter") {
      ctx.strokeStyle = penColor;
      ctx.lineWidth = Math.max(14, strokeWidth * 5);
      ctx.globalAlpha = 0.28;
    } else {
      ctx.strokeStyle = penColor;
      ctx.lineWidth = strokeWidth;
      ctx.globalAlpha = 1;
    }
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();
    lastPointRef.current = pt;
  };

  const onPointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPointRef.current = null;
    persistDrawing();
  };

  const handleUndo = () => {
    const prevSnap = undoStack[undoStack.length - 1];
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!prevSnap || !canvas || !ctx) return;
    setUndoStack((prev) => prev.slice(0, -1));
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      persistDrawing();
    };
    img.src = prevSnap;
  };

  const handleClearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    pushUndoSnapshot();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    try {
      window.localStorage.removeItem(drawingKey);
    } catch {
      // best-effort
    }
  };

  const handleDownloadCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = `magicly-board-${title.replace(/\s+/g, "-")}.png`;
    link.click();
  };

  const handleCopyText = async () => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // الحافظة مقفولة
    }
  };

  const handleDownloadMd = () => {
    if (!text.trim()) return;
    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `magicly-board-${title.replace(/\s+/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const modeTabs: Array<{ id: BoardMode; label: string; Icon: typeof Type }> = [
    { id: "preview", label: "عرض", Icon: Eye },
    { id: "edit", label: "كتابة", Icon: Type },
    { id: "draw", label: "رسم حر", Icon: PenTool },
    { id: "mindmap", label: "خريطة", Icon: Sparkles },
  ];

  return (
    <div className="sheet-card overflow-hidden" aria-label="سبورة الدفتر التفاعلية">
      {/* الهيدر */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-paper-3/50 px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <p className="eyebrow eyebrow-flush m-0 truncate">🖊️ سبورة {title}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {modeTabs.map(({ id, label, Icon }) => {
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                  active
                    ? "border-transparent bg-ink text-paper-2"
                    : "border-rule bg-paper text-ink-soft hover:bg-paper-2 hover:text-ink"
                }`}
              >
                <Icon size={12} aria-hidden />
                {label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onClose}
            className="btn btn-quiet px-2 py-1 text-xs"
            aria-label="إقفال السبورة"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* شريط أوامر الذكاء الاصطناعي للسبورة */}
      <div className="flex flex-wrap items-center gap-2 border-b border-rule bg-paper px-4 py-2">
        <input
          value={focusTopic}
          onChange={(e) => setFocusTopic(e.target.value)}
          placeholder="موضوع محدد للسبورة (اختياري)… مثال: قوانين نيوتن"
          className="min-w-0 flex-1 rounded-lg border border-rule bg-paper-3/40 px-2.5 py-1.5 text-xs text-ink outline-none focus:border-rule-strong"
        />
        <button
          type="button"
          onClick={() => {
            onAiWrite(focusTopic.trim() || undefined);
            setMode("preview");
          }}
          disabled={writing}
          className="btn btn-marker inline-flex items-center gap-1.5 text-xs shrink-0"
        >
          {writing ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Sparkles size={13} aria-hidden />}
          {writing ? "بيكتب على السبورة…" : "اكتبها الموديل"}
        </button>
      </div>

      {/* جسم السبورة */}
      <div className="p-4">
        {mode === "edit" ? (
          <textarea
            value={text}
            onChange={(e) => onChangeText(e.target.value)}
            rows={10}
            placeholder="اكتب ملاحظاتك أو استخدم ## للعناوين و **نص** للتأكيد… أو دوس «اكتبها الموديل»."
            aria-label="محتوى سبورة الدفتر"
            className="field w-full text-sm leading-relaxed"
          />
        ) : mode === "preview" ? (
          text.trim() ? (
            <div className="max-h-96 overflow-y-auto rounded-xl border border-rule bg-paper p-4 space-y-1.5">
              {renderSimpleBoardMarkdown(text)}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-rule bg-paper-3/30 px-4 py-8 text-center space-y-2">
              <p className="m-0 text-xs font-bold text-ink-soft">
                السبورة فاضية دلوقتي — ابدأ بالكتابة أو خلي الموديل يشرحلك الدفتر عليها.
              </p>
              <button
                type="button"
                onClick={() => setMode("edit")}
                className="btn btn-quiet text-xs"
              >
                ابدأ الكتابة
              </button>
            </div>
          )
        ) : mode === "mindmap" ? (
          text.trim() ? (
            <NotebookMindMapView title={title} markdown={text} />
          ) : (
            <p className="m-0 py-8 text-center text-xs text-ink-soft">
              اكتب عناوين `##` على السبورة أو خلّي الموديل يكتبها الأول عشان تترسم كخريطة ذهنية.
            </p>
          )
        ) : (
          <div className="space-y-2">
            {/* أدوات الرسم */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rule bg-paper-3/40 p-2">
              <button
                type="button"
                onClick={() => setDrawTool("pen")}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold ${
                  drawTool === "pen" ? "border-transparent bg-ink text-paper-2" : "border-rule bg-paper text-ink"
                }`}
              >
                <PenTool size={12} /> قلم
              </button>
              <button
                type="button"
                onClick={() => setDrawTool("highlighter")}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold ${
                  drawTool === "highlighter" ? "border-transparent bg-ink text-paper-2" : "border-rule bg-paper text-ink"
                }`}
              >
                <Highlighter size={12} /> ماركر
              </button>
              <button
                type="button"
                onClick={() => setDrawTool("eraser")}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold ${
                  drawTool === "eraser" ? "border-transparent bg-ink text-paper-2" : "border-rule bg-paper text-ink"
                }`}
              >
                <Eraser size={12} /> أستيكة
              </button>

              <span className="h-4 w-px bg-rule" aria-hidden />

              <div className="flex items-center gap-1">
                {PEN_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={`لون ${c.label}`}
                    onClick={() => {
                      setPenColor(c.value);
                      if (drawTool === "eraser") setDrawTool("pen");
                    }}
                    className={`h-5 w-5 rounded-full border-2 transition ${
                      penColor === c.value && drawTool !== "eraser" ? "scale-110 border-ink" : "border-transparent"
                    }`}
                    style={{ backgroundColor: c.value }}
                  />
                ))}
              </div>

              <label className="flex items-center gap-1 text-[10px] font-bold text-ink-soft">
                السمك
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={strokeWidth}
                  onChange={(e) => setStrokeWidth(Number(e.target.value))}
                  className="w-16 accent-[var(--accent)]"
                />
              </label>

              <div className="ms-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoStack.length === 0}
                  className="btn btn-quiet px-2 py-1 text-[11px] inline-flex items-center gap-1 disabled:opacity-40"
                >
                  <RotateCcw size={12} /> تراجع
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCanvas}
                  className="btn btn-quiet px-2 py-1 text-[11px] inline-flex items-center gap-1"
                >
                  <Download size={12} /> PNG
                </button>
                <button
                  type="button"
                  onClick={handleClearCanvas}
                  className="btn btn-quiet px-2 py-1 text-[11px] text-redpen inline-flex items-center gap-1"
                >
                  <Trash2 size={12} /> مسح الرسم
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-rule bg-white">
              <canvas
                ref={canvasRef}
                width={960}
                height={420}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                className="block w-full h-[300px] sm:h-[340px] touch-none cursor-crosshair bg-white"
              />
            </div>
          </div>
        )}
      </div>

      {/* الفوتر */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule bg-paper-3/30 px-4 py-2">
        <p className="m-0 text-[10px] text-ink-soft">
          بتتحفظ تلقائيًا لكل دفتر (نص + رسم). شرح الموديل: 1 كريدت.
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {text.trim() ? (
            <>
              <button
                type="button"
                onClick={() => void handleCopyText()}
                className="btn btn-quiet text-[11px] inline-flex items-center gap-1"
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
                {copied ? "اتنسخ" : "نسخ"}
              </button>
              <button
                type="button"
                onClick={handleDownloadMd}
                className="btn btn-quiet text-[11px] inline-flex items-center gap-1"
              >
                <Download size={12} /> .md
              </button>
              {onSaveAsNote ? (
                <button
                  type="button"
                  onClick={() => onSaveAsNote(text)}
                  className="btn btn-quiet text-[11px] inline-flex items-center gap-1"
                >
                  <NotebookPen size={12} /> احفظ كملاحظة
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onChangeText("")}
                className="btn btn-quiet text-[11px] text-redpen"
              >
                مسح النص
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
