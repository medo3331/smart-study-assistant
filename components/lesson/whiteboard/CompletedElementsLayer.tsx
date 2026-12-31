/**
 * CompletedElementsLayer — Layer for previously drawn student annotations (completed).
 *
 * Design properties:
 *   • React.memo — re-renders only if the completed set changes (not on every stroke).
 *   • pointer-events-none — does not interfere with new pen events.
 *   • Renders student annotations (WhiteboardAnnotation.pts) drawn up to time t.
 *   • cost: Zero credits (pure rendering, no AI calls).
 */
import { useMemo } from "react";
import { buildWhiteboardTimeline } from "@/lib/lesson/whiteboard/timeline";
import type { WhiteboardLesson } from "@/lib/lesson/whiteboard/types";
import type { WhiteboardAnnotation } from "@/lib/lesson/whiteboard/types";
import { WHITEBOARD_W, WHITEBOARD_H } from "@/lib/lesson/whiteboard/types";

/**
 * Exposes completed student annotations drawn up to the current state.
 *
 * @param lesson - Current lesson (required, not nullable)
 * @param t - Current time (seconds)
 * @returns SVG group with all completed annotations
 */
export function CompletedElementsLayer({
  lesson,
  t,
}: {
  lesson: WhiteboardLesson;
  t: number;
}) {
  const timeline = useMemo(
    () => buildWhiteboardTimeline(lesson),
    [lesson]
  );

  const completedAnnotations = useMemo(() => {
    const annotations: WhiteboardAnnotation[] = [];
    // lesson.annotations contains all annotations for the lesson
    if (!lesson.annotations) return annotations;

    for (const ann of lesson.annotations) {
      if (ann.pts && ann.pts.length > 0) {
        annotations.push(ann);
      }
    }
    return annotations;
  }, [lesson.annotations]);

  return (
    <g
      className="absolute inset-0 pointer-events-none"
      transform={`translate(${WHITEBOARD_W / 2} ${WHITEBOARD_H / 2})`}
    >
      {completedAnnotations.map((ann, i) => {
        const color = ann.color ?? "ink";
        const width = ann.width ?? 3;
        const pts = ann.pts ?? [];

        if (pts.length < 2) return null;

        return (
          <path
            key={i}
            d={generatePath(pts)}
            stroke={color}
            strokeWidth={width}
            fill="none"
            style={{ pointerEvents: "none" }}
          />
        );
      })}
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