/**
 * توليد paths الرسم اليدوي (roughjs) — مشترك بين العارض والتصدير.
 *
 * الـ seed ثابت لكل عنصر فالرسم مستقر بين الفريمات وبين الجلسات،
 * وscheme بيفصل ألوان العرض (CSS variables للثيم) عن ألوان التصدير
 * (hex ثابتة — الـ SVG المستقل مش بيقرا CSS vars).
 *
 * كل الإحداثيات مطلقة على البورد 1000×600 — الأيقونات بيتحول path بتاعها
 * من مربع الوحدة لمربع العنصر قبل الرسم، فالعارض والتصدير بيقراوا نفس الخرج.
 */

import rough from "roughjs/bin/rough";
import type { Drawable } from "roughjs/bin/core";
import type { DrawElement } from "./types";
import { ICON_PATHS, transformIconPath } from "./icons";

export type PathInfo = { d: string; stroke: string; strokeWidth: number | undefined; fill?: string };

export type SemanticColor = "red" | "blue" | "green" | "amber";

/**
 * 🎨 لون النص/العنصر من draw.color — «ink» ⇒ الحبر، «accent» ⇒ لون
 * التميز، والباقي من الـ palette الدلالي. بيمنع indexing خطر على مفاتيح
 * مش موجودة في palette.
 */
export function textColorFor(scheme: ColorScheme, color: DrawElement["color"]): string {
  if (!color || color === "ink") return scheme.ink;
  if (color === "accent") return scheme.accent;
  return scheme.palette[color];
}

export type ColorScheme = {
  ink: string;
  accent: string;
  background: string;
  /** ألوان دلالية (شرايين/أوردة/نتايج/تحذيرات) — draw.color بيدور هنا. */
  palette: Record<SemanticColor, string>;
};

/** ألوان العرض — متغيرات الثيم مع fallback (الـ fallback بيطابق توكنز globals.css). */
export const CSS_SCHEME: ColorScheme = {
  ink: "var(--wb-ink, #26203B)",
  accent: "var(--wb-accent, #C2410C)",
  background: "var(--wb-bg, #FFFFFF)",
  palette: {
    red: "var(--wb-red, #DC2626)",
    blue: "var(--wb-blue, #2563EB)",
    green: "var(--wb-green, #15803D)",
    amber: "var(--wb-amber, #D97706)",
  },
};

/** ألوان التصدير — hex ثابتة عشان الـ SVG/PNG يطلع صح بره الصفحة (نهار). */
export const PRINT_SCHEME: ColorScheme = {
  ink: "#26203B",
  accent: "#C2410C",
  background: "#FFFFFF",
  palette: {
    red: "#B91C1C",
    blue: "#1D4ED8",
    green: "#15803D",
    amber: "#B45309",
  },
};

const cache = new WeakMap<DrawElement, Map<string, PathInfo[]>>();

/** لون الحب حسب اللون الدلالي — ink يسيب الافتراضي، arrow بيلون accent. */
function strokeColorFor(draw: DrawElement, scheme: ColorScheme, fallback: string): string {
  const color = draw.color;
  if (!color || color === "ink") return fallback;
  if (color === "accent") return scheme.accent;
  return scheme.palette[color];
}

/** رأس السهم — خطين بزاوية ±28° عند الطرف. */
function arrowHead(
  gen: ReturnType<typeof rough.generator>,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  options: Record<string, unknown>
): PathInfo[] {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = 14;
  const spread = 0.5;
  const p1 = { x: x2 - length * Math.cos(angle - spread), y: y2 - length * Math.sin(angle - spread) };
  const p2 = { x: x2 - length * Math.cos(angle + spread), y: y2 - length * Math.sin(angle + spread) };
  const head = gen.line(x2, y2, p1.x, p1.y, { ...options, stroke: color } as const);
  const head2 = gen.line(x2, y2, p2.x, p2.y, { ...options, stroke: color } as const);
  return [...(gen.toPaths(head) as PathInfo[]), ...(gen.toPaths(head2) as PathInfo[])];
}

/** تقسيم path لأجزاء M — roughjs بيرسم كل جزء لوحده (أمان أكتر مع subpaths). */
function iconPathInfos(
  gen: ReturnType<typeof rough.generator>,
  d: string,
  options: Record<string, unknown>
): PathInfo[] {
  const subpaths = d.split(/(?=M)/).filter((part) => part.trim());
  const infos: PathInfo[] = [];
  for (const sub of subpaths) {
    const drawable = gen.path(sub, options as never);
    infos.push(...(gen.toPaths(drawable) as PathInfo[]));
  }
  return infos;
}

