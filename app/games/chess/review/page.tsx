"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  initialGame, status, findKing,
  type GameState,
} from "@/lib/games/chess/engine";
import {
  analyzeOne, CLASS_LABEL, CLASS_EMOJI, type ReviewedMove, type MoveClass,
} from "@/lib/games/chess/review";
import { BOARD_THEMES, boardThemeById, loadSettings, type ChessSettings } from "@/lib/games/chess/boards";
import BoardView, { type BoardLastMove } from "@/app/games/chess/BoardView";

/**
 * 🔍 Game Review — مراجعة المباراة نقلة بنقلة (Phase 5).
 *
 * بيقرأ النقلات من sessionStorage (بتتحط عند نهاية المباراة أو من «مبارياتي»)،
 * بيحللها بعمق 3 بمحركنا على جهاز المستخدم — تصنيف كل نقلة + دقة الطرفين
 * + أسوأ اللحظات + «اشرح غلطتي» على أي نقلة.
 */

const REVIEW_KEY = "magic-chess-review";

type ReviewPayload = { moves: { from: number; to: number; promo?: string | null }[] };

const CLASS_STYLE: Record<MoveClass, string> = {
  brilliant: "bg-fuchsia-500/15 text-fuchsia-600",
  best: "bg-emerald-500/15 text-emerald-600",
  good: "bg-ink/5 text-ink",
  inaccuracy: "bg-yellow-500/15 text-yellow-600",
  mistake: "bg-orange-500/15 text-orange-600",
  blunder: "bg-red-500/15 text-red-600",
};

function accuracy(reviews: ReviewedMove[], side: "w" | "b"): number {
  const mine = reviews.filter((r) => r.side === side);
  if (mine.length === 0) return 0;
  const avgLoss = mine.reduce((s, r) => s + r.loss, 0) / mine.length;
  return Math.max(0, Math.min(100, Math.round(100 - avgLoss * 0.35)));
}

