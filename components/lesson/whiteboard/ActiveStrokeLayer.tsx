/**
 * ActiveStrokeLayer — Layer for the active (current) stroke.
 *
 * Design properties:
 *   • GPU-accelerated — uses ref.transform instead of state for re-render.
 *   • pointer-events-auto — captures events for new pen strokes.
 *   • Renders the student's current freehand stroke from whiteboard state.
 *   • cost: Zero credits (no AI sent, direct drawing).
 */
import { useRef, useState, useMemo, useEffect } from "react";
import type { WhiteboardLesson } from "@/lib/lesson/whiteboard/types";
import { Whiteboard } from "./Whiteboard";
import type { DrawElement } from "@/lib/lesson/whiteboard/types";
import { whiteboardStateAt } from "@/lib/lesson/whiteboard/timeline";
import { buildWhiteboardTimeline } from "@/lib/lesson/whiteboard/timeline";
import { WHITEBOARD_W, WHITEBOARD_H } from "@/lib/lesson/whiteboard/types";
import { penTipFor } from "@/lib/lesson/whiteboard/timeline";

/**
 * Renders the active stroke (current freehand drawing) based on whiteboard state at time t.
 *
 * @param lesson - Current lesson
 * @param t - Current time (seconds)
 * @param penColor - Current pen color
 * @param penWidth - Current pen width
 * @returns SVG group with the active stroke, or null if no stroke
 */
export function ActiveStrokeLayer({
  lesson,
  t,
  penColor = "ink",
  penWidth = 3,
}: {
  lesson: WhiteboardLesson;
  t: number;
  penColor?: string;
  penWidth?: number;
}) {
  const timeline = useMemo(
    () => buildWhiteboardTimeline(lesson),
    [lesson]
  );
  const state = useMemo(() => whiteboardStateAt(timeline, t), [timeline, t]);

  const { drawing } = state;

  // If no current drawing, return null
  if (!drawing) return null;

  // The drawing element from state
  const drawElement: DrawElement = drawing.draw ?? { kind: "line", x1: 0, y1: 0, x2: 0, y2: 0 };

  // Get points - DrawElement may have different point formats
  // For freehand line, we expect pts property (used in annotations)
  const pts: [number, number][] = (drawElement as any).pts ?? [];

  if (pts.length < 2) return null;

  // Generate SVG path from points
  const pathData = generatePath(pts);

  // Calculate cursor position based on last point
  const lastX = pts[pts.length - 1][0];
  const lastY = pts[pts.length - 1][1];

  // Use pen tip calculation
  const tip = penTipFor(drawElement, 1);

  // Cursor hook
  const cursorRef = useRef<SVGCircleElement | null>(null);

  // Update cursor position effect
  useEffect(() => {
    if (cursorRef.current) {
      cursorRef.current.setAttribute(
        "cx",
        lastX.toString()
      );
      cursorRef.current.setAttribute(
        "cy",
        lastY.toString()
      );
    }
  }, [lastX, lastY]);

  return (
    <g
      className="absolute inset-0 pointer-events-auto"
      transform={`translate(${WHITEBOARD_W / 2} ${WHITEBOARD_H / 2})`}
    >
      <path
        d={pathData}
        stroke={penColor}
        strokeWidth={penWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {/* Pen tip */}
      <circle
        ref={cursorRef}
        cx={tip.x}
        cy={tip.y}
        r={5}
        fill={penColor}
        opacity={0.8}
      />
    </g>
  );
}

/**
 * Generates an SVG path string from an array of [x, y] points.
 */
function generatePath(pts: [number, number][]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) {
    const [x, y] = pts[0];
    return `M ${x} ${y}`;
  }
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i];
    d += ` L ${x} ${y}`;
  }
  return d;
}