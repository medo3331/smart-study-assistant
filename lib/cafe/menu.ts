// ===========================================================================
// MAGICLY — Community C48: قائمة كافيه المذاكرة (مشتركة بين العميل والسيرفر)
// مشروبات مصرية + مشروبات أجنبية + أكل — والأسعار بالجنيه الوهمي 
// ===========================================================================

export type MenuCategory = "egyptian" | "foreign" | "food";

export type MenuItem = {
  id: string;
  label: string;
  category: MenuCategory;
  kind: "drink" | "food";
  price: number; // بالعملة الوهمية للكافيه
};

export const MENU_CATEGORIES: { id: MenuCategory; label: string }[] = [
  { id: "egyptian", label: "مشروبات مصرية" },
  { id: "foreign", label: "مشروبات أجنبية" },
  { id: "food", label: "أكل وحلويات" },
];

export const MENU: MenuItem[] = [
  // ──────────────────────────────────────────────
  { id: "qahwa", label: "قهوة عربي", category: "egyptian", kind: "drink", price: 10 },
  { id: "shay", label: "شاي", category: "egyptian", kind: "drink", price: 8 },
  { id: "karak", label: "شاي كرك", category: "egyptian", kind: "drink", price: 15 },
  { id: "sahlab", label: "سحلب", category: "egyptian", kind: "drink", price: 18 },
  { id: "hibiscus", label: "كركديه", category: "egyptian", kind: "drink", price: 12 },
  { id: "tamarind", label: "تمر هندي", category: "egyptian", kind: "drink", price: 12 },
  { id: "mango", label: "عصير مانجو", category: "egyptian", kind: "drink", price: 18 },
  { id: "sugarcane", label: "عصير قصب", category: "egyptian", kind: "drink", price: 14 },
  { id: "mintlemon", label: "ليمون نعناع", category: "egyptian", kind: "drink", price: 15 },
  { id: "orange", label: "عصير برتقال", category: "egyptian", kind: "drink", price: 14 },
  { id: "water", label: "مية", category: "egyptian", kind: "drink", price: 5 },
  // ──────────────────────────────────────────────
  { id: "espresso", label: "إسبريسو", category: "foreign", kind: "drink", price: 15 },
  { id: "cappuccino", label: "كابتشينو", category: "foreign", kind: "drink", price: 20 },
  { id: "latte", label: "لاتيه", category: "foreign", kind: "drink", price: 20 },
  { id: "americano", label: "أمريكانو", category: "foreign", kind: "drink", price: 16 },
  { id: "mocha", label: "موكا", category: "foreign", kind: "drink", price: 22 },
  { id: "matcha", label: "ماتشا", category: "foreign", kind: "drink", price: 25 },
  { id: "hotchocolate", label: "هوت شوكلت", category: "foreign", kind: "drink", price: 20 },
  { id: "nescafe", label: "نسكافيه", category: "foreign", kind: "drink", price: 14 },
  { id: "smoothie", label: "سموثي فراولة", category: "foreign", kind: "drink", price: 24 },
  { id: "milkshake", label: "ميلك شيك", category: "foreign", kind: "drink", price: 26 },
  { id: "soda", label: "صودا", category: "foreign", kind: "drink", price: 10 },
  // ────────────────────────────────────────────────
  { id: "croissant", label: "كرواسون", category: "food", kind: "food", price: 20 },
  { id: "toast", label: "توست", category: "food", kind: "food", price: 18 },
  { id: "sandwich", label: "ساندويتش", category: "food", kind: "food", price: 30 },
  { id: "pancakes", label: "بان كيك", category: "food", kind: "food", price: 30 },
  { id: "cake", label: "كيكة", category: "food", kind: "food", price: 25 },
  { id: "cookies", label: "كوكيز", category: "food", kind: "food", price: 15 },
  { id: "fries", label: "بطاطس مقلية", category: "food", kind: "food", price: 20 },
  { id: "minipizza", label: "ميني بيتزا", category: "food", kind: "food", price: 45 },
];

export const MENU_BY_ID: Record<string, MenuItem> = Object.fromEntries(MENU.map((m) => [m.id, m]));
export const DRINK_IDS = MENU.filter((m) => m.kind === "drink").map((m) => m.id);
export const MENU_IDS = MENU.map((m) => m.id);

// اقتصاد الكافيه الوهمي
export const CAFE_WELCOME_COINS = 100;
export const CAFE_GIFT_EVERY_MINUTES = 10;
export const CAFE_GIFT_COINS = 25;