export default function ChessReviewPage() {
  const { supabase, session } = useAuthUser();
  const searchParams = useSearchParams();
  const [payload, setPayload] = useState<ReviewPayload | null>(null);
  const [phase, setPhase] = useState<"ready" | "analyzing" | "done">("ready");
  const [progress, setProgress] = useState(0);
  const [reviews, setReviews] = useState<ReviewedMove[]>([]);
  const [states, setStates] = useState<GameState[]>([]);
  const [cursor, setCursor] = useState(0); // موقع العرض (0 = البداية)
  const [openPly, setOpenPly] = useState<number | null>(null);
  const [settings, setSettings] = useState<ChessSettings | null>(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(REVIEW_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrating last match payload from sessionStorage after mount — intentional external-store sync (SSR-safe)
      if (raw) setPayload(JSON.parse(raw) as ReviewPayload);
    } catch { /* مفيش مباراة */ }
    setSettings(loadSettings());
  }, []);

  // مراجعة مباراة أونلاين بالـ id — ?game=<uuid> من صفحة «مبارياتي»
  const gameId = searchParams.get("game");
  useEffect(() => {
    if (!gameId || !supabase || session.status !== "ready") return;
    void (async () => {
      const { data, error } = await supabase
        .from("chess_games")
        .select("moves")
        .eq("id", gameId)
        .single();
      if (error || !data) return;
      const moves = ((data as { moves: unknown }).moves ?? []) as ReviewPayload["moves"];
      if (moves.length > 0) setPayload({ moves });
    })();
  }, [gameId, supabase, session]);

  const runAnalysis = useCallback(async (moves: ReviewPayload["moves"]) => {
    setPhase("analyzing");
    setProgress(0);
    const results: ReviewedMove[] = [];
    const built: GameState[] = [initialGame()];
    let state = built[0];

    for (let i = 0; i < moves.length; i++) {
      const r = analyzeOne(state, moves[i], i + 1);
      if (!r) break; // بيانات تالفة — نوقف باللي اتحلل
      results.push(r.review);
      state = r.next;
      built.push(state);
      setProgress(Math.round(((i + 1) / moves.length) * 100));
      // فتحة للواجهة — شريط التقدم يتحرك
      await new Promise((res) => setTimeout(res, 0));
      if (status(state) === "checkmate" || status(state) === "stalemate") break;
    }

    setReviews(results);
    setStates(built);
    setCursor(0);
    setPhase("done");
  }, []);

  const accuracyW = useMemo(() => accuracy(reviews, "w"), [reviews]);
  const accuracyB = useMemo(() => accuracy(reviews, "b"), [reviews]);
  const worst = useMemo(
    () => reviews.filter((r) => r.cls === "blunder" || r.cls === "mistake").sort((a, b) => b.loss - a.loss).slice(0, 3),
    [reviews],
  );

  const shown = cursor > 0 ? reviews[cursor - 1] : null;
  const shownState = states[cursor] ?? initialGame();
  const checkedKing = (status(shownState) === "check" || status(shownState) === "checkmate")
    ? findKing(shownState.board, shownState.turn) : -1;

  return (
    <PageShell
      eyebrow="Magicly Chess"
      title="🔍 مراجعة المباراة"
      lede="تحليل كل نقلة — التصنيف والدقة وأسوأ اللحظات، و«اشرح غلطتي» على أي نقلة."
      action={<Link className="btn btn-quiet text-sm" href="/games/chess">♟️ رجوع للشطرنج</Link>}
    >
      {!payload ? (
        <section className="sheet-card space-y-2 p-6 text-center">
          <p className="text-4xl">🔍</p>
          <p className="text-sm font-bold">مفيش مباراة محمّلة للمراجعة</p>
          <p className="text-xs text-ink-soft">إلعب مباراة (ضد الكمبيوتر أو أونلاين) ودوس «راجع المباراة» بعد نهايتها — أو افتحها من «مبارياتي».</p>
          <Link className="btn btn-marker mx-auto w-fit text-sm" href="/games/chess">ابدأ مباراة</Link>
        </section>
      ) : phase === "analyzing" ? (
        <section className="sheet-card space-y-3 p-8 text-center">
          <p className="animate-pulse text-4xl">🧠</p>
          <p className="font-bold">ماجِك بيحلل المباراة… {progress}%</p>
          <div className="mx-auto h-2 w-64 overflow-hidden rounded-full bg-[var(--tag-bg)]">
            <div className="h-full bg-marker transition-all" style={{ width: `${progress}%` }} />
          </div>
        </section>
      ) : phase === "ready" ? (
        <section className="sheet-card space-y-3 p-8 text-center">
          <p className="text-4xl">🧠</p>
          <p className="font-bold">جاهز نراجع مباراتك؟ ({payload.moves.length} نقلة)</p>
          <p className="text-xs text-ink-soft">التحليل بيشتغل على جهازك — ممكن ياخد ثواني.</p>
          <button className="btn btn-marker mx-auto w-fit" onClick={() => void runAnalysis(payload.moves)}>
            ابدأ التحليل
          </button>
        </section>
      ) : (
        <>
          {/* الدقة */}
          <section className="grid grid-cols-2 gap-2 text-center">
            <div className="sheet-card p-4">
              <p className="text-xs text-ink-soft">دقتك (الأبيض)</p>
              <p className="mono text-3xl font-bold text-marker">{accuracyW}%</p>
              <p className="text-xs text-ink-soft">
                ⭐ {reviews.filter((r) => r.side === "w" && r.cls === "best").length} نقلة أفضل
                {reviews.some((r) => r.side === "w" && r.cls === "brilliant") && (
                  <> · 🤯 {reviews.filter((r) => r.side === "w" && r.cls === "brilliant").length} أسطورية</>
                )}
              </p>
            </div>
            <div className="sheet-card p-4">
              <p className="text-xs text-ink-soft">دقة الخصم (الأسود)</p>
              <p className="mono text-3xl font-bold">{accuracyB}%</p>
              <p className="text-xs text-ink-soft">
                ⭐ {reviews.filter((r) => r.side === "b" && r.cls === "best").length} نقلة أفضل
                {reviews.some((r) => r.side === "b" && r.cls === "brilliant") && (
                  <> · 🤯 {reviews.filter((r) => r.side === "b" && r.cls === "brilliant").length} أسطورية</>
                )}
              </p>
            </div>
          </section>

          {/* أسوأ اللحظات */}
          {worst.length > 0 && (
            <section className="sheet-card space-y-2 p-5">
              <h2 className="h3">⚠️ أهم اللحظات — اضغط للانتقال والشرح</h2>
              {worst.map((r) => (
                <button
                  key={r.ply}
                  className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-right transition hover:bg-[var(--panel-tint)]"
                  onClick={() => { setCursor(r.ply); setOpenPly(r.ply); }}
                >
                  <span>{CLASS_EMOJI[r.cls]}</span>
                  <span className="mono text-sm font-bold" dir="ltr">{r.san}</span>
                  <span className="text-xs text-ink-soft">النقلة {r.ply} · {CLASS_LABEL[r.cls]}</span>
                </button>
              ))}
            </section>
          )}

          {/* الرقعة + التحكم */}
          <div className="mx-auto w-full max-w-[512px] pb-1" dir="ltr">
            <BoardView
              state={shownState}
              theme={settings ? boardThemeById(settings.theme) : BOARD_THEMES[0]}
              pieceSet={settings?.pieceSet ?? "classic"}
              showLegal={false}
              coords={settings?.coords ?? true}
              flipped={shown?.side === "b"}
              lastMove={shown ? { from: shown.from, to: shown.to, capture: false } satisfies BoardLastMove : null}
              checkedKing={checkedKing}
              bestArrow={shown?.best ?? null}
            />
          </div>
          <div className="flex items-center justify-center gap-2">
            <button className="btn btn-quiet text-sm" onClick={() => setCursor(Math.max(0, cursor - 1))} disabled={cursor === 0}>◀ السابقة</button>
            <span className="tag">{cursor} / {reviews.length}</span>
            <button className="btn btn-quiet text-sm" onClick={() => setCursor(Math.min(reviews.length, cursor + 1))} disabled={cursor >= reviews.length}>التالية ▶</button>
          </div>

          {/* قايمة النقلات بالتصنيف + اشرح غلطتي */}
          <section className="sheet-card space-y-1 p-5">
            <h2 className="h3">نقلات المباراة — دوس على أي نقلة يشرحها ماجِك 🧙</h2>
            <div className="grid gap-1 sm:grid-cols-2">
              {reviews.map((r) => (
                <div key={r.ply} className="rounded-xl border border-black/10 px-3 py-2">
                  <button
                    className="flex w-full items-center gap-2 text-right"
                    onClick={() => { setCursor(r.ply); setOpenPly(openPly === r.ply ? null : r.ply); }}
                  >
                    <span>{CLASS_EMOJI[r.cls]}</span>
                    <span className="mono text-sm" dir="ltr">{r.san}</span>
                    <span className={`mr-auto rounded-full px-2 py-0.5 text-xs font-bold ${CLASS_STYLE[r.cls]}`}>{CLASS_LABEL[r.cls]}</span>
                  </button>
                  {openPly === r.ply && (
                    <p className="mt-2 border-t border-black/5 pt-2 text-xs text-ink">
                      🧙 {r.explanation}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </PageShell>
  );
}
