"use client";

import React, { useMemo, useRef, useState } from "react";
import { buildMindMap } from "@/lib/lesson/mindmap";

/**
 * 🗺️ Mind Map (P2) — خريطة مفاهيم تفاعلية مبنية من `outline` (بدون AI وبدون مكتبات).
 * SVG: الجذر = موضوع الدرس، الأقسام عقد على دائرة (ضغطة ⇒ قفز للقسم في الشرح)،
 * الأوراق = مصطلحات عريضة. تكبير/تصغير بأزرار + تحريك بالسحب.
 */

const ZOOM_STEP = 0.2;
const ZOOM_MIN = 0.6;
const ZOOM_MAX = 2.4;

export default function MindMapView({ topic, markdown }: { topic: string; markdown: string | null }) {
  const map = useMemo(() => buildMindMap(topic, markdown), [topic, markdown]);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  if (map.nodes.length === 0) return null;

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    dragRef.current = { startX: e.clientX, startY: e.clientY, baseX: pan.x, baseY: pan.y };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    setPan({ x: drag.baseX + (e.clientX - drag.startX), y: drag.baseY + (e.clientY - drag.startY) });
  };
  const endDrag = () => {
    dragRef.current = null;
    setDragging(false);
  };

  const openSection = (sectionId: string) => {
    // القفز لنفس معرّف العناوين في الشرح (sec-…) — نفس آلية الـ Navigator.
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="eyebrow eyebrow-flush mb-0">🗺️ خريطة المفاهيم</p>
        <span className="text-[10.5px] text-ink-soft">اضغط قسم للانتقال إليه · اسحب للتحريك</span>
        <div className="flex items-center gap-1 ms-auto">
          <button
            onClick={() => setZoom((z) => Math.max(ZOOM_MIN, Math.round((z - ZOOM_STEP) * 10) / 10))}
            className="btn btn-quiet text-[11px] px-2 py-1"
            aria-label="تصغير"
          >
            −
          </button>
          <span className="mono text-[10.5px] text-ink-soft w-9 text-center">{Math.round(zoom * 100)}%</span>
          <button
            onClick={() => setZoom((z) => Math.min(ZOOM_MAX, Math.round((z + ZOOM_STEP) * 10) / 10))}
            className="btn btn-quiet text-[11px] px-2 py-1"
            aria-label="تكبير"
          >
            +
          </button>
          <button
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="btn btn-quiet text-[10.5px] px-2 py-1"
          >
            إعادة
          </button>
        </div>
      </div>
      <div className="rounded-[var(--r-sm)] border border-rule bg-paper-2 overflow-hidden">
        <svg
          viewBox={`0 0 ${map.width} ${map.height}`}
          role="img"
          aria-label={`خريطة مفاهيم درس ${topic}`}
          className={`w-full h-auto touch-pan-y ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerLeave={endDrag}
        >
          {/* تكبير/تحريك حول مركز الـ viewBox (zoom عن المركز = translate/scale/translate) */}
          <g transform={`translate(${pan.x + map.width / 2} ${pan.y + map.height / 2}) scale(${zoom}) translate(${-(map.width / 2)} ${-(map.height / 2)})`}>
            {/* خطوط الجذر → الأقسام */}
            {map.nodes.map((node) => (
              <line
                key={`line-${node.id}`}
                x1={map.root.x}
                y1={map.root.y}
                x2={node.x}
                y2={node.y}
                stroke="var(--rule-strong, #999)"
                strokeWidth={1.5}
              />
            ))}
            {/* خطوط القسم → أوراقه */}
            {map.nodes.map((node) =>
              node.leaves.map((leaf, li) => (
                <line
                  key={`leaf-line-${node.id}-${li}`}
                  x1={node.x}
                  y1={node.y}
                  x2={leaf.x}
                  y2={leaf.y}
                  stroke="var(--rule, #bbb)"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
              ))
            )}
            {/* الجذر */}
            <circle cx={map.root.x} cy={map.root.y} r={34} fill="var(--ink, #222)" />
            <text
              x={map.root.x}
              y={map.root.y - 4}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="var(--paper-2, #fff)"
              fontSize={11}
              fontWeight={700}
            >
              {map.root.label.slice(0, 14)}
            </text>
            <text x={map.root.x} y={map.root.y + 12} textAnchor="middle" fill="var(--paper-2, #fff)" fontSize={8}>
              الدرس
            </text>
            {/* الأقسام */}
            {map.nodes.map((node) => (
              <g key={node.id} onClick={() => openSection(node.id)} className="cursor-pointer">
                <title>{node.heading}</title>
                <circle cx={node.x} cy={node.y} r={26} fill="var(--paper, #fff)" stroke="var(--ink, #222)" strokeWidth={1.5} />
                <text
                  x={node.x}
                  y={node.y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="var(--ink, #222)"
                  fontSize={9}
                  fontWeight={700}
                >
                  {node.label.length > 12 ? `${node.label.slice(0, 11)}…` : node.label}
                </text>
              </g>
            ))}
            {/* الأوراق (مصطلحات) */}
            {map.nodes.map((node) =>
              node.leaves.map((leaf, li) => (
                <g key={`leaf-${node.id}-${li}`}>
                  <circle cx={leaf.x} cy={leaf.y} r={16} fill="var(--paper-3, #eee)" stroke="var(--rule, #bbb)" strokeWidth={1} />
                  <text x={leaf.x} y={leaf.y} textAnchor="middle" dominantBaseline="middle" fill="var(--ink-soft, #555)" fontSize={7}>
                    {leaf.label.length > 8 ? `${leaf.label.slice(0, 7)}…` : leaf.label}
                  </text>
                </g>
              ))
            )}
          </g>
        </svg>
      </div>
    </div>
  );
}
