/**
 * StaticBackgroundLayer — Fixed layer for the whiteboard (Rules + Frame).
 *
 * Design properties:
 *   • Fixed viewBox 1000×600 — scales automatically to any screen (RTL supported).
 *   • pointer-events-none — does not interfere with drawing events below.
 *   • Re-renders only on dimension/theme changes (not on every stroke).
 *   • cost: Zero credits (no AI, fixed layout).
 */
import { WHITEBOARD_W, WHITEBOARD_H } from "@/lib/lesson/whiteboard/types";
import { ruledLinesFor } from "@/lib/lesson/whiteboard/ruled";
import type { RuledLine } from "@/lib/lesson/whiteboard/ruled";
import type { ReactNode } from "react";

/**
 * Layer displaying fixed grid lines and frame.
 *
 * @param props.className - Additional CSS classes (optional)
 * @returns SVG layer with rules and frame
 */
export function StaticBackgroundLayer({
  className,
}: { className?: string } = {}) {
  const rules: RuledLine[] = ruledLinesFor(WHITEBOARD_W);

  return (
    <svg
      width={WHITEBOARD_W}
      height={WHITEBOARD_H}
      viewBox="0 0 {WHITEBOARD_W} {WHITEBOARD_H}"
      className={className}
      style={{ pointerEvents: "none" }}
    >
      {/* Frame for the whiteboard */}
      <rect
        x={0}
        y={0}
        width={WHITEBOARD_W}
        height={WHITEBOARD_H}
        fill="var(--wb-background, #ffffff)"
        stroke="var(--wb-stroke, #e5e7eb)"
        strokeWidth={1}
      />

      {/* Ruled lines (grid) */}
      {rules.map((rule: RuledLine, i: number) => (
        <line
          key={i}
          x1={0}
          y1={rule.y1}
          x2={WHITEBOARD_W}
          y2={rule.y2}
          stroke="var(--wb-rule-color, #d1d5db)"
          strokeWidth={1}
          strokeOpacity={0.5}
        />
      ))}
    </svg>
  );
}

/** ✍️ Hook to use the layer in Whiteboard.tsx */
export function useStaticBackgroundLayer(): React.ReactNode {
  return (
    <StaticBackgroundLayer
      className="absolute inset-0 pointer-events-none"
    />
  );
}