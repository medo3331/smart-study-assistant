/**
 * Magic Chess — ثيمات الرقعة وأطقم القطع.
 *
 * Phase 1: الثيمات دي كلها مجانية كإعدادات افتراضية.
 * المرحلة الجاية (Chess Shop): أطقم مميزة تتفتح بالـ Magic Coins.
 *
 * pure — بدون React runtime، بس أنواع CSS للاستخدام في الواجهة.
 */
import type { CSSProperties } from "react";
import { glyphOf, type Piece } from "./engine";

export type BoardTheme = {
  id: string;
  name: string;
  light: string; // لون المربع الفاتح
  dark: string; // لون المربع الغامق
  frame: string; // لون إطار الرقعة
  /** premium = بتتشترى بالـ Magic Coins من متجر الشطرنج (Phase 6) */
  premium?: boolean;
};

/** ١٠ رقع — ٨ مجانية + ٢ premium من متجر الشطرنج */
export const BOARD_THEMES: readonly BoardTheme[] = [
  { id: "wooden", name: "خشب كلاسيك", light: "#e9d7b9", dark: "#9c7a58", frame: "#5d4037" },
  { id: "walnut", name: "جوز", light: "#d6c7a1", dark: "#6b4a32", frame: "#4e342e" },
  { id: "marble", name: "رخام", light: "#f4f4f5", dark: "#a3b1c6", frame: "#64748b" },
  { id: "dark", name: "دارك مود", light: "#3f3f46", dark: "#27272a", frame: "#18181b" },
  { id: "neon", name: "نيون سايبر", light: "#164e63", dark: "#083344", frame: "#164e63" },
  { id: "blue", name: "ماجيك بلو", light: "#dbeafe", dark: "#93c5fd", frame: "#1d4ed8" },
  { id: "minimal", name: "أبيض مينيمال", light: "#ffffff", dark: "#e4e4e7", frame: "#d4d4d8" },
  { id: "egyptian", name: "مصري فرعوني", light: "#e8d5a3", dark: "#b08d57", frame: "#b8860b" },
  { id: "golden", name: "ذهبي ملكي", light: "#f5e6b8", dark: "#b8860b", frame: "#8b5a00", premium: true },
  { id: "space", name: "فضاء عميق", light: "#312e81", dark: "#1e1b4b", frame: "#0f0d2e", premium: true },
];

export function boardThemeById(id: string): BoardTheme {
  return BOARD_THEMES.find((t) => t.id === id) ?? BOARD_THEMES[0];
}

/* ------------------------------------------------------------------ */
/* أطقم القطع                                                          */
/* ------------------------------------------------------------------ */

export type PieceSet = "classic" | "minimal" | "neon" | "pharaoh";

export const PIECE_SETS: readonly { id: PieceSet; name: string; premium?: boolean }[] = [
  { id: "classic", name: "كلاسيك" },
  { id: "minimal", name: "مينيمال" },
  { id: "neon", name: "نيون" },
  { id: "pharaoh", name: "فرعوني 🏺", premium: true },
];

// رموز القطع المفرغة (Unicode outline) — لطقم المينيمال
const GLYPH_OUTLINE: Record<Piece["t"], string> = {
  k: "\u2654", q: "\u2655", r: "\u2656", b: "\u2657", n: "\u2658", p: "\u2659",
};

/** رمز القطعة حسب الطقم: كلاسيك/نيون = مملوءة، مينيمال = مفرغة */
export function glyphFor(set: PieceSet, piece: Piece): string {
  return set === "minimal" ? GLYPH_OUTLINE[piece.t] : glyphOf(piece);
}

/* ------------------------------------------------------------------ */
/* ألوان القطع الـ SVG — PieceSvg بيرسم بيها (بنمط المنصات العالمية)   */
/* ------------------------------------------------------------------ */

export type PieceColors = {
  fill: string;
  stroke: string;
  /** توهج اختياري (drop-shadow) — للنيون والفرعوني */
  glow?: string;
  strokeWidth?: number;
};

/** ألوان القطعة حسب الطقم ولونها — للرسم SVG */
export function pieceColorsFor(set: PieceSet, c: Piece["c"]): PieceColors {
  switch (set) {
    case "neon":
      return c === "w"
        ? { fill: "#083344", stroke: "#67e8f9", glow: "rgba(103,232,249,.6)" }
        : { fill: "#4a044e", stroke: "#f0abfc", glow: "rgba(240,171,252,.6)" };
    case "pharaoh":
      // ذهب ملكي × لازورد — مستوحاة من كنوز توت عنخ آمون
      return c === "w"
        ? { fill: "#f0cf6e", stroke: "#6b4a12", glow: "rgba(240,207,110,.35)" }
        : { fill: "#1e3a5f", stroke: "#c9a24b", glow: "rgba(30,58,95,.4)" };
    case "minimal":
      return c === "w"
        ? { fill: "#fafaf9", stroke: "#57534e", strokeWidth: 1.2 }
        : { fill: "#1c1917", stroke: "#e7e5e4", strokeWidth: 1.2 };
    default: // classic
      return c === "w"
        ? { fill: "#fdfdfb", stroke: "#3f3f46" }
        : { fill: "#3a3b3f", stroke: "#d6d3d1" };
  }
}

/** ستايل القطعة حسب الطقم ولونها */
export function pieceStyleFor(set: PieceSet, c: Piece["c"]): CSSProperties {
  switch (set) {
    case "neon":
      return c === "w"
        ? { color: "#67e8f9", textShadow: "0 0 8px rgba(103,232,249,.55)" }
        : { color: "#f0abfc", textShadow: "0 0 8px rgba(240,171,252,.55)" };
    case "pharaoh":
      // ذهب ملكي × لازورد — مستوحاة من كنوز توت عنخ آمون
      return c === "w"
        ? { color: "#f0cf6e", WebkitTextStroke: "1.2px #6b4a12", textShadow: "0 0 6px rgba(240,207,110,.4)" }
        : { color: "#1e3a5f", WebkitTextStroke: "1.2px #c9a24b", textShadow: "0 0 6px rgba(30,58,95,.45)" };
    case "minimal":
      return c === "w"
        ? { color: "#fafaf9", WebkitTextStroke: "1px #57534e" }
        : { color: "#1c1917", WebkitTextStroke: "1px #e7e5e4" };
    default: // classic
      return c === "w"
        ? { color: "#fdfdfb", WebkitTextStroke: "1px #3f3f46" }
        : { color: "#27272a", WebkitTextStroke: "1px #d6d3d1" };
  }
}

/* ------------------------------------------------------------------ */
/* متجر الشطرنج (Phase 6) — عناصر premium بتتشترى بالـ Magic Coins     */
/* ------------------------------------------------------------------ */

export type ChessShopItem = {
  productId: string; // id في shop_catalog — الشراء عبر purchase_item
  kind: "board" | "set";
  targetId: string; // id الثيم/الطقم في BOARD_THEMES/PIECE_SETS
  name: string;
  price: number;
  rarity: "rare" | "epic" | "legendary";
};

/** عناصر متجر الشطرنج — كلها entitlement على السيرفر (شرا واحد = ملكية دائمة) */
export const CHESS_SHOP: readonly ChessShopItem[] = [
  { productId: "chess.board.golden", kind: "board", targetId: "golden", name: "الرقعة الذهبية 👑", price: 1500, rarity: "epic" },
  { productId: "chess.board.space", kind: "board", targetId: "space", name: "رقعة الفضاء 🌌", price: 2000, rarity: "epic" },
  { productId: "chess.set.pharaoh", kind: "set", targetId: "pharaoh", name: "طقم الفرعون 🏺", price: 2500, rarity: "legendary" },
];

/* ------------------------------------------------------------------ */
/* شخصيات Magicly — حضورك جوه عالم الشطرنج (Phase 6)                    */
/* ------------------------------------------------------------------ */

export type ChessCharacter = { id: string; name: string; emoji: string };

/** شخصيات Magicly Universe — بتظهر في كارت اللاعب والأركيد */
export const CHESS_CHARACTERS: readonly ChessCharacter[] = [
  { id: "magic", name: "ماجِك", emoji: "🧙" },
  { id: "mido", name: "ميدو", emoji: "🧑‍🎓" },
  { id: "ziko", name: "زيزو", emoji: "😜" },
  { id: "nova", name: "نوفا", emoji: "🚀" },
  { id: "byte", name: "بايت", emoji: "🤖" },
  { id: "shadow", name: "شادو", emoji: "🌑" },
];

export function characterById(id: string): ChessCharacter {
  return CHESS_CHARACTERS.find((c) => c.id === id) ?? CHESS_CHARACTERS[0];
}

/* ------------------------------------------------------------------ */
/* إعدادات اللاعب — بتتحفظ في localStorage                             */
/* ------------------------------------------------------------------ */

export type ChessSettings = {
  theme: string;
  pieceSet: PieceSet;
  character: string; // شخصية Magicly — CHESS_CHARACTERS
  sound: boolean;
  showLegal: boolean;
  coords: boolean;
  flipped: boolean;
};

export const DEFAULT_SETTINGS: ChessSettings = {
  theme: "wooden",
  pieceSet: "classic",
  character: "magic",
  sound: true,
  showLegal: true,
  coords: true,
  flipped: false,
};

const SETTINGS_KEY = "magic-chess-settings";

export function loadSettings(): ChessSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<ChessSettings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: ChessSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* التخزين غير متاح — نتجاهل */
  }
}
