/**
 * سجل "اللعبت مؤخرًا" — localStorage client-side بسيط.
 *
 * كل لعبة بتسجل نفسها لما تبدأ (`recordGamePlay`)، وصفحة الـ Hub بتقرأ
 * القائمة (`recentGames`) وتعرضها كشرائط اختصار فوق مكتبة الألعاب.
 * فشل الـ localStorage بيتم تجاهله بصمت — مش جزء من أي عقد سيرفر.
 */

const KEY = "magic-arcade-recent";
const MAX = 6;

export type RecentGame = { id: string; at: number };

export function recordGamePlay(id: string): void {
  try {
    const raw = localStorage.getItem(KEY);
    const list: RecentGame[] = raw ? (JSON.parse(raw) as RecentGame[]) : [];
    const next = [{ id, at: Date.now() }, ...list.filter((g) => g.id !== id)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch { /* مش متاح — نتجاهل */ }
}

export function recentGames(): RecentGame[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as RecentGame[]) : [];
  } catch {
    return [];
  }
}
