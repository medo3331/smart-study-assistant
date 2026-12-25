/**
 * 🧱 Magic Blocks — منطق اللعبة (pure) — مكانه المشترك للصفحة والاختبارات.
 *
 * قواعد 1010!:
 *   - شبكة 10×10، قطع بأشكال متنوعة، أي صف/عمود مكتمل بيتفجر.
 *   - النقاط: كل خلية ١ + مكافأة التفجير (١٠ × عدد الأسطر تربيع).
 *   - Game Over: مفيش قطعة من المتبقي ليها مكان صالح.
 */

export const N = 10; // 10×10

export type Cell = { color: number } | null; // color = index في ألوان الواجهة
export type PieceShape = { cells: [number, number][]; w: number; h: number; color: number };

export function emptyGrid(): Cell[][] {
  return Array.from({ length: N }, () => Array.from({ length: N }, () => null));
}

export function canPlace(grid: Cell[][], shape: PieceShape, row: number, col: number): boolean {
  for (const [dr, dc] of shape.cells) {
    const r = row + dr, c = col + dc;
    if (r < 0 || r >= N || c < 0 || c >= N) return false;
    if (grid[r][c] !== null) return false;
  }
  return true;
}

export function anyPlacement(grid: Cell[][], shape: PieceShape): boolean {
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (canPlace(grid, shape, r, c)) return true;
  return false;
}

/** هل في أي حركة ممكنة؟ — شرط استمرار اللعبة */
export function anyMove(grid: Cell[][], tray: (PieceShape | null)[]): boolean {
  return tray.some((s) => s && anyPlacement(grid, s));
}

/** وضع القطعة + تفجير الصفوف والأعمدة المكتملة — بيرجع النتيجة والإحصائيات */
export function placeAndClear(
  grid: Cell[][],
  shape: PieceShape,
  row: number,
  col: number,
): { grid: Cell[][]; clearedRows: number[]; clearedCols: number[]; clearedLines: number; gained: number } {
  const g = grid.map((r) => r.slice());
  for (const [dr, dc] of shape.cells) g[row + dr][col + dc] = { color: shape.color };

  const clearedRows: number[] = [];
  const clearedCols: number[] = [];
  for (let r = 0; r < N; r++) if (g[r].every((c) => c !== null)) clearedRows.push(r);
  for (let c = 0; c < N; c++) if (g.every((row) => row[c] !== null)) clearedCols.push(c);
  const clearedLines = clearedRows.length + clearedCols.length;

  for (const r of clearedRows) for (let c = 0; c < N; c++) g[r][c] = null;
  for (const c of clearedCols) for (let r = 0; r < N; r++) g[r][c] = null;

  // النقاط: كل خلية ١ + مكافأة التفجير (سطر ١٠ × عدد الأسطر تربيع)
  const gained = shape.cells.length + (clearedLines > 0 ? 10 * clearedLines * clearedLines : 0);
  return { grid: g, clearedRows, clearedCols, clearedLines, gained };
}

/* ------------------------------------------------------------------ */
/* أشكال القطع — مجموعات كلاسيكية بأوزان متعددة                        */
/* ------------------------------------------------------------------ */

function shapeFrom(rows: string[], color: number): PieceShape {
  const cells: [number, number][] = [];
  rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === "#") cells.push([r, c]);
    });
  });
  return { cells, w: rows[0].length, h: rows.length, color };
}

const SHAPE_DEFS: string[][][] = [
  [["#"]],
  [["##"], ["#", "#"]],
  [["###"]],
  [["#", "#", "#"]],
  [["##", "##"]],
  [["###", "###", "###"]],
  [["###.", ".###"]],
  [["##.", ".##"], [".##", "##."]],
  [["#", "#", "##"], ["###", "#.."], ["##", ".#", ".#"], ["..#", "###"]],
  [["###", ".#."]],
  [["##", "#."], ["##", ".#"], ["#.", "##"], [".#", "##"]],
  [["####"]],
  [["#", "#", "#", "#"]],
  [["#####"]],
  [["###", "###"]],
];

export function randomShape(): PieceShape {
  const def = SHAPE_DEFS[Math.floor(Math.random() * SHAPE_DEFS.length)];
  return shapeFrom(def[Math.floor(Math.random() * def.length)], Math.floor(Math.random() * 7));
}