export function roughPathsFor(draw: DrawElement, index: number, scheme: ColorScheme): PathInfo[] {
  const key = `${scheme.ink}|${scheme.accent}|${scheme.palette.red}`;
  let perDraw = cache.get(draw);
  if (!perDraw) {
    perDraw = new Map();
    cache.set(draw, perDraw);
  }
  const cached = perDraw.get(key);
  if (cached) return cached;

  const gen = rough.generator();
  const seed = (index + 1) * 1013;
  const baseOptions = { seed, roughness: 1.1, bowing: 1.0 } as const;
  const ink = strokeColorFor(draw, scheme, scheme.ink);
  const options = { ...baseOptions, stroke: ink, strokeWidth: 3.2 } as const;
  const fillColor = draw.color && draw.color !== "ink" ? strokeColorFor(draw, scheme, scheme.accent) : scheme.accent;
  const fillOptions = {
    ...options,
    fillStyle: "hachure",
    fill: fillColor,
    fillWeight: 1.15,
    hachureGap: 8,
  } as const;

  let paths: PathInfo[] = [];
  switch (draw.kind) {
    case "rect":
      paths = collect(gen, gen.rectangle(draw.x, draw.y, draw.w, draw.h, draw.label ? fillOptions : options));
      break;
    case "ellipse":
      paths = collect(gen, gen.ellipse(draw.cx, draw.cy, draw.rx * 2, draw.ry * 2, draw.label ? fillOptions : options));
      break;
    case "diamond": {
      const points: [number, number][] = [
        [draw.x + draw.w / 2, draw.y],
        [draw.x + draw.w, draw.y + draw.h / 2],
        [draw.x + draw.w / 2, draw.y + draw.h],
        [draw.x, draw.y + draw.h / 2],
      ];
      paths = collect(gen, gen.polygon(points, draw.label ? fillOptions : options));
      break;
    }
    case "frame":
      paths = collect(
        gen,
        gen.rectangle(draw.x, draw.y, draw.w, draw.h, { ...options, strokeLineDash: [9, 7], stroke: scheme.accent })
      );
      break;
    case "curve": {
      const color = draw.color && draw.color !== "ink" ? ink : scheme.accent;
      const body = gen.curve(
        [
          [draw.x1, draw.y1],
          [draw.cx, draw.cy],
          [draw.x2, draw.y2],
        ],
        { ...options, stroke: color, strokeWidth: 3.4 }
      );
      paths = [
        ...(gen.toPaths(body) as PathInfo[]),
        ...arrowHead(gen, draw.cx, draw.cy, draw.x2, draw.y2, color, options),
      ];
      break;
    }
    case "arrow": {
      const color = draw.color && draw.color !== "ink" ? ink : scheme.accent;
      const body = gen.linearPath(
        [
          [draw.x1, draw.y1],
          [draw.x2, draw.y2],
        ],
        { ...options, stroke: color, strokeWidth: 3.4 }
      );
      paths = [
        ...(gen.toPaths(body) as PathInfo[]),
        ...arrowHead(gen, draw.x1, draw.y1, draw.x2, draw.y2, color, options),
      ];
      break;
    }
    case "line":
      paths = collect(gen, gen.line(draw.x1, draw.y1, draw.x2, draw.y2, options));
      break;
    case "icon": {
      // الأيقونات من غير hachure fill — التظليل بيخلي شكل العضو مبهم؛ الحد لوحده أوضح.
      const absolute = transformIconPath(ICON_PATHS[draw.icon], draw);
      paths = iconPathInfos(gen, absolute, options);
      break;
    }
    case "text":
      perDraw.set(key, []);
      return [];
    case "image":
      // 🖼️ الصورة بتترندر <image> في العارض — مفيش paths يدوية (الإطار بيرسمه العارض).
      perDraw.set(key, []);
      return [];
  }
  perDraw.set(key, paths);
  return paths;
}

function collect(gen: ReturnType<typeof rough.generator>, drawable: Drawable): PathInfo[] {
  return gen.toPaths(drawable) as PathInfo[];
}

/** موضع نص label — نفس حسابات العارض. */
export function labelPosition(draw: DrawElement): { x: number; y: number } | null {
  switch (draw.kind) {
    case "rect":
      return { x: draw.x + draw.w / 2, y: draw.y + draw.h / 2 };
    case "ellipse":
      return { x: draw.cx, y: draw.cy };
    case "diamond":
      return { x: draw.x + draw.w / 2, y: draw.y + draw.h / 2 };
    case "frame":
      return { x: draw.x + draw.w / 2, y: draw.y + 16 };
    case "icon":
      return { x: draw.x + draw.w / 2, y: draw.y + draw.h + 16 };
    case "image":
      // كابشن الصورة — تحت الإطار.
      return { x: draw.x + draw.w / 2, y: draw.y + draw.h + 16 };
    default:
      return null;
  }
}
