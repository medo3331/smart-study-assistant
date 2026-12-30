/**
 * PenCursor — Pen cursor composed via ref (GPU, 0 re-renders).
 *
 * Design properties:
 *   • ref.transform — transform is updated only (no setState, no re-render).
 *   • GPU-accelerated — transform matrix on SVG, runs on compositor thread.
 *   • Pen tip indicator — shows the tip position.
 *   • cost: Zero credits (no AI sent, UI only).
 *
 * Usage:
 *   1. Create ref: const cursorRef = useRef<SVGSVGElement | null>(null);
 *   2. Update: cursorRef.current!.transform.baseVal.getItem(0).matrix.translate(x, y);
 *   3. No React state changes — Zero re-renders.
 */
import { useRef, useEffect } from "react";

/**
 * Hook for PenCursor — manages ref for GPU-accelerated update.
 *
 * @param startX - Starting X position (world coordinates)
 * @param startY - Starting Y position (world coordinates)
 * @returns ref object for the cursor SVG element and update transform function
 */
export function usePenCursor(
  startX: number,
  startY: number
) {
  const cursorRef = useRef<SVGCircleElement | null>(null);

  // Effect to keep cursor position in sync via ref (no state/rerender)
  useEffect(() => {
    const updatePosition = () => {
      if (!cursorRef.current) return;
      // GPU-accelerated transform update
      // matrix.translate(x, y) - runs on compositor thread
      const matrix = cursorRef.current.transform.baseVal.getItem(0)?.matrix;
      if (matrix) {
        // Translate the matrix by the cursor position
        matrix.translate(startX, startY);
        // Force redraw on compositor thread by setting the transform attribute
        cursorRef.current.setAttribute("transform", matrix ? `matrix(${matrix.a} ${matrix.b} ${matrix.c} ${matrix.d} ${matrix.e} ${matrix.f})` : "");
      }
    };

    updatePosition();
    // Run on each render loop - use requestAnimationFrame for efficiency
    const raf = requestAnimationFrame(updatePosition);
    return () => cancelAnimationFrame(raf);
  }, [startX, startY]);

  const updateTransform = (x: number, y: number) => {
    if (!cursorRef.current) return;
    // GPU-accelerated transform update
    // matrix.translate(x, y) - runs on compositor thread
    const matrix = cursorRef.current.transform.baseVal.getItem(0)?.matrix;
    if (matrix) {
      // Translate the matrix by the cursor position
      matrix.translate(x, y);
      // Force redraw on compositor thread by setting the transform attribute
      cursorRef.current.setAttribute(
        "transform",
        matrix ? `matrix(${matrix.a} ${matrix.b} ${matrix.c} ${matrix.d} ${matrix.e} ${matrix.f})` : ""
      );
    }
  };

  return { cursorRef, updateTransform };
}

/**
 * PenCursor component - The actual pen cursor element.
 *
 * Position is updated via ref on every render (no React state changes,
 * zero re-renders of parent component). The cursor appears as a small
 * circle at the tip position.
 */
export function PenCursor({
  x,
  y,
  color = "ink",
  size = 8,
}: {
  x: number;
  y: number;
  color?: string;
  size?: number;
}) {
  const { cursorRef, updateTransform } = usePenCursor(x, y);

  // Update transform via ref on every render
  useEffect(() => {
    updateTransform(x, y);
  }, [x, y, cursorRef]);

  return (
    <circle
      ref={cursorRef}
      cx={0}
      cy={0}
      r={size / 2}
      fill={color}
      opacity={0.9}
    />
  );
}

/**
 * Usage example in Whiteboard:
 *   const { cursorRef, updateTransform } = usePenCursor(worldX, worldY);
 *   <PenCursor x={worldX} y={worldY} color={penColor} size={3} />
 *   // Can call updateTransform(x, y) for manual updates if needed
 */