// ===========================================================================
// MAGICLY — Community C48: قائمة كافيه المذاكرة (مشتركة بين العميل والسيرفر)
// مشروبات مصرية + مشروبات أجنبية + أكل — والأسعار بالجنيه الوهمي 🪙
// ===========================================================================

export type MenuCategory = "egyptian" | "foreign" | "food";

export type MenuItem = {
  id: string;
  label: string;
  emoji: string;
  category: MenuCategory;
  kind: "drink" | "food";
  price: number; // بالعملة الوهمية للكافيه
};

export const MENU_CATEGORIES: { id: MenuCategory; label: string; emoji: string }[] = [
  { id: "egyptian", label: "مشروبات مصرية", emoji: "🇪🇬" },
  { id: "foreign", label: "مشروبات أجنبية", emoji: "🌍" },
  { id: "food", label: "أكل وحلويات", emoji: "🍰" },
];

export const MENU: MenuItem[] = [
  // ── 🇪🇬 مشروبات مصرية ──────────────────────────────────────────────
  { id: "qahwa", label: "قهوة عربي", emoji: "☕", category: "egyptian", kind: "drink", price: 10 },
  { id: "shay", label: "شاي", emoji: "🍵", category: "egyptian", kind: "drink", price: 8 },
  { id: "karak", label: "شاي كرك", emoji: "🫖", category: "egyptian", kind: "drink", price: 15 },
  { id: "sahlab", label: "سحلب", emoji: "🥛", category: "egyptian", kind: "drink", price: 18 },
  { id: "hibiscus", label: "كركديه", emoji: "🌺", category: "egyptian", kind: "drink", price: 12 },
  { id: "tamarind", label: "تمر هندي", emoji: "🍹", category: "egyptian", kind: "drink", price: 12 },
  { id: "mango", label: "عصير مانجو", emoji: "🥭", category: "egyptian", kind: "drink", price: 18 },
  { id: "sugarcane", label: "عصير قصب", emoji: "🎋", category: "egyptian", kind: "drink", price: 14 },
  { id: "mintlemon", label: "ليمون نعناع", emoji: "🍋", category: "egyptian", kind: "drink", price: 15 },
  { id: "orange", label: "عصير برتقال", emoji: "🍊", category: "egyptian", kind: "drink", price: 14 },
  { id: "water", label: "مية", emoji: "💧", category: "egyptian", kind: "drink", price: 5 },
  // ── 🌍 مشروبات أجنبية ──────────────────────────────────────────────
  { id: "espresso", label: "إسبريسو", emoji: "☕", category: "foreign", kind: "drink", price: 15 },
  { id: "cappuccino", label: "كابتشينو", emoji: "☕", category: "foreign", kind: "drink", price: 20 },
  { id: "latte", label: "لاتيه", emoji: "🥛", category: "foreign", kind: "drink", price: 20 },
  { id: "americano", label: "أمريكانو", emoji: "☕", category: "foreign", kind: "drink", price: 16 },
  { id: "mocha", label: "موكا", emoji: "🍫", category: "foreign", kind: "drink", price: 22 },
  { id: "matcha", label: "ماتشا", emoji: "🍵", category: "foreign", kind: "drink", price: 25 },
  { id: "hotchocolate", label: "هوت شوكلت", emoji: "🍫", category: "foreign", kind: "drink", price: 20 },
  { id: "nescafe", label: "نسكافيه", emoji: "🥤", category: "foreign", kind: "drink", price: 14 },
  { id: "smoothie", label: "سموثي فراولة", emoji: "🍓", category: "foreign", kind: "drink", price: 24 },
  { id: "milkshake", label: "ميلك شيك", emoji: "🧋", category: "foreign", kind: "drink", price: 26 },
  { id: "soda", label: "صودا", emoji: "🥤", category: "foreign", kind: "drink", price: 10 },
  // ── 🍰 أكل وحلويات ────────────────────────────────────────────────
  { id: "croissant", label: "كرواسون", emoji: "🥐", category: "food", kind: "food", price: 20 },
  { id: "toast", label: "توست", emoji: "🍞", category: "food", kind: "food", price: 18 },
  { id: "sandwich", label: "ساندويتش", emoji: "🥪", category: "food", kind: "food", price: 30 },
  { id: "pancakes", label: "بان كيك", emoji: "🥞", category: "food", kind: "food", price: 30 },
  { id: "cake", label: "كيكة", emoji: "🍰", category: "food", kind: "food", price: 25 },
  { id: "cookies", label: "كوكيز", emoji: "🍪", category: "food", kind: "food", price: 15 },
  { id: "fries", label: "بطاطس مقلية", emoji: "🍟", category: "food", kind: "food", price: 20 },
  { id: "minipizza", label: "ميني بيتزا", emoji: "🍕", category: "food", kind: "food", price: 45 },
];

export const MENU_BY_ID: Record<string, MenuItem> = Object.fromEntries(MENU.map((m) => [m.id, m]));
export const DRINK_IDS = MENU.filter((m) => m.kind === "drink").map((m) => m.id);
export const MENU_IDS = MENU.map((m) => m.id);

// اقتصاد الكافيه الوهمي
export const CAFE_WELCOME_COINS = 100;
export const CAFE_GIFT_EVERY_MINUTES = 10;
export const CAFE_GIFT_COINS = 25;
