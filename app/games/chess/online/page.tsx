"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { PageShell, DataNotice } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  makeMove, status, findKing, legalMoves,
  type GameState, type Piece,
} from "@/lib/games/chess/engine";
import {
  TIME_CONTROLS, CATEGORY_NAMES, formatClock, remainingMs, rankFor,
  type ChessCategory, type ChessGameRow, type ChessRatingsRow, type TimeControl,
} from "@/lib/games/chess/online";
import {
  BOARD_THEMES, boardThemeById, loadSettings, type ChessSettings,
} from "@/lib/games/chess/boards";
import { playSound } from "@/lib/games/chess/sounds";
import BoardView, { type BoardLastMove } from "@/app/games/chess/BoardView";

/**
 * 🌍 Magic Chess Online — Phase 2 + 3 (Master Spec).
 *
 * تبويبان:
 *   - 🔍 سريع: matchmaking بالطابور (chess_join_queue — db/125).
 *   - 🚪 غرفة خاصة: غرفة بكود/لينك تدعى بها صاحبك (chess_rooms — db/126)،
 *     بتنضم وهو يفتح اللينك — والمباراة بتتعمل فورًا.
 *
 * كل نقلة بتتحقق على السيرفر بمحرك الشطرنج عبر /api/chess/move —
 * والعميل عمره ما يكتب على المباراة مباشرة.
 */

type Tab = "quick" | "room";

