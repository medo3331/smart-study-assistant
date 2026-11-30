"use client";

import { useMemo } from "react";

/**
 * أفاتار لاعب SVG إجرائي — Magic Football Night.
 *
 * كل ملامح الوش (بشرة/شعر/لحية/عيون/شكل الوش) بتتولد deterministic من هاش
 * الـ seed — نفس الـ seed = نفس الوش في كل الشاشات. القميص بألوان النادي
 * (primary/secondary)، والـ GK بيلبس قميص حارس مختلف اللون. اللاعبون
 * خياليون بالكامل — مفيش صور أو أسماء حقيقية.
 *
 * SVG inline بالكامل + inline styles (ملف football.css مش بيتعدل هنا).
 */

type PlayerAvatarProps = {
  /** معرّف ثابت للاعب (id أو hash الاسم) — نفس القيمة = نفس الوش */
  seed: string;
  /** لون قميص النادي الأساسي */
  primary?: string;
  /** لون النادي الثانوي (أطراف/ياقة) */
  secondary?: string;
  /** العرض/الارتفاع بالبكسل */
  size?: number;
  /** رقم على صدر القميص (اختياري) */
  number?: number | string;
  /** المركز — GK بياخد قميص حارس مختلف */
  position?: string;
};

/* ------------------------------------------------------------------ */
/* عشوائية deterministic — FNV-1a + mulberry32                         */
/* ------------------------------------------------------------------ */

function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* لوحات الألوان                                                       */
/* ------------------------------------------------------------------ */

/** 5 درجات بشرة واقعية (فاتح → غامق) */
const SKIN_TONES = ["#f3d3bd", "#e8b48c", "#c98a5e", "#9c6639", "#6f4629"];

/** 5 ألوان شعر */
const HAIR_COLORS = ["#171310", "#2e2018", "#4c3323", "#7a5230", "#b08d4f"];

/** 5 أشكال شعر: قصير / حلاقة قصيرة جدًا / كيرلي / موجة / مرفوع */
type HairStyle = "short" | "buzz" | "curly" | "wavy" | "up";
const HAIR_STYLES: HairStyle[] = ["short", "buzz", "curly", "wavy", "up"];

/** ألوان قمصان احتياطية لما ميتمررش ألوان نادٍ */
const FALLBACK_KITS = ["#b91c1c", "#1d4ed8", "#0f766e", "#7c3aed", "#ca8a04", "#be185d", "#374151"];

/** قمصان الحراس — لون مختلف عن باقي الفريق */
const GK_KITS = ["#15803d", "#ea580c", "#6d28d9", "#0f766e", "#be123c"];

/** ألوان قزحية العين */
const EYE_COLORS = ["#2b1d12", "#3f2a15", "#26522e", "#1f3f66"];

/** تغميق/تفتيح لون hex بمعامل (1 = زي ما هو، أقل = أغمق) */
function shade(hex: string, factor: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (shift: number) => {
    const v = Math.round(((n >> shift) & 0xff) * factor);
    return Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0");
  };
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}

/** إضاءة نسبية للون (لاختيار لون الرقم المقروء) */
function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  return (0.299 * ((n >> 16) & 0xff) + 0.587 * ((n >> 8) & 0xff) + 0.114 * (n & 0xff)) / 255;
}

/* ------------------------------------------------------------------ */
/* المكون                                                              */
/* ------------------------------------------------------------------ */

export default function PlayerAvatar({
  seed,
  primary,
  secondary,
  size = 56,
  number,
  position,
}: PlayerAvatarProps) {
  const face = useMemo(() => {
    const rand = mulberry32(hashSeed(seed));
    const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)];

    const skin = pick(SKIN_TONES);
    const hairColor = pick(HAIR_COLORS);
    const hair = pick(HAIR_STYLES);
    const eye = pick(EYE_COLORS);

    // اللحية: مش كل اللاعبين — واحتمالات موزّعة
    const beardRoll = rand();
    const beard: "none" | "stubble" | "goatee" | "full" =
      beardRoll < 0.42 ? "none" : beardRoll < 0.6 ? "stubble" : beardRoll < 0.78 ? "goatee" : "full";

    // شكل القميص: سادة أو خطوط رأسية
    const striped = rand() < 0.35;
    // عرض الكتفين والفك — تنويع بسيط في شكل الوش
    const jawWidth = 1 + (rand() - 0.5) * 0.08;
    const browTilt = (rand() - 0.5) * 2.4;

    return { skin, hairColor, hair, eye, beard, striped, jawWidth, browTilt };
  }, [seed]);

  const isGK = position === "GK";
  const kitPrimary = isGK
    ? GK_KITS[hashSeed(seed + ":gk") % GK_KITS.length]
    : primary ?? FALLBACK_KITS[hashSeed(seed + ":kit") % FALLBACK_KITS.length];
  const kitSecondary = secondary ?? (luminance(kitPrimary) > 0.55 ? "#1c1917" : "#f8fafc");

  // لون الرقم: الثانوي لو فيه تباين كفاية مع الأساسي، وإلا أبيض
  const numColor =
    Math.abs(luminance(kitPrimary) - luminance(kitSecondary)) > 0.22 ? kitSecondary : "#ffffff";

  const { skin, hairColor, hair, eye, beard, striped, jawWidth, browTilt } = face;
  const skinShade = shade(skin, 0.82);
  const beardColor = shade(hairColor, 0.9);
  const uid = `fbav-${hashSeed(seed).toString(36)}`;

  // شكل الوش — قبة مستديرة وفك أضيق شوية
  const headPath =
    `M60 26 C${60 - 16 * jawWidth} 26 ${60 - 21 * jawWidth} 37 ${60 - 21 * jawWidth} 50 ` +
    `C${60 - 21 * jawWidth} 66 ${60 - 13 * jawWidth} 80 60 80 ` +
    `C${60 + 13 * jawWidth} 80 ${60 + 21 * jawWidth} 66 ${60 + 21 * jawWidth} 50 ` +
    `C${60 + 21 * jawWidth} 37 ${60 + 16 * jawWidth} 26 60 26 Z`;

  // أشكال الشعر — قصيرة فوق خط الشعر بحد سفلي متغير
  const hairPaths: Record<HairStyle, string> = {
    short:
      "M38 52 C36 30 50 22 60 22 C70 22 84 30 82 52 C80 40 72 34 60 34 C48 34 40 40 38 52 Z",
    buzz:
      "M38 50 C37 29 50 23 60 23 C70 23 83 29 82 50 C81 36 72 30 60 30 C48 30 39 36 38 50 Z",
    wavy:
      "M38 52 C36 30 50 22 60 22 C70 22 84 30 82 52 Q79 42 74 44 Q71 35 65 40 Q60 33 54 39 Q48 34 45 43 Q41 44 38 52 Z",
    up: // مرفوع — قمة أعلى وأسرع
      "M40 50 C38 26 47 13 60 13 C73 13 82 26 80 50 C78 36 72 31 60 31 C48 31 42 36 40 50 Z",
    curly: // القاعدة + كتل مجعّدة
      "M39 50 C38 30 50 24 60 24 C70 24 82 30 81 50 C79 39 71 35 60 35 C49 35 41 39 39 50 Z",
  };

  return (
    <svg
      viewBox="0 0 120 120"
      role="img"
      aria-label="أفاتار لاعب"
      style={{
        width: size,
        height: size,
        borderRadius: "14px",
        display: "block",
        flexShrink: 0,
        background: `radial-gradient(circle at 50% 30%, ${shade(kitPrimary, 0.55)}55, rgba(0,0,0,0.55))`,
        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)",
      }}
    >
      <defs>
        <clipPath id={`${uid}-torso`}>
          <path d="M20 120 C20 96 39 85 60 85 C81 85 100 96 100 120 Z" />
        </clipPath>
      </defs>

      {/* الجذع — قميص النادي */}
      <path d="M20 120 C20 96 39 85 60 85 C81 85 100 96 100 120 Z" fill={kitPrimary} />
      {striped && (
        <g clipPath={`url(#${uid}-torso)`} fill={kitSecondary} opacity={0.85}>
          <rect x={45} y={85} width={7} height={35} />
          <rect x={60} y={85} width={7} height={35} />
          <rect x={75} y={85} width={7} height={35} />
        </g>
      )}
      {/* ياقة V بلون ثانوي */}
      <path d="M52 85.5 L60 94.5 L68 85.5" fill="none" stroke={kitSecondary} strokeWidth={3.2} strokeLinecap="round" />

      {/* الرقم على الصدر */}
      {number != null && number !== "" && (
        <text
          x={60}
          y={112.5}
          textAnchor="middle"
          fontSize={14.5}
          fontWeight={900}
          fill={numColor}
          style={{ paintOrder: "stroke", fontFamily: "inherit" }}
          stroke="rgba(0,0,0,0.35)"
          strokeWidth={0.7}
        >
          {number}
        </text>
      )}

      {/* الرقبة */}
      <path d="M52 70 h16 v16 q-8 5 -16 0 Z" fill={skinShade} />

      {/* الودان */}
      <ellipse cx={39} cy={54} rx={4} ry={6} fill={skin} />
      <ellipse cx={81} cy={54} rx={4} ry={6} fill={skin} />

      {/* الوش */}
      <path d={headPath} fill={skin} />

      {/* الحواجب */}
      <path
        d={`M46.5 ${46.5 + browTilt} q6 -3.2 11 -1`}
        fill="none"
        stroke={shade(hairColor, 1.15)}
        strokeWidth={2.6}
        strokeLinecap="round"
      />
      <path
        d={`M62.5 ${45.5 - browTilt} q5 -2.2 11 1`}
        fill="none"
        stroke={shade(hairColor, 1.15)}
        strokeWidth={2.6}
        strokeLinecap="round"
      />

      {/* العيون — لوزية صغيرة بقزحية */}
      <ellipse cx={51} cy={53} rx={3.4} ry={2.2} fill="#f8fafc" />
      <ellipse cx={69} cy={53} rx={3.4} ry={2.2} fill="#f8fafc" />
      <circle cx={51.6} cy={53} r={1.55} fill={eye} />
      <circle cx={69.6} cy={53} r={1.55} fill={eye} />
      <circle cx={52.2} cy={52.4} r={0.45} fill="#ffffff" />
      <circle cx={70.2} cy={52.4} r={0.45} fill="#ffffff" />

      {/* الأنف */}
      <path
        d="M58.5 55 q-2 8 0 9.5 q1.8 1.2 4 0"
        fill="none"
        stroke={shade(skin, 0.72)}
        strokeWidth={1.7}
        strokeLinecap="round"
      />

      {/* اللحية */}
      {beard === "full" && (
        <path
          d="M39.5 54 C40.5 72 47 81 60 81 C73 81 79.5 72 80.5 54 C79 66 71 71.5 60 71.5 C49 71.5 41 66 39.5 54 Z"
          fill={beardColor}
          opacity={0.95}
        />
      )}
      {beard === "stubble" && (
        <path
          d="M39.5 54 C40.5 72 47 81 60 81 C73 81 79.5 72 80.5 54 C79 66 71 71.5 60 71.5 C49 71.5 41 66 39.5 54 Z"
          fill={beardColor}
          opacity={0.28}
        />
      )}
      {beard === "goatee" && (
        <path d="M54 72.5 q6 -3 12 0 q-0.5 8 -6 9 q-5.5 -1 -6 -9 Z" fill={beardColor} opacity={0.9} />
      )}
      {(beard === "full" || beard === "goatee") && (
        <path d="M53 65.5 q7 -3 14 0 l0 2.2 q-7 2.6 -14 0 Z" fill={beardColor} opacity={0.9} />
      )}

      {/* الفم */}
      <path d="M53.5 69.5 q6.5 4.2 13 0" fill="none" stroke="#8a4b3a" strokeWidth={2} strokeLinecap="round" />

      {/* الشعر */}
      <path d={hairPaths[hair]} fill={hairColor} />
      {hair === "curly" && (
        <g fill={hairColor}>
          <circle cx={45} cy={30} r={7} />
          <circle cx={60} cy={25} r={8} />
          <circle cx={75} cy={30} r={7} />
          <circle cx={40.5} cy={40} r={5.5} />
          <circle cx={79.5} cy={40} r={5.5} />
        </g>
      )}
    </svg>
  );
}
