/**
 * توليد paths الرسم اليدوي (roughjs) — مشترك بين العارض والتصدير.
 *
 * الـ seed ثابت لكل عنصر فالرسم مستقر بين الفريمات وبين الجلسات،
 * وscheme بيفصل ألوان العرض (CSS variables للثيم) عن ألوان التصدير
 * (hex ثابتة — الـ SVG المستقل مش بيقرا CSS vars).
 */

import rough from "roughjs/bin/rough";
import type { DrawElement } from "./types";

export type PathInfo = { d: string; stroke: string; strokeWidth: number | undefined; fill?: string };

export type ColorScheme = { ink: string; accent: string; background: string };

/** ألوان العرض — متغيرات الثيم مع fallback. */
export const CSS_SCHEME: ColorScheme = {
  ink: "var(--wb-ink, #334155)",
  accent: "var(--wb-accent, #6366f1)",
  background: "var(--wb-bg, #fafaf7)",
};

/** ألوان التصدير — hex ثابتة عشان الـ SVG/PNG يطلع صح بره الصفحة. */
export const PRINT_SCHEME: ColorScheme = {
  ink: "#334155",
  accent: "#6366f1",
  background: "#fafaf7",
};

const cache = new WeakMap<DrawElement, Map<string, PathInfo[]>>();

export function roughPathsFor(draw: DrawElement, index: number, scheme: ColorScheme): PathInfo[] {
  const key = `${scheme.ink}|${scheme.accent}`;
  let perDraw = cache.get(draw);
  if (!perDraw) {
    perDraw = new Map();
    cache.set(draw, perDraw);
  }
  const cached = perDraw.get(key);
  if (cached) return cached;

  const gen = rough.generator();
  const seed = (index + 1) * 1013;
  const options = { seed, roughness: 1.4, bowing: 1.2, stroke: scheme.ink, strokeWidth: 2.4 } as const;
  const fillOptions = {
    ...options,
    fillStyle: "hachure",
    fill: scheme.accent,
    fillWeight: 0.9,
    hachureGap: 7,
  } as const;

  let drawable;
  switch (draw.kind) {
    case "rect":
      drawable = gen.rectangle(draw.x, draw.y, draw.w, draw.h, draw.label ? fillOptions : options);
      break;
    case "ellipse":
      drawable = gen.ellipse(draw.cx, draw.cy, draw.rx * 2, draw.ry * 2, draw.label ? fillOptions : options);
      break;
    case "arrow":
      drawable = gen.linearPath(
        [
          [draw.x1, draw.y1],
          [draw.x2, draw.y2],
        ],
        { ...options, stroke: scheme.accent, strokeWidth: 2.6 }
      );
      break;
    case "line":
      drawable = gen.line(draw.x1, draw.y1, draw.x2, draw.y2, options);
      break;
    case "text":
      perDraw.set(key, []);
      return [];
  }
  const paths = drawable ? (gen.toPaths(drawable) as PathInfo[]) : [];
  perDraw.set(key, paths);
  return paths;
}

/** موضع نص label — نفس حسابات العارض. */
export function labelPosition(draw: DrawElement): { x: number; y: number } | null {
  switch (draw.kind) {
    case "rect":
      return { x: draw.x + draw.w / 2, y: draw.y + draw.h / 2 };
    case "ellipse":
      return { x: draw.cx, y: draw.cy };
    default:
      return null;
  }
}