export default function ChessOnlinePage() {
  const { supabase, session } = useAuthUser();
  const userId = session.status === "ready" ? session.user.id : null;

  const [tab, setTab] = useState<Tab>("quick");
  const [phase, setPhase] = useState<"choose" | "queue" | "roomWait" | "game">("choose");
  const [tc, setTc] = useState<TimeControl>(TIME_CONTROLS[1]); // Blitz 5+0
  const [rated, setRated] = useState(true);
  const [gameId, setGameId] = useState<string | null>(null);
  const [game, setGame] = useState<ChessGameRow | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [myRatings, setMyRatings] = useState<ChessRatingsRow | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [note, setNote] = useState("");
  const [settings, setSettings] = useState<ChessSettings | null>(null);
  const [room, setRoom] = useState<{ id: string; code: string } | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [copied, setCopied] = useState(false);
  const submittedRef = useRef(false);
  const prevGameRef = useRef<ChessGameRow | null>(null);
  const suppressSoundRef = useRef(false);

  const [lastMove, setLastMove] = useState<BoardLastMove>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrating settings from localStorage after mount — intentional external-store sync (SSR-safe)
  useEffect(() => { setSettings(loadSettings()); }, []);

  /** لوني في المباراة */
  const myColor = useCallback((g: ChessGameRow, uid: string | null): "w" | "b" =>
    g.black === uid ? "b" : "w", []);

  /** تحميل المباراة + استخراج آخر نقلة (زحلقة/أكل) + أصوات حركة الخصم */
  const refreshGame = useCallback(async (id: string) => {
    const { data, error } = await supabase
      .from("chess_games")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return null;
    const g = data as ChessGameRow;
    const prev = prevGameRef.current;

    if (g.moves.length > (prev?.moves.length ?? 0)) {
      const last = g.moves[g.moves.length - 1];
      const wasMyTurn = prev && prev.state.turn === myColor(prev, userId);
      const pieceCount = (b: ChessGameRow["state"]["board"]) => b.filter(Boolean).length;
      setLastMove({
        from: last.from, to: last.to,
        capture: pieceCount(g.state.board) < pieceCount(prev?.state.board ?? g.state.board),
      });
      // صوت حركة الخصم — لو ماجينا من نقلة أنا (sendMove بيكتم الصوت)
      if (wasMyTurn && !suppressSoundRef.current && settings?.sound) {
        playSound(pieceCount(g.state.board) < pieceCount(prev!.state.board) ? "capture" : "move", true);
        if (status(g.state as unknown as GameState) === "check") playSound("check", true);
      }
      suppressSoundRef.current = false;
    } else if (g.moves.length === 0) {
      setLastMove(null);
    }
    prevGameRef.current = g;
    setGame(g);
    return g;
  }, [supabase, userId, settings?.sound, myColor]);

  const refreshRatings = useCallback(async () => {
    if (!userId) return;
    const { data } = await supabase
      .from("chess_ratings")
      .select("bullet, blitz, rapid, classical, wins, losses, draws")
      .eq("user_id", userId)
      .maybeSingle();
    if (data) setMyRatings(data as ChessRatingsRow);
  }, [supabase, userId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- refreshRatings is shared with game-end flows; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void refreshRatings(); }, [refreshRatings]);

  const enterGame = useCallback(async (gid: string) => {
    setGameId(gid);
    const g = await refreshGame(gid);
    if (g) setPhase("game");
  }, [refreshGame]);

  /** الطابور — جولة كل 2.5s: بتجيب مباراة قديمة شغالة (إعادة اتصال)
   *  أو خصم جديد، ولو مفيش بتسجلني — RPC idempotent */
  const pollQueue = useCallback(async () => {
    if (session.status !== "ready") return;
    const { data, error } = await supabase.rpc("chess_join_queue", {
      p_category: tc.category,
      p_initial_seconds: tc.initialSeconds,
      p_increment_seconds: tc.incrementSeconds,
      p_rated: rated,
    });
    if (error) { setNote(error.message); return; }
    const gid = Array.isArray(data) ? data[0] : data;
    if (gid) await enterGame(gid as string);
  }, [supabase, tc, rated, session.status, enterGame]);

  useEffect(() => {
    if (phase !== "queue") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial queue poll before the interval tick; all setStates resolve after await (async) — the rule cannot see await
    void pollQueue();
    const id = window.setInterval(() => void pollQueue(), 2500);
    return () => window.clearInterval(id);
  }, [phase, pollQueue]);

  /** الغرفة — جولة كل 2.5s: المضيف مستني الضيف، والضيف بينضم أول نداء */
  const pollRoom = useCallback(async (roomId: string) => {
    if (session.status !== "ready") return;
    const { data, error } = await supabase.rpc("chess_room_poll", { p_room_id: roomId });
    if (error) {
      setNote(error.message.includes("ROOM_CLOSED") ? "الغرفة اتقفلت — جرّب غرفة جديدة." : error.message);
      setPhase("choose");
      return;
    }
    const gid = Array.isArray(data) ? data[0] : data;
    if (gid) await enterGame(gid as string);
  }, [supabase, session.status, enterGame]);

  useEffect(() => {
    if (phase !== "roomWait" || !room) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial room poll before the interval tick; all setStates resolve after await (async) — the rule cannot see await
    void pollRoom(room.id);
    const id = window.setInterval(() => void pollRoom(room.id), 2500);
    return () => window.clearInterval(id);
  }, [phase, room, pollRoom]);

  // دعوة من لينك — /games/chess/online?room=CODE
  useEffect(() => {
    if (session.status !== "ready") return;
    const code = new URLSearchParams(window.location.search).get("room");
    if (!code) return;
    void (async () => {
      const { data: roomId, error } = await supabase.rpc("chess_room_by_code", { p_code: code });
      if (error || !roomId) { setNote("الغرفة مش موجودة أو اتقفلت."); return; }
      setTab("room");
      setRoom({ id: (Array.isArray(roomId) ? roomId[0] : roomId) as string, code: code.toUpperCase() });
      setPhase("roomWait");
    })();
    // مرة واحدة عند الدخول
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.status]);

  // الساعة — tick محلي كل 250ms أثناء المباراة
  useEffect(() => {
    if (phase !== "game") return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [phase]);

  // متابعة المباراة — جولة كل 1.5s
  useEffect(() => {
    if (phase !== "game" || !gameId) return;
    const id = window.setInterval(async () => {
      const g = await refreshGame(gameId);
      if (g && g.status === "finished" && !submittedRef.current) {
        submittedRef.current = true;
        // حفظ النقلات الخام لصفحة المراجعة (Game Review)
        try { sessionStorage.setItem("magic-chess-review", JSON.stringify({ moves: g.moves })); } catch { /* تجاهل */ }
        const won = g.result !== "draw" && g.result && userId
          ? (g.result === "white" ? g.white === userId : g.black === userId)
          : false;
        playSound(won ? "win" : "lose", settings?.sound ?? false);
        void refreshRatings();
      }
    }, 1500);
    return () => window.clearInterval(id);
  }, [phase, gameId, refreshGame, refreshRatings, settings?.sound, userId]);

  // انتهاء وقت من على الساعة — المطالبة من السيرفر (بيتحقق بالحساب)
  useEffect(() => {
    if (phase !== "game" || !game || game.status !== "active" || !gameId || !userId) return;
    const rem = remainingMs(game, Date.now());
    const moverMs = game.state.turn === "w" ? rem.white : rem.black;
    if (moverMs > 0) return;
    void (async () => {
      const { data } = await supabase.rpc("chess_claim_timeout", { p_game_id: gameId });
      await refreshGame(gameId);
      if (data && data !== "not_expired" && !submittedRef.current) {
        submittedRef.current = true;
        void refreshRatings();
      }
    })();
  }, [phase, game, gameId, userId, supabase, refreshGame, refreshRatings]);

  const leaveQueue = async () => {
    await supabase.rpc("chess_leave_queue", {
      p_category: tc.category, p_initial_seconds: tc.initialSeconds,
      p_increment_seconds: tc.incrementSeconds, p_rated: rated,
    });
    setPhase("choose");
  };

  const createRoom = async () => {
    if (session.status !== "ready") return;
    const { data, error } = await supabase.rpc("chess_room_create", {
      p_category: tc.category, p_initial_seconds: tc.initialSeconds,
      p_increment_seconds: tc.incrementSeconds, p_rated: rated,
    });
    if (error) { setNote(error.message); return; }
    const row = Array.isArray(data) ? data[0] : data;
    if (row) {
      setRoom({ id: (row as { room_id: string }).room_id, code: (row as { code: string }).code });
      setCopied(false);
      setPhase("roomWait");
    }
  };

  const joinRoom = async () => {
    if (session.status !== "ready" || !joinCode.trim()) return;
    const { data: roomId, error: findErr } = await supabase.rpc("chess_room_by_code", { p_code: joinCode.trim() });
    if (findErr || !roomId) { setNote("مفيش غرفة مفتوحة بالكود ده."); return; }
    const rid = (Array.isArray(roomId) ? roomId[0] : roomId) as string;
    setRoom({ id: rid, code: joinCode.trim().toUpperCase() });
    setPhase("roomWait");
  };

  const resign = async () => {
    if (!gameId) return;
    await supabase.rpc("chess_resign", { p_game_id: gameId });
    await refreshGame(gameId);
    if (!submittedRef.current) { submittedRef.current = true; void refreshRatings(); }
  };

  /** النقلة — عبر السيرفر (تحقق كامل) */
  const sendMove = async (from: number, to: number, promo?: string) => {
    if (!gameId) return false;
    const res = await fetch("/api/chess/move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId, from, to, promo }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      if (json?.code === "NOT_YOUR_TURN" || json?.code === "ILLEGAL_MOVE") setSelected(null);
      else if (json?.error) setNote(json.error);
      return false;
    }
    suppressSoundRef.current = true; // الصوت اتشغل من التطبيق المتفائل
    await refreshGame(gameId);
    return true;
  };

  /** 🔄 Rematch — تحدي جديد لنفس الخصم بنفس الإعدادات */
  const rematch = async () => {
    if (!gameId) return;
    const { data, error } = await supabase.rpc("chess_rematch", { p_game_id: gameId });
    if (error) { setNote(error.message); return; }
    const rid = (Array.isArray(data) ? data[0] : data) as string;
    if (rid) {
      // نجيب كود الغرفة عشان نبعت الدعوة
      const { data: roomRow } = await supabase.from("chess_rooms").select("code").eq("id", rid).maybeSingle();
      setRoom({ id: rid, code: (roomRow as { code: string } | null)?.code ?? "——" });
      setCopied(false);
      submittedRef.current = false;
      setLastMove(null);
      prevGameRef.current = null;
      setPhase("roomWait");
    }
  };

  const st = useMemo(() => (game ? status(game.state as unknown as GameState) : "playing"), [game]);

  const onSquare = async (sq: number) => {
    if (!game || game.status !== "active" || !userId) return;
    const color = myColor(game, userId);
    if (game.state.turn !== color) return;
    const state = game.state as unknown as GameState;

    if (selected !== null) {
      const move = legalMoves(state).find((m) => m.from === selected && m.to === sq);
      if (move) {
        const promo = move.promo ? "q" : undefined;
        const victim = state.board[move.to];
        const optimistic = makeMove(state, promo ? { ...move, promo: "q" } : move);
        setGame({ ...game, state: optimistic as unknown as ChessGameRow["state"] });
        setSelected(null);
        if (settings?.sound) {
          playSound(victim ? "capture" : "move", true);
          if (status(optimistic) === "check") playSound("check", true);
        }
        setLastMove({ from: move.from, to: move.to, capture: Boolean(victim) });
        await sendMove(move.from, move.to, promo);
        return;
      }
    }
    const piece: Piece | null = state.board[sq];
    if (piece && piece.c === myColor(game, userId)) setSelected(sq);
    else setSelected(null);
  };

  const theme = settings ? boardThemeById(settings.theme) : BOARD_THEMES[0];
  const pieceSet = settings?.pieceSet ?? "classic";

  const ratingFor = (c: ChessCategory | undefined) =>
    !myRatings || !c ? null : c === "bullet" ? myRatings.bullet : c === "blitz" ? myRatings.blitz : c === "rapid" ? myRatings.rapid : myRatings.classical;

  const color = game && userId ? myColor(game, userId) : "w";
  const flipped = color === "b"; // قلب تلقائي — الأسود بيشوف نفسه تحت
  const rem = game ? remainingMs(game, now) : null;
  const myTurn = Boolean(game && userId && game.state.turn === color && game.status === "active");
  const checkedKing = useMemo(() => {
    if (!game || (st !== "check" && st !== "checkmate")) return -1;
    return findKing((game.state as unknown as GameState).board, game.state.turn);
  }, [game, st]);
  const targetSet = useMemo(() => {
    if (!game || selected === null || !userId || !myTurn) return new Set<number>();
    try {
      return new Set(
        legalMoves(game.state as unknown as GameState)
          .filter((m) => m.from === selected)
          .map((m) => m.to),
      );
    } catch {
      return new Set<number>();
    }
  }, [game, selected, userId, myTurn]);

  return (
    <PageShell
      eyebrow="Magicly Chess"
      title="🌍 شطرنج أونلاين"
      lede="العب ضد طلبة حقيقيين — سريع أو غرفة خاصة لصاحبك، وRating مستقل لكل فئة وقت."
      action={
        <>
          <Link className="btn btn-quiet text-sm" href="/games/chess/leaderboard">🏆 المتصدرون</Link>
          <Link className="btn btn-quiet text-sm" href="/games/chess">♟️ رجوع للشطرنج</Link>
        </>
      }
    >
      {note && <DataNotice message={note} />}

      {/* المباراة نفسها — فوق التبويبات */}
      {phase === "game" && game ? (
        <>
          <div className="mx-auto w-fit max-w-full">
            <ClockCard
              label={color === "w" ? "الخصم (الأسود)" : "الخصم (الأبيض)"}
              ms={rem ? (color === "w" ? rem.black : rem.white) : 0}
              active={game.status === "active" && game.state.turn !== color}
            />
          </div>

          <div className="mx-auto w-full max-w-[512px] pb-1" dir="ltr">
            <BoardView
              state={game.state as unknown as GameState}
              theme={theme}
              pieceSet={pieceSet}
              showLegal={settings?.showLegal ?? true}
              coords={settings?.coords ?? true}
              flipped={flipped}
              selected={selected}
              targetSet={targetSet}
              lastMove={lastMove}
              checkedKing={checkedKing}
              onSquare={(sq) => void onSquare(sq)}
              myColor={myTurn ? color : null}
            />
          </div>

          <div className="mx-auto w-fit max-w-full">
            <ClockCard
              label={color === "w" ? "أنت (الأبيض)" : "أنت (الأسود)"}
              ms={rem ? (color === "w" ? rem.white : rem.black) : 0}
              active={game.status === "active" && game.state.turn === color}
            />
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="tag">{game.status !== "active" ? "انتهت المباراة" : myTurn ? "دورك" : "دور الخصم"}</span>
            {game.status === "active" && (
              <button className="btn btn-quiet text-sm" onClick={resign}>🏳️ استسلام</button>
            )}
            <span className="text-xs text-ink-soft">
              {CATEGORY_NAMES[game.category]} · {Math.round(game.initial_seconds / 60)}+{game.increment_seconds} · {game.rated ? "مرتبة 🏆" : "ودية"}
            </span>
          </div>

          {/* النتيجة + Rematch */}
          {game.status === "finished" && (
            <section className="sheet-card space-y-2 p-5 text-center">
              <h2 className="h3">
                {game.result === "draw" ? "🤝 تعادل" : (game.result === "white" ? "w" : "b") === color ? "🎉 فزت!" : "💀 خسرت"}
              </h2>
              <p className="text-sm text-ink-soft">
                السبب: {game.result_reason === "checkmate" ? "كش مات" : game.result_reason === "timeout" ? "انتهاء الوقت" : game.result_reason === "resign" ? "استسلام" : game.result_reason === "stalemate" ? "حصر" : game.result_reason ?? "—"}
              </p>
              {game.rated && myRatings && (
                <p className="text-sm font-bold text-marker">Rating {CATEGORY_NAMES[game.category]}: {ratingFor(game.category)}</p>
              )}
              <div className="flex flex-wrap justify-center gap-2">
                <button className="btn btn-marker text-sm" onClick={rematch}>🔄 ريماتش — تحدي نفس الخصم</button>
                <Link className="btn btn-quiet text-sm" href="/games/chess/review">🔍 راجع المباراة</Link>
                <button className="btn btn-quiet text-sm" onClick={() => { setGame(null); setGameId(null); setRoom(null); submittedRef.current = false; setLastMove(null); prevGameRef.current = null; setPhase("choose"); }}>
                  مباراة جديدة
                </button>
              </div>
            </section>
          )}
        </>
      ) : (
        <>
          {/* التبويبات */}
          <div className="flex justify-center gap-2">
            <button className={`btn text-sm ${tab === "quick" ? "btn-marker" : "btn-quiet"}`} onClick={() => setTab("quick")}>🔍 بحث سريع</button>
            <button className={`btn text-sm ${tab === "room" ? "btn-marker" : "btn-quiet"}`} onClick={() => setTab("room")}>🚪 غرفة خاصة</button>
          </div>

          {/* إعدادات مشتركة */}
          {phase === "choose" && (
            <section className="sheet-card space-y-4 p-5">
              <h2 className="h3">{tab === "quick" ? "اختار فئة الوقت وابحث عن خصم" : "اختار فئة الوقت واعمل غرفة"}</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {TIME_CONTROLS.map((t) => (
                  <button
                    key={t.category}
                    className={`btn text-sm ${tc.category === t.category ? "btn-marker" : "btn-quiet"} justify-between`}
                    onClick={() => setTc(t)}
                  >
                    <span>{t.label}</span>
                    <span className="text-xs opacity-70">{CATEGORY_NAMES[t.category]}</span>
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={rated} onChange={(e) => setRated(e.target.checked)} />
                🏆 مباراة مرتبة — بتأثر على الـ Rating
              </label>
              <p className="text-xs text-ink-soft">
                Rating الحالي: {ratingFor(tc.category) ?? "—"}
                {ratingFor(tc.category) !== null && (
                  <span className="ml-1 font-bold" style={{ color: rankFor(ratingFor(tc.category)!).color }}>
                    · {rankFor(ratingFor(tc.category)!).emoji} {rankFor(ratingFor(tc.category)!).name}
                  </span>
                )}
                {" "}· فوز {myRatings?.wins ?? 0} · خسارة {myRatings?.losses ?? 0} · تعادل {myRatings?.draws ?? 0}
              </p>
              {tab === "quick" ? (
                <button
                  className="btn btn-marker mx-auto w-fit"
                  disabled={session.status !== "ready"}
                  onClick={() => { submittedRef.current = false; setPhase("queue"); }}
                >
                  {session.status === "ready" ? "🔍 ابحث عن خصم" : "سجّل الدخول الأول"}
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    className="btn btn-marker"
                    disabled={session.status !== "ready"}
                    onClick={createRoom}
                  >
                    🚪 اعمل غرفة وابعت الكود
                  </button>
                  <span className="text-xs text-ink-soft">أو</span>
                  <input
                    className="input w-32 text-center font-bold tracking-widest"
                    placeholder="CODE"
                    maxLength={6}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    dir="ltr"
                  />
                  <button
                    className="btn btn-quiet"
                    disabled={session.status !== "ready" || joinCode.trim().length < 4}
                    onClick={joinRoom}
                  >
                    ادخل بالكود
                  </button>
                </div>
              )}
            </section>
          )}

          {/* بحث سريع جارٍ */}
          {phase === "queue" && (
            <section className="sheet-card space-y-3 p-8 text-center">
              <p className="animate-pulse text-4xl">🔍</p>
              <p className="font-bold">بندور على خصم {tc.label}…</p>
              <p className="text-xs text-ink-soft">{rated ? "مباراة مرتبة — الفوز والخسارة بيتأثر على الـ Rating" : "مباراة ودية — بدون Rating"}</p>
              <button className="btn btn-quiet mx-auto text-sm" onClick={leaveQueue}>إلغاء البحث</button>
            </section>
          )}

          {/* انتظار الغرفة */}
          {phase === "roomWait" && room && (
            <section className="sheet-card space-y-4 p-8 text-center">
              <p className="animate-pulse text-4xl">🚪</p>
              <p className="font-bold">كود الغرفة — ابعتُه لصاحبك</p>
              <p className="mono text-4xl font-bold tracking-[0.3em] text-marker" dir="ltr">{room.code}</p>
              <button
                className="btn btn-quiet mx-auto text-sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(`${window.location.origin}/games/chess/online?room=${room.code}`);
                    setCopied(true);
                  } catch { setCopied(false); }
                }}
              >
                {copied ? "✅ اتنسخ اللينك" : "📋 انسخ لينك الدعوة"}
              </button>
              <p className="text-xs text-ink-soft">أول ما صاحبك يفتح الغرفة، المباراة هتبدأ تلقائيًا ({tc.label})</p>
              <button className="btn btn-quiet text-sm" onClick={() => { void supabase.rpc("chess_room_cancel", { p_room_id: room.id }); setRoom(null); setPhase("choose"); }}>
                إلغاء الغرفة
              </button>
            </section>
          )}
        </>
      )}
    </PageShell>
  );
}

/** بطاقة الساعة — بنمط chess.com */
function ClockCard({ label, ms, active }: { label: string; ms: number; active: boolean }) {
  const low = ms < 30_000;
  return (
    <div className={`sheet-card flex w-full items-center gap-3 px-4 py-2.5 ${active ? "border-marker/70" : ""}`}>
      <span className="min-w-0 flex-1 truncate text-sm font-bold">{label} {active && <span className="text-marker">• دورُه</span>}</span>
      <span className={`mono rounded-lg px-3 py-1 text-lg font-bold ${active ? "bg-ink/5" : "opacity-60"} ${low && active ? "text-red-500" : ""}`} dir="ltr">
        {formatClock(ms)}
      </span>
    </div>
  );
}
