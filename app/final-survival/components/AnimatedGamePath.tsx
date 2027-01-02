"use client";

import { motion } from "framer-motion";
import Link from "next/link";

export interface GamePathNode {
  id: string;
  label: string;
  sublabel?: string;
  status: "done" | "current" | "locked" | "boss";
  href?: string;
}

interface AnimatedGamePathProps {
  nodes: GamePathNode[];
  urgency?: "critical" | "pressure" | "normal";
}

const ACCENT = {
  critical: { stroke: "#ef4444", glow: "shadow-red-500/40", ring: "border-red-500 bg-red-500/15 text-red-500" },
  pressure: { stroke: "#f59e0b", glow: "shadow-amber-500/40", ring: "border-amber-400 bg-amber-400/15 text-amber-500" },
  normal: { stroke: "#10b981", glow: "shadow-emerald-500/40", ring: "border-emerald-500 bg-emerald-500/15 text-emerald-500" },
};

export function AnimatedGamePath({ nodes, urgency = "pressure" }: AnimatedGamePathProps) {
  const accent = ACCENT[urgency];

  return (
    <div className="relative mx-auto w-full max-w-md py-4">
      <div className="relative flex flex-col items-center gap-6">
        {/* Animated vertical winding rail */}
        <svg
          className="pointer-events-none absolute inset-y-6 left-1/2 -translate-x-1/2"
          width="140"
          height={Math.max(120, nodes.length * 76)}
          viewBox={`0 0 140 ${Math.max(120, nodes.length * 76)}`}
          fill="none"
          aria-hidden
        >
          <motion.path
            d={nodes
              .map((_, i) => {
                const x = i % 2 === 0 ? 32 : 108;
                const y = i * 76 + 20;
                if (i === 0) return `M ${x} ${y}`;
                const prevX = (i - 1) % 2 === 0 ? 32 : 108;
                const prevY = (i - 1) * 76 + 20;
                const midY = (prevY + y) / 2;
                return `C ${prevX} ${midY}, ${x} ${midY}, ${x} ${y}`;
              })
              .join(" ")}
            stroke={accent.stroke}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray="6 8"
            initial={{ pathLength: 0, opacity: 0.3 }}
            animate={{ pathLength: 1, opacity: 0.9 }}
            transition={{ duration: 1.2, ease: "easeInOut" }}
          />
        </svg>

        {nodes.map((node, index) => {
          const isLeft = index % 2 === 0;
          const isBoss = node.status === "boss";
          const isCurrent = node.status === "current";
          const isDone = node.status === "done";

          return (
            <motion.div
              key={node.id}
              initial={{ opacity: 0, y: 18, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ delay: index * 0.1, duration: 0.35, ease: "easeOut" }}
              className={`relative z-10 flex w-full items-center gap-3 ${
                isLeft ? "flex-row pr-6" : "flex-row-reverse pl-6 text-left"
              }`}
            >
              <div className="relative flex shrink-0 items-center justify-center">
                {isCurrent && (
                  <motion.span
                    className={`absolute inset-0 rounded-full border-2 ${accent.ring}`}
                    animate={{ scale: [1, 1.45, 1], opacity: [0.7, 0, 0.7] }}
                    transition={{ repeat: Infinity, duration: 1.8 }}
                  />
                )}
                <div
                  className={`grid place-items-center rounded-full border-2 font-display font-extrabold shadow-lg ${
                    isBoss
                      ? "size-14 border-amber-400 bg-gradient-to-br from-amber-400/25 to-red-500/25 text-2xl text-amber-500 shadow-amber-500/30"
                      : isDone
                      ? "size-11 border-emerald-500 bg-emerald-500/15 text-base text-emerald-500"
                      : isCurrent
                      ? `size-12 ${accent.ring} text-base ${accent.glow}`
                      : "size-11 border-rule bg-paper-2 text-sm text-ink-soft"
                  }`}
                >
                  {isBoss ? "👑" : isDone ? "✓" : isCurrent ? "▶" : index + 1}
                </div>
              </div>

              <div className="min-w-0 flex-1 rounded-2xl border border-rule bg-paper/90 px-3.5 py-2.5 backdrop-blur-sm">
                {node.href ? (
                  <Link href={node.href} className="block transition hover:text-amber-500">
                    <p className="truncate text-sm font-bold text-ink">{node.label}</p>
                    {node.sublabel && (
                      <p className="mono mt-0.5 text-[10px] text-ink-soft">{node.sublabel}</p>
                    )}
                  </Link>
                ) : (
                  <>
                    <p className="truncate text-sm font-bold text-ink">{node.label}</p>
                    {node.sublabel && (
                      <p className="mono mt-0.5 text-[10px] text-ink-soft">{node.sublabel}</p>
                    )}
                  </>
                )}
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
