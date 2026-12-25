"use client";

import { useMemo, useState } from "react";
import { buildMindMap } from "@/lib/lesson/mindmap";

export function NotebookMindMapView({
  title,
  markdown,
}: {
  title: string;
  markdown: string;
}) {
  const [view, setView] = useState<"map" | "text">("map");
  const map = useMemo(
    () => buildMindMap(title.replace(/^🗺️\s*/, "").trim() || "خريطة الدفتر", markdown),
    [title, markdown],
  );

  const hasNodes = map.nodes.length > 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setView("map")}
          disabled={!hasNodes}
          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
            view === "map" && hasNodes
              ? "border-transparent bg-ink text-paper-2"
              : "border-rule bg-paper text-ink-soft hover:bg-paper-3"
          } disabled:opacity-40`}
        >
          الخريطة
        </button>
        <button
          type="button"
          onClick={() => setView("text")}
          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
            view === "text" || !hasNodes
              ? "border-transparent bg-ink text-paper-2"
              : "border-rule bg-paper text-ink-soft hover:bg-paper-3"
          }`}
        >
          النص
        </button>
      </div>

      {view === "map" && hasNodes ? (
        <div className="overflow-x-auto rounded-xl border border-rule bg-paper p-2">
          <svg
            viewBox={`0 0 ${map.width} ${map.height}`}
            className="mx-auto block w-full max-w-[760px] h-auto"
            role="img"
            aria-label={`خريطة ذهنية: ${map.root.label}`}
          >
            {/* خطوط من الجذر لكل محور */}
            {map.nodes.map((node) => (
              <line
                key={`e-root-${node.id}`}
                x1={map.root.x}
                y1={map.root.y}
                x2={node.x}
                y2={node.y}
                stroke="currentColor"
                className="text-rule-strong"
                strokeWidth={2}
              />
            ))}

            {/* خطوط من المحاور للأوراق */}
            {map.nodes.flatMap((node) =>
              node.leaves.map((leaf, i) => (
                <line
                  key={`e-leaf-${node.id}-${i}`}
                  x1={node.x}
                  y1={node.y}
                  x2={leaf.x}
                  y2={leaf.y}
                  stroke="currentColor"
                  className="text-rule"
                  strokeWidth={1.5}
                />
              )),
            )}

            {/* الأوراق */}
            {map.nodes.flatMap((node) =>
              node.leaves.map((leaf, i) => (
                <g key={`leaf-${node.id}-${i}`}>
                  <rect
                    x={leaf.x - 54}
                    y={leaf.y - 13}
                    width={108}
                    height={26}
                    rx={13}
                    className="fill-paper-3 stroke-rule"
                    strokeWidth={1}
                  />
                  <text
                    x={leaf.x}
                    y={leaf.y + 4}
                    textAnchor="middle"
                    className="fill-ink-soft text-[10px] font-bold"
                  >
                    {leaf.label}
                  </text>
                </g>
              )),
            )}

            {/* عقد المحاور */}
            {map.nodes.map((node) => (
              <g key={`node-${node.id}`}>
                <title>{node.heading}</title>
                <rect
                  x={node.x - 70}
                  y={node.y - 18}
                  width={140}
                  height={36}
                  rx={10}
                  className="fill-paper stroke-rule-strong"
                  strokeWidth={1.5}
                />
                <text
                  x={node.x}
                  y={node.y + 4}
                  textAnchor="middle"
                  className="fill-ink text-[11px] font-black"
                >
                  {node.label}
                </text>
              </g>
            ))}

            {/* الجذر */}
            <g>
              <rect
                x={map.root.x - 84}
                y={map.root.y - 22}
                width={168}
                height={44}
                rx={14}
                className="fill-ink"
              />
              <text
                x={map.root.x}
                y={map.root.y + 5}
                textAnchor="middle"
                className="fill-paper-2 text-[12px] font-black"
              >
                {map.root.label}
              </text>
            </g>
          </svg>
        </div>
      ) : (
        <div className="max-h-64 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-ink">
          {markdown}
        </div>
      )}
    </div>
  );
}
