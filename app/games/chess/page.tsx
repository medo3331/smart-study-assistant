"use client";

import { PieceSvg } from "./PieceSvg";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { PageShell, DataNotice } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  initialGame, legalMoves, makeMove, status, findKing, PIECE_VALUES,
  positionKey, detectDraw, type DrawReason,
  type Color, type GameState, type Move, type Piece, type PieceType,
} from "@/lib/games/chess/engine";
import { toSan } from "@/lib/games/chess/san";
import { AI_LEVELS, AI_PERSONALITIES, type Difficulty, type Personality } from "@/lib/games/chess/ai";
import { computeAiMoveAsync, resetAiWorker } from "@/lib/games/chess/ai-client";
import {
  BOARD_THEMES, PIECE_SETS, boardThemeById,
  loadSettings, saveSettings, DEFAULT_SETTINGS, CHESS_SHOP, CHESS_CHARACTERS, characterById,
  type ChessSettings, type ChessShopItem, type PieceSet,
} from "@/lib/games/chess/boards";
import { playSound } from "@/lib/games/chess/sounds";
import { recordGamePlay } from "@/lib/games/recent";
import BoardView, { type BoardLastMove } from "@/app/games/chess/BoardView";
import PromotionModal from "@/app/games/chess/PromotionModal";

/**
 * Magicly Chess ♟️ — بنمط chess.com: لوحة ثابتة كبيرة، إبراز واضح للمربعات،
 * سجل نقلات مرقّم، أسرى وميزان مادة — ومدرب «ماجِك» 🧙 بيعلّم الطالب أثناء اللعب.
 *
 * Phase 1 (Magic Chess Master Spec): ٨ مستويات AI + ٥ شخصيات لعب،
 * رقع وأطقم قطع وأصوات وإعدادات محفوظة، وحفظ المباريات في «مبارياتي».
 * النتيجة بتنزل للسيرفر عبر `arcade_submit_score` (db/124) — السيرفر بيحسب الـ XP والمكافآت.
 */

type SubmitResult = { xp: number; level: number; best: number; is_record: boolean; coins: number; achievements: string[]; message: string };
type CoachMood = "normal" | "happy" | "warn" | "sad";
type ColorPref = "w" | "b" | "random";
type HistorySnapshot = {
  state: GameState;
  lastMove: BoardLastMove;
  captured: { byPlayer: PieceType[]; byAi: PieceType[] };
  sanList: string[];
  posKeys: string[];
  moveLogLen: number;
};

const DRAW_TEXT: Record<DrawReason, string> = {
  stalemate: "تعادل بالحصر",
  insufficient: "تعادل لعدم كفاية القطع",
  fifty_move: "تعادل بقاعدة ٥٠ نقلة",
  threefold: "تعادل بالتكرار الثلاثي",
};
type HistoryEntry = {
  at: string; won: boolean; draw: boolean; level: number; personality: string;
  score: number; plies: number; result: string;
};

const HISTORY_KEY = "magic-chess-history";
const AR_NAME: Record<PieceType, string> = { p: "بيدق", n: "حصان", b: "فيل", r: "رخ", q: "ملكة", k: "ملك" };

const PIECE_RULES: { g: PieceType; text: string }[] = [
  { g: "p", text: "البيدق — خطوة واحدة لقدام (اتنين من بدايته) ويأكل بالتراخي، ولو وصلك آخر صف بيتحوّل ملكة" },
  { g: "n", text: "الحصان — حركة حرف L وبيقدر ينط فوق القطع" },
  { g: "b", text: "الفيل — قطرية بس، وبيلون واحد طول حياته" },
  { g: "r", text: "الرخ — خطوط مستقيمة طولية وعرضية" },
  { g: "q", text: "الملكة — مستقيم وقطرية (أقوى قطعة في اللعبة)" },
  { g: "k", text: "الملك — مربع واحد في أي اتجاه، ولو اتحاصر (كش مات) خسرت" },
];

function saveHistory(entry: HistoryEntry): void {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const list = raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
    list.unshift(entry);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {
    /* التخزين غير متاح */
  }
}

export default function ChessPage() {
  const { supabase, session } = useAuthUser();
  const [game, setGame] = useState<GameState>(() => initialGame());
  const gameRef = useRef(game); // مرجع حي — الـ AI بيقرأ منه من غير تحديثات جوه الـ setState
  useEffect(() => { gameRef.current = game; }, [game]);

  const [selected, setSelected] = useState<number | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>(3);
  const [personality, setPersonality] = useState<Personality>("default");
  const [colorPref, setColorPref] = useState<ColorPref>("w");
  const [playerColor, setPlayerColor] = useState<Color>("w");
  const aiColor: Color = playerColor === "w" ? "b" : "w";
  const [pendingPromo, setPendingPromo] = useState<{ from: number; to: number } | null>(null);
  const [settings, setSettings] = useState<ChessSettings>(DEFAULT_SETTINGS);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrating settings from localStorage after mount — intentional external-store sync (SSR-safe)
  useEffect(() => { setSettings(loadSettings()); }, []); // إعدادات اللاعب — بعد التحميل (client-only)
  useEffect(() => { recordGamePlay("chess"); }, []); // سجل «اللعبت مؤخرًا» للـ Hub
  useEffect(() => () => { resetAiWorker(); }, []);
  const updateSettings = useCallback((patch: Partial<ChessSettings>) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);
  const theme = boardThemeById(settings.theme);
  const personalityInfo = AI_PERSONALITIES.find((p) => p.id === personality) ?? AI_PERSONALITIES[0];
  const userId = session.status === "ready" ? session.user.id : null;

  const [thinking, setThinking] = useState(false);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [finished, setFinished] = useState(false);
  const [lastMove, setLastMove] = useState<BoardLastMove>(null);
  const [captured, setCaptured] = useState<{ byPlayer: PieceType[]; byAi: PieceType[] }>({ byPlayer: [], byAi: [] });
  const [sanList, setSanList] = useState<string[]>([]);
  const [posKeys, setPosKeys] = useState<string[]>(() => [positionKey(initialGame())]);
  const [past, setPast] = useState<HistorySnapshot[]>([]); // للتراجع مع استرجاع الأسرى وآخر نقلة
  const moveLog = useRef<{ from: number; to: number; promo: string | null }[]>([]); // سجل النقلات الخام — لمراجعة المباراة
  const sessionTokenRef = useRef(0);
  const [coach, setCoach] = useState<{ text: string; mood: CoachMood }>({
    text: "أنا ماجِك 🧙 — العب بالأبيض: دوس على قطعة أو اسحبها، المربعات الملونة هي اللي تقدر تتحرك عليها!",
    mood: "normal",
  });
  const submitted = useRef(false);

  const moves = useMemo(() => legalMoves(game), [game]);
  const st = useMemo(() => status(game), [game]);
  const autoDraw = useMemo(
    () => (st === "checkmate" || st === "stalemate" ? null : detectDraw(game, posKeys)),
    [st, game, posKeys],
  );
  const drawReason: DrawReason | null = st === "stalemate" ? "stalemate" : autoDraw;
  const targets = useMemo(
    () => (selected === null ? [] : moves.filter((m) => m.from === selected)),
    [moves, selected],
  );
  const targetSet = useMemo(() => new Set(targets.map((m) => m.to)), [targets]);
  const checkedKing = useMemo(
    () => (st === "check" || st === "checkmate" ? findKing(game.board, game.turn) : -1),
    [st, game],
  );
  // ميزان المادة — من منظور اللاعب (سواء بيلعب أبيض أو أسود)
  const materialDiff = useMemo(() => {
    let d = 0;
    for (const p of game.board) {
      if (!p || p.t === "k") continue;
      d += p.c === playerColor ? PIECE_VALUES[p.t] : -PIECE_VALUES[p.t];
    }
    return Math.round(d / 100);
  }, [game, playerColor]);

  /** رسالة المدرب — بتتحدث مع الأحداث المهمة */
  const say = useCallback((text: string, mood: CoachMood = "normal") => setCoach({ text, mood }), []);

  // 🛍️ متجر الشطرنج — عناصر premium بالـ Coins (نفس اقتصاد المتجر الموحد)
  const [ownedCosmetics, setOwnedCosmetics] = useState<ReadonlySet<string>>(new Set());
  const [shopBusy, setShopBusy] = useState<string | null>(null);
  const [coinBalance, setCoinBalance] = useState<number | null>(null);
  const refreshCosmetics = useCallback(async () => {
    if (!supabase || !userId) return;
    const ids = CHESS_SHOP.map((i) => i.productId);
    const [invRes, balRes] = await Promise.all([
      supabase.from("coin_inventory").select("item_id").eq("user_id", userId).in("item_id", ids),
      supabase.rpc("coin_balance"),
    ]);
    setOwnedCosmetics(new Set(((invRes.data ?? []) as { item_id: string }[]).map((r) => r.item_id)));
    if (!balRes.error) setCoinBalance(typeof balRes.data === "number" ? balRes.data : Number(balRes.data) || null);
  }, [supabase, userId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- refreshCosmetics is shared with the shop buy flow; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void refreshCosmetics(); }, [refreshCosmetics]);

  const buyCosmetic = useCallback(async (item: ChessShopItem) => {
    if (!supabase || !userId || shopBusy) return;
    setShopBusy(item.productId);
    const { error } = await supabase.rpc("purchase_item", { p_item_id: item.productId });
    setShopBusy(null);
    if (error) { setNote(error.message); return; }
    await refreshCosmetics();
    if (item.kind === "board") updateSettings({ theme: item.targetId });
    else updateSettings({ pieceSet: item.targetId as PieceSet });
    say(`${item.name} بقت معاك! 🎉 اتفضل استخدمها`, "happy");
  }, [supabase, userId, shopBusy, refreshCosmetics, updateSettings, say]);

  // تسجيل النتيجة مرة واحدة عند النهاية — السيرفر بيحسب المكافآت + حفظ المباراة في «مبارياتي»
  const finish = useCallback(async (finalState: GameState, playerWon: boolean, endDrawReason: DrawReason | null = null) => {
    if (submitted.current) return;
    submitted.current = true;
    setFinished(true);
    const draw = endDrawReason !== null || status(finalState) === "stalemate";
    const drawLabel = endDrawReason ? DRAW_TEXT[endDrawReason] : "تعادل بالحصر";
    // حفظ النقلات الخام لصفحة المراجعة (Game Review)
    try { sessionStorage.setItem("magic-chess-review", JSON.stringify({ moves: moveLog.current })); } catch { /* تجاهل */ }
    say(
      playerWon
        ? "كش مات! فزت 🎉 خطتك كانت حلوة — مكافأتك في الطريق!"
        : draw
          ? `${drawLabel} — مباراة محترمة 🤝`
          : "خسرت الجولة دي… بس كل مباراة بتعلّمك حاجة. جرب تاني!",
      playerWon ? "happy" : "sad",
    );
    playSound(playerWon ? "win" : "lose", settings.sound);
    const material = finalState.board.reduce(
      (sum, p) => sum + (p && p.c === playerColor ? { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }[p.t] : 0),
      0,
    );
    const score = playerWon ? 100 + material * 10 : material * 10;
    saveHistory({
      at: new Date().toISOString(),
      won: playerWon,
      draw,
      level: difficulty,
      personality: personalityInfo.label,
      score,
      plies: sanList.length,
      result: playerWon ? "فوز" : draw ? "تعادل" : "خسارة",
    });
    if (!supabase || session.status !== "ready") return;
    const { data, error } = await supabase.rpc("arcade_submit_score", {
      p_game: "chess", p_score: score, p_won: playerWon,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error) setNote(error.message);
    else if (row) setResult(row as SubmitResult);
  }, [supabase, session.status, say, difficulty, personalityInfo, sanList, settings.sound, playerColor]);

  // نهاية المباراة — مات أو حصر أو تعادل رسمي (بغض النظر عن الحالة الوسيطة)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- derived event: reacting to the game-over state transition (checkmate/stalemate/draw); no parent event callback exists
    if (st === "checkmate") void finish(game, game.turn !== playerColor, null);
    else if (drawReason) void finish(game, false, drawReason);
  }, [st, drawReason, game, finish, playerColor]);

  /** نقلة الـ AI — في Web Worker بدون تجميد الواجهة */
  const aiTurn = useCallback((expectedPlayerColor: Color = playerColor) => {
    const token = sessionTokenRef.current;
    setThinking(true);
    void computeAiMoveAsync(gameRef.current, difficulty, personality).then((move) => {
      if (token !== sessionTokenRef.current) {
        setThinking(false);
        return;
      }
      const current = gameRef.current;
      if (
        !move ||
        current.turn === expectedPlayerColor ||
        status(current) === "checkmate" ||
        status(current) === "stalemate"
      ) {
        setThinking(false);
        return;
      }

      const victimType: PieceType | null =
        move.flag === "ep" ? "p" : (current.board[move.to]?.t ?? null);
      const next = makeMove(current, move);
      const san = toSan(current, move, next);
      const nextKey = positionKey(next);
      const snapshot: HistorySnapshot = {
        state: current,
        lastMove,
        captured: { byPlayer: [...captured.byPlayer], byAi: [...captured.byAi] },
        sanList: [...sanList],
        posKeys: [...posKeys],
        moveLogLen: moveLog.current.length,
      };
      setPast((p) => [...p, snapshot]);
      setLastMove({ from: move.from, to: move.to, capture: Boolean(victimType) });
      if (victimType) {
        setCaptured((cap) => ({ ...cap, byAi: [...cap.byAi, victimType] }));
        if (PIECE_VALUES[victimType] >= 300) {
          say(`خسرت ${AR_NAME[victimType]}! 😬 المرة الجاية غطّي قطعك بحتة تانية قبل ما تتحرك`, "warn");
        }
      }
      setSanList((l) => [...l, san]);
      setPosKeys((ks) => [...ks, nextKey]);
      moveLog.current.push({ from: move.from, to: move.to, promo: move.promo ?? null });
      gameRef.current = next;
      setGame(next);
      setThinking(false);
      playSound(victimType ? "capture" : "move", settings.sound);
      if (status(next) === "check") { playSound("check", settings.sound); say("بعد ما كشّيتني، رجّعت الخطر! 👀 خلي بالك من ملكك", "warn"); }
    });
  }, [difficulty, personality, say, settings.sound, playerColor, lastMove, captured, sanList, posKeys]);

  const executePlayerMove = useCallback((move: Move) => {
    const victimType: PieceType | null =
      move.flag === "ep" ? "p" : (game.board[move.to]?.t ?? null);
    const next = makeMove(game, move);
    const san = toSan(game, move, next);
    const nextKey = positionKey(next);
    const nextKeys = [...posKeys, nextKey];
    const snapshot: HistorySnapshot = {
      state: game,
      lastMove,
      captured: { byPlayer: [...captured.byPlayer], byAi: [...captured.byAi] },
      sanList: [...sanList],
      posKeys: [...posKeys],
      moveLogLen: moveLog.current.length,
    };

    setPast((p) => [...p, snapshot]);
    setLastMove({ from: move.from, to: move.to, capture: Boolean(victimType) });
    if (victimType) {
      setCaptured((cap) => ({ ...cap, byPlayer: [...cap.byPlayer, victimType] }));
      say(PIECE_VALUES[victimType] >= 500 ? "أكلت قطعة كبيرة! 🔥 كويس جدًا" : "أكلت قطعة! 👏 كمّل تقدّمك", "happy");
    }
    setSanList((l) => [...l, san]);
    setPosKeys(nextKeys);
    moveLog.current.push({ from: move.from, to: move.to, promo: move.promo ?? null });

    setSelected(null);
    setPendingPromo(null);
    gameRef.current = next;
    setGame(next);

    const nextStatus = status(next);
    if (nextStatus === "checkmate" || nextStatus === "stalemate" || detectDraw(next, nextKeys)) return; // الإنهاء في الـ effect
    playSound(victimType ? "capture" : "move", settings.sound);
    if (nextStatus === "check") { playSound("check", settings.sound); say("كش على ملك الكومبيوتر! 🎉 استنى هروبه وكمّل", "happy"); }
    aiTurn(playerColor);
  }, [game, lastMove, captured, sanList, posKeys, say, settings.sound, aiTurn, playerColor]);

  const onSquare = (sq: number) => {
    if (thinking || finished || pendingPromo || game.turn !== playerColor) return;
    const piece: Piece | null = game.board[sq];

    if (selected !== null) {
      const matching = targets.filter((m) => m.to === sq);
      if (matching.length > 0) {
        if (matching.some((m) => m.promo)) {
          setPendingPromo({ from: selected, to: sq });
          return;
        }
        executePlayerMove(matching[0]);
        return;
      }
    }
    if (piece && piece.c === playerColor) {
      setSelected(sq);
      if (st === "check") say("ملكك في كش! لازم تنقذه الأول — حرّكه أو احجب الخطر", "warn");
    } else {
      setSelected(null);
    }
  };

  const startNewGame = useCallback((pref: ColorPref = colorPref) => {
    sessionTokenRef.current += 1;
    resetAiWorker();
    submitted.current = false;
    const resolvedColor: Color = pref === "random" ? (Math.random() < 0.5 ? "w" : "b") : pref;
    const fresh = initialGame();
    gameRef.current = fresh;
    setPlayerColor(resolvedColor);
    setGame(fresh);
    setSelected(null);
    setPendingPromo(null);
    setResult(null);
    setFinished(false);
    setThinking(false);
    setNote("");
    setLastMove(null);
    setCaptured({ byPlayer: [], byAi: [] });
    setSanList([]);
    setPosKeys([positionKey(fresh)]);
    setPast([]);
    moveLog.current = [];
    if (resolvedColor === "w") {
      say("مباراة جديدة! العب بالأبيض — وأنا معاك خطوة بخطوة 🧙", "normal");
    } else {
      say("مباراة جديدة! أنت الأسود والكمبيوتر هيبدأ بالأبيض 🧙", "normal");
      aiTurn("b");
    }
  }, [colorPref, say, aiTurn]);

  const restart = () => startNewGame(colorPref);

  const canTakeback = !finished && past.some((s) => s.state.turn === playerColor);

  /** تراجع نقلة كاملة (اللاعب + الكمبيوتر) مع استرجاع الأسرى وآخر نقلة */
  const takeback = () => {
    if (!canTakeback) return;
    sessionTokenRef.current += 1;
    resetAiWorker();
    setThinking(false);
    setPendingPromo(null);
    setSelected(null);
    let idx = past.length - 1;
    while (idx > 0 && past[idx].state.turn !== playerColor) idx--;
    const snap = past[idx];
    if (!snap || snap.state.turn !== playerColor) return;
    setPast((p) => p.slice(0, idx));
    moveLog.current = moveLog.current.slice(0, snap.moveLogLen);
    gameRef.current = snap.state;
    setGame(snap.state);
    setLastMove(snap.lastMove);
    setCaptured(snap.captured);
    setSanList(snap.sanList);
    setPosKeys(snap.posKeys);
    say("رجعنا نقلة — فكّر تاني، أنا معاك 💪", "normal");
  };

  return (
    <PageShell
      eyebrow="Magicly Chess"
      title="♟️ شطرنج ماجِك"
      lede="٨ مستويات + ٥ شخصيات لعب، رقع وقطع تختارها — كل فوز بيكسبك XP وأول فوز في اليوم بيكسب 5 Coins."
      action={
        <>
          <Link className="btn btn-marker text-sm" href="/games/chess/online">🌍 العب أونلاين</Link>
          <Link className="btn btn-quiet text-sm" href="/games/chess/puzzles">🧩 الألغاز</Link>
          <Link className="btn btn-quiet text-sm" href="/games/chess/history">📋 مبارياتي</Link>
          {finished && (
            <Link className="btn btn-quiet text-sm" href="/games/chess/review">🔍 راجع المباراة</Link>
          )}
          <button className="btn btn-quiet text-sm" onClick={takeback} disabled={!canTakeback}>↩️ تراجع</button>
          <button className="btn btn-quiet text-sm" onClick={restart}>مباراة جديدة</button>
        </>
      }
    >
      {note && <DataNotice message={note} />}

      {/* 🧙 المدرب ماجِك — بيعلّم أثناء اللعب */}
      <section className="sheet-card flex items-start gap-3 p-4">
        <span className={`text-4xl leading-none transition-transform ${coach.mood === "happy" ? "animate-bounce" : ""}`}>
          {coach.mood === "warn" ? "🧙‍♂️⚠️" : coach.mood === "sad" ? "🧙‍♂️💭" : "🧙‍♂️"}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-marker">ماجِك — مدربك</p>
          <p className="text-sm text-ink">{coach.text}</p>
        </div>
      </section>

      {/* بطاقتا اللاعبين — أعلى: الكمبيوتر · أسفل: أنت (نمط chess.com) */}
      <div className="mx-auto w-fit max-w-full">
        <PlayerCard
          name={`Magicly AI — ${AI_LEVELS[difficulty].label}${personality !== "default" ? ` ${personalityInfo.emoji}` : ""}`}
          emoji="🤖"
          sub={personality !== "default" ? personalityInfo.desc : "بيفكر بالحساب مش بالإحساس"}
          captured={captured.byAi.map((t, i) => (
            <span key={`${t}-${i}`} className="inline-block h-[26px] w-[26px]"><PieceSvg piece={{ t, c: playerColor }} set={settings.pieceSet} /></span>
          ))}
          material={-Math.max(0, materialDiff)}
          active={game.turn === aiColor && !finished}
          thinking={thinking}
        />
      </div>

      {/* اختيار لون اللاعب */}
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <span className="text-xs font-bold text-ink-soft">العب بـ:</span>
        {([
          { id: "w", label: "⬜ الأبيض" },
          { id: "b", label: "⬛ الأسود" },
          { id: "random", label: "🎲 عشوائي" },
        ] as const).map((opt) => (
          <button
            key={opt.id}
            className={`rounded-full px-2.5 py-1 text-xs font-bold transition ${colorPref === opt.id ? "bg-marker/20 text-marker ring-1 ring-marker" : "bg-[var(--panel-tint)] text-ink-soft hover:bg-[var(--tag-bg)]"}`}
            onClick={() => {
              setColorPref(opt.id);
              startNewGame(opt.id);
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* المستويات — ٨ مستويات من مبتدئ لمحترف */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {([1, 2, 3, 4, 5, 6, 7, 8] as Difficulty[]).map((d) => (
          <button
            key={d}
            title={AI_LEVELS[d].desc}
            className={`btn text-sm ${difficulty === d ? "btn-marker" : "btn-quiet"}`}
            onClick={() => setDifficulty(d)}
          >
            {AI_LEVELS[d].label}
          </button>
        ))}
        <span className="tag">
          {finished
            ? st === "checkmate"
              ? (game.turn !== playerColor ? "🎉 كسبت!" : "💀 خسرت")
              : `🤝 ${drawReason ? DRAW_TEXT[drawReason] : "تعادل"}`
            : thinking ? "الكمبيوتر بيفكر…" : "دورك"}
        </span>
      </div>

      {/* شخصيات الـ AI — أسلوب اللعب (نفس القوة، أسلوب مختلف) */}
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <span className="text-xs font-bold text-ink-soft">شخصية الخصم:</span>
        {AI_PERSONALITIES.map((p) => (
          <button
            key={p.id}
            title={p.desc}
            className={`rounded-full px-2.5 py-1 text-xs font-bold transition ${personality === p.id ? "bg-marker/20 text-marker ring-1 ring-marker" : "bg-[var(--panel-tint)] text-ink-soft hover:bg-[var(--tag-bg)]"}`}
            onClick={() => setPersonality(p.id)}
          >
            {p.emoji} {p.label}
          </button>
        ))}
      </div>

      {/* شخصيات Magicly — حضورك جوه عالم الشطرنج */}
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <span className="text-xs font-bold text-ink-soft">شخصيتك:</span>
        {CHESS_CHARACTERS.map((c) => (
          <button
            key={c.id}
            title={c.name}
            className={`rounded-full px-2.5 py-1 text-xs font-bold transition ${settings.character === c.id ? "bg-marker/20 text-marker ring-1 ring-marker" : "bg-[var(--panel-tint)] text-ink-soft hover:bg-[var(--tag-bg)]"}`}
            onClick={() => updateSettings({ character: c.id })}
          >
            {c.emoji} {c.name}
          </button>
        ))}
      </div>

      {/* نتيجة المباراة */}
      {result && (
        <section className="sheet-card space-y-2 p-5">
          <h2 className="h3">{result.is_record ? "🎉 رقم قياسي جديد!" : "نتيجة المباراة"}</h2>
          <p className="text-sm">
            <strong>+{result.xp} XP</strong> · مستوى Arcade {result.level}
            {result.coins > 0 && <> · <strong>+{result.coins} 🪙</strong></>}
          </p>
          {result.achievements?.length > 0 && (
            <p className="text-sm font-bold text-marker">🏅 إنجازات جديدة: {result.achievements.length}</p>
          )}
          <p className="text-xs text-ink-soft">{result.message}</p>
        </section>
      )}

      <div className="mx-auto grid w-full max-w-[764px] gap-3 lg:grid-cols-[minmax(0,1fr)_240px]">
        {/* اللوحة — BoardView المشترك: زحلقة + أكل + أسهم */}
        <div className="mx-auto w-full max-w-[512px] pb-1" dir="ltr">
          <BoardView
            state={game}
            theme={theme}
            pieceSet={settings.pieceSet}
            showLegal={settings.showLegal}
            coords={settings.coords}
            flipped={playerColor === "b" ? !settings.flipped : settings.flipped}
            selected={selected}
            targetSet={targetSet}
            lastMove={lastMove}
            checkedKing={checkedKing}
            onSquare={onSquare}
            myColor={!finished && !pendingPromo && game.turn === playerColor ? playerColor : null}
          />
        </div>
        {/* الجانب — الأسرى والميزان + سجل النقلات + الإعدادات */}
        <aside className="w-[240px] max-w-full space-y-3">
          <section className="sheet-card space-y-2 p-4">
            <h3 className="text-sm font-bold text-ink-soft">الأسرى والميزان</h3>
            <div className="flex flex-wrap items-center gap-1 text-xl">
              {captured.byPlayer.length
                ? captured.byPlayer.map((t, i) => <span key={i} className="inline-block h-[26px] w-[26px]"><PieceSvg piece={{ t, c: aiColor }} set={settings.pieceSet} /></span>)
                : <span className="text-xs text-ink-soft">—</span>}
              {materialDiff > 0 && <span className="mono ml-auto text-xs font-bold text-marker">+{materialDiff}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-1 text-xl">
              {captured.byAi.length
                ? captured.byAi.map((t, i) => <span key={i} className="inline-block h-[26px] w-[26px]"><PieceSvg piece={{ t, c: playerColor }} set={settings.pieceSet} /></span>)
                : <span className="text-xs text-ink-soft">—</span>}
              {materialDiff < 0 && <span className="mono ml-auto text-xs font-bold text-ink-soft">+{-materialDiff}</span>}
            </div>
          </section>
          <section className="sheet-card space-y-1 p-4">
            <h3 className="text-sm font-bold text-ink-soft">سجل النقلات</h3>
            {sanList.length === 0 ? (
              <p className="text-xs text-ink-soft">ابدأ بنقلة بيدق 👋</p>
            ) : (
              <ol className="mono max-h-40 space-y-0.5 overflow-y-auto text-xs text-ink" dir="ltr">
                {Array.from({ length: Math.ceil(sanList.length / 2) }, (_, row) => (
                  <li key={row} className="grid grid-cols-[26px_1fr_1fr] gap-1">
                    <span className="text-ink-soft">{row + 1}.</span>
                    <span className="font-bold">{sanList[row * 2]}</span>
                    <span>{sanList[row * 2 + 1] ?? ""}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* ⚙️ إعدادات الرقعة — بتتحفظ تلقائيًا */}
          <details className="sheet-card p-4">
            <summary className="cursor-pointer list-none text-sm font-bold text-ink-soft">⚙️ إعدادات الرقعة</summary>
            <div className="mt-3 space-y-3 text-sm">
              <label className="block">
                <span className="text-xs font-bold text-ink-soft">الرقعة</span>
                <select
                  className="input mt-1 w-full text-xs"
                  value={settings.theme}
                  onChange={(e) => {
                    const t = boardThemeById(e.target.value);
                    if (t.premium && !ownedCosmetics.has(`chess.board.${t.id}`)) {
                      setNote(`الرقعة دي من متجر الشطرنج — اشتريها بالـ Coins الأول 🛍️ (${CHESS_SHOP.find((i) => i.targetId === t.id)?.price ?? "—"} 🪙)`);
                      return;
                    }
                    updateSettings({ theme: t.id });
                  }}
                >
                  {BOARD_THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}{t.premium && !ownedCosmetics.has(`chess.board.${t.id}`) ? " 🔒" : ""}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-bold text-ink-soft">طقم القطع</span>
                <select
                  className="input mt-1 w-full text-xs"
                  value={settings.pieceSet}
                  onChange={(e) => {
                    const s = PIECE_SETS.find((x) => x.id === e.target.value);
                    if (s?.premium && !ownedCosmetics.has(`chess.set.${s.id}`)) {
                      setNote(`الطقم ده من متجر الشطرنج — اشتريه بالـ Coins الأول 🛍️ (${CHESS_SHOP.find((i) => i.targetId === s.id)?.price ?? "—"} 🪙)`);
                      return;
                    }
                    updateSettings({ pieceSet: e.target.value as ChessSettings["pieceSet"] });
                  }}
                >
                  {PIECE_SETS.map((s) => <option key={s.id} value={s.id}>{s.name}{s.premium && !ownedCosmetics.has(`chess.set.${s.id}`) ? " 🔒" : ""}</option>)}
                </select>
              </label>
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={settings.sound} onChange={(e) => updateSettings({ sound: e.target.checked })} />
                  🔊 الأصوات
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={settings.showLegal} onChange={(e) => updateSettings({ showLegal: e.target.checked })} />
                  🟩 إظهار النقلات الممكنة
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={settings.coords} onChange={(e) => updateSettings({ coords: e.target.checked })} />
                  #️⃣ إظهار الإحداثيات
                </label>
              </div>
              <button className="btn btn-quiet w-full text-xs" onClick={() => updateSettings({ flipped: !settings.flipped })}>
                🔄 قلب الرقعة
              </button>
            </div>
          </details>

          {/* 🛍️ متجر الشطرنج — عناصر premium بالـ Magic Coins */}
          <details className="sheet-card p-4">
            <summary className="cursor-pointer list-none text-sm font-bold text-ink-soft">
              🛍️ متجر الشطرنج {coinBalance !== null && <span className="mono text-xs text-marker">· {coinBalance} 🪙</span>}
            </summary>
            <p className="mt-2 text-xs text-ink-soft">شرا واحد = ملكية دائمة — بتتظبط من نفس رصيد Magic Coins بتاعك.</p>
            <div className="mt-3 space-y-2">
              {CHESS_SHOP.map((item) => {
                const isOwned = ownedCosmetics.has(item.productId);
                return (
                  <div key={item.productId} className="flex items-center justify-between gap-2 rounded-xl border border-black/10 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">{item.name}</p>
                      <p className="text-xs text-ink-soft">{item.price} 🪙 · {item.rarity === "legendary" ? "أسطوري" : item.rarity === "epic" ? "أيبك" : "نادر"}</p>
                    </div>
                    {isOwned ? (
                      <button
                        className="btn btn-quiet shrink-0 text-xs"
                        onClick={() => {
                          if (item.kind === "board") updateSettings({ theme: item.targetId });
                          else updateSettings({ pieceSet: item.targetId as PieceSet });
                          say(`${item.name} اتشغّلت! 🎉`, "happy");
                        }}
                      >
                        استخدمها
                      </button>
                    ) : (
                      <button
                        className="btn btn-marker shrink-0 text-xs"
                        disabled={shopBusy === item.productId || session.status !== "ready"}
                        onClick={() => void buyCosmetic(item)}
                      >
                        {shopBusy === item.productId ? "…" : "اشتري"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </details>
        </aside>
      </div>

      <PlayerCard
        name="أنت"
        emoji={characterById(settings.character).emoji}
        sub={`${playerColor === "w" ? "الأبيض" : "الأسود"} — دوس أو اسحب قطعة`}
        captured={captured.byPlayer.map((t, i) => (
          <span key={`${t}-${i}`} className="inline-block h-[26px] w-[26px]"><PieceSvg piece={{ t, c: aiColor }} set={settings.pieceSet} /></span>
        ))}
        material={Math.max(0, materialDiff)}
        active={game.turn === playerColor && !finished}
        thinking={false}
      />

      {pendingPromo && (
        <PromotionModal
          color={playerColor}
          pieceSet={settings.pieceSet}
          onSelect={(promoType) => {
            const chosen = moves.find(
              (m) => m.from === pendingPromo.from && m.to === pendingPromo.to && m.promo === promoType,
            );
            if (chosen) executePlayerMove(chosen);
            else setPendingPromo(null);
          }}
          onCancel={() => {
            setPendingPromo(null);
            setSelected(null);
          }}
        />
      )}

      {/* التعليمات — دايمًا ظاهرة */}
      <section className="sheet-card space-y-2 p-5">
        <h2 className="h3">📖 إزاي تلعب — التعليمات</h2>
        <ol className="list-inside list-decimal space-y-1.5 text-sm text-ink">
          <li>انت الأبيض — <strong>الأبيض بيبدأ دايمًا</strong>. دوس على أي قطعة بيضاء.</li>
          <li>المربعات <span className="mx-1 inline-block h-3 w-3 rounded-sm bg-[#a3c98a] align-middle" /> الخضرا = حركات قانونية لقطعتك · <span className="mx-1 inline-block h-3 w-3 rounded-sm bg-[#d98d7c] align-middle" /> الحمرا = أكل قطعة عدو.</li>
          <li>المربع <span className="mx-1 inline-block h-3 w-3 rounded-sm bg-[#f2e394] align-middle" /> الأصفر = آخر نقلة اتحركت — تابعها.</li>
          <li>الدايرة الحمرا حوالين الملك = <strong>كش</strong> — لازم تنقذه فورًا.</li>
          <li>الفوز = <strong>كش مات</strong> (الملك مهدد ومفيش مخرج). تعادل بالحصر لو مفيش حركات ومفيش كش.</li>
          <li>ملحوظة: <strong>غالبًا ما تنسّلش ملكتك</strong> في البداية — طلّع الفيل والحصان الأول، وبيّت (Castling) بيوفر ملكك بسرعة.</li>
        </ol>
        <details className="group mt-2">
          <summary className="cursor-pointer list-none text-sm font-bold text-ink-soft">
            🎓 تفاصيل حركة كل قطعة <span className="inline-block transition-transform group-open:rotate-90">▸</span>
          </summary>
          <div className="mt-3 space-y-2 text-sm text-ink">
            {PIECE_RULES.map(({ g, text }) => (
              <p key={g} className="flex items-start gap-2">
                <span className="inline-block h-6 w-6 shrink-0"><PieceSvg piece={{ t: g, c: "w" }} set="classic" /></span>
                <span>{text}</span>
              </p>
            ))}
            <p>🏰 <strong>التبييت:</strong> الملك مربعين ناحية الرخ لو الاتنين ماتحركوش، المربعات بينهم فاضية، والمربعات اللي بيعدي عليها مش مهاومة.</p>
            <p>⚔️ <strong>الأخذ بالتجاوز (En Passant):</strong> بيدقك ياكل بيدق عدو نط نقلة مزدوجة جنبه — في نفس النقلة بس.</p>
            <p className="text-xs text-ink-soft">في Magicly: كل مباراة XP — أول فوز في اليوم = 5 🪙</p>
          </div>
        </details>
      </section>
    </PageShell>
  );
}

/** بطاقة لاعب — أعلى/أسفل اللوحة بنمط chess.com */
function PlayerCard({ name, emoji, sub, captured, material, active, thinking }: {
  name: string; emoji: string; sub: string; captured: React.ReactNode[];
  material: number; active: boolean; thinking: boolean;
}) {
  return (
    <div className={`sheet-card flex w-full items-center gap-3 px-4 py-2.5 transition ${active ? "border-marker/70" : ""}`}>
      <span className={`text-2xl ${thinking ? "animate-pulse" : ""}`}>{emoji}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold">{name} {active && <span className="text-marker">• دورُه</span>}</p>
        <p className="truncate text-xs text-ink-soft">{sub}</p>
      </div>
      <div className="flex max-w-[45%] flex-wrap items-center gap-0.5 text-lg leading-none">{captured}</div>
      {material > 0 && <span className="mono text-xs font-bold text-marker">+{material}</span>}
    </div>
  );
}
