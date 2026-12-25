"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import PlayerCard from "../components/PlayerCard";
import {
  POSITION_LABELS, type FootballPlayerRow,
} from "@/lib/games/football";
import {
  TRANSFER_BID_TTL_HOURS, TRANSFER_COUNTER_THRESHOLD, TRANSFER_LISTING_HOURS,
  TRANSFER_LIST_MAX_RATIO, TRANSFER_LIST_MIN_RATIO, TRANSFER_MAX_FAILED_NEGOS,
  TRANSFER_POOL_SIZE,
  type NegotiateResult, type RespondResult,
  type TransferBidRow,
} from "@/lib/games/football-transfer";
import {
  CASH_TRANSFER_OFFER_MAX, CASH_TRANSFER_OFFER_MIN,
  egpValue, formatEgp,
  type CashNegotiateResult, type CashRespondResult,
  type TransferListingCashRow, type WorldPlayerCashRow,
} from "@/lib/games/football-cash";


/**
 * 🤝 سوق الانتقالات — نظام الفاوضات (OSM-style) — db/148 + db/151.
 *
 * ⚠️ الجنيه المصري هنا عملة كرة القدم داخل اللعبة (مش فلوس حقيقية) —
 * كل الفاوضات والأسعار بالجنيه (value_egp / ask_price_egp).
 *
 * تبويبان:
 *   «اشترِ من العالم» — pool من ٢٤ لاعب خيالي (قيمهم من السيرفر بالجنيه)،
 *   فاوضة بمبلغ تقترحه: أكتر من القيمة = قبول فوري، من ٨٥٪ = سعر مضاد،
 *   أقل = رفض واللاعب يختفي. ٣ فاوضات فاشلة على نفس اللاعب = سقف.
 *   «قائمة البيع» — تحط لاعب من فريقك بسعر من ٠.٦×القيمة لـ ٣×القيمة،
 *   والـ tick بيولّد ٠–٢ عرض AI (صلاحية ساعة) تقبلها أو ترفضها.
 *
 * كل الكتابة عبر RPCs سيرفر-أوثوريتيتيف — مفيش وصول مباشر لجداول db/148.
 */

type Tab = "buy" | "sell";

type SellablePlayer = FootballPlayerRow & { value_egp?: number | null; listed: boolean };

function countdown(expiresAt: string, now: number): string {
  const secs = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function TransfersPage() {
  const { supabase, session } = useAuthUser();
  const [clubName, setClubName] = useState("");
  const [pool, setPool] = useState<WorldPlayerCashRow[]>([]);
  const [listings, setListings] = useState<TransferListingCashRow[]>([]);
  const [bids, setBids] = useState<TransferBidRow[]>([]);
  const [players, setPlayers] = useState<FootballPlayerRow[]>([]);
  const [coins, setCoins] = useState<number | null>(null);
  const [cash, setCash] = useState<number | null>(null); // خزينة الجنيه (عملة داخل اللعبة)
  const [tab, setTab] = useState<Tab>("buy");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");

  // فاوضة: اللاعب المفتوح عليه + قيمة العرض + آخر سعر مضاد وصل
  const [nego, setNego] = useState<WorldPlayerCashRow | null>(null);
  const [negoOffer, setNegoOffer] = useState("");
  const [negoCounter, setNegoCounter] = useState<number | null>(null);
  const [negoFailed, setNegoFailed] = useState(0);

  // قائمة البيع: اللاعب اللي بيعرض + سعره
  const [sellPlayer, setSellPlayer] = useState<SellablePlayer | null>(null);
  const [sellAsk, setSellAsk] = useState("");

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async (refresh: boolean) => {
    if (!supabase || session.status !== "ready") return;
    setBusy(true);
    try {
      const c = await supabase.from("football_clubs").select("name").maybeSingle();
      if (!c.data) { setReady(true); return; }
      setClubName((c.data as { name: string }).name);

      // الـ tick الأول: بينضّف المنتهي ويولّد عروض AI جديدة (٠–٢)
      const tick = await supabase.rpc("football_transfer_tick");
      if (tick.error) throw tick.error;

      const [poolRes, listRes, bidRes, plyRes, coinRes, cashRes] = await Promise.all([
        // refresh بيستبدل اللي ماتفاوضش عليهم بس — الفاوضات القايمة بتفضل
        supabase.rpc("football_transfer_pool", { p_refresh: refresh }),
        supabase.from("football_transfer_listings").select("*")
          .eq("status", "open").order("created_at", { ascending: false }),
        supabase.from("football_transfer_bids").select("*")
          .eq("status", "pending").order("created_at", { ascending: false }),
        supabase.from("football_players").select("*").order("overall", { ascending: false }),
        supabase.rpc("coin_balance"),
        supabase.rpc("football_cash_balance"),
      ]);

      if (!poolRes.error) setPool((poolRes.data as unknown as WorldPlayerCashRow[]) ?? []);
      if (!listRes.error) setListings((listRes.data as unknown as TransferListingCashRow[]) ?? []);
      if (!bidRes.error) setBids((bidRes.data as TransferBidRow[]) ?? []);
      if (!plyRes.error) setPlayers((plyRes.data as FootballPlayerRow[]) ?? []);
      if (!coinRes.error) setCoins((coinRes.data as number) ?? 0);
      if (!cashRes.error) setCash(Number((cashRes.data as bigint | number) ?? 0));
      setReady(true);
    } catch {
      setReady(true);
    } finally {
      setBusy(false);
    }
  }, [supabase, session.status]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with bid/list refresh; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void load(false); }, [load]);

  const say = (kind: "ok" | "err", msg: string) => { setNoteKind(kind); setNote(msg); };

  /* ---------------- فاوضة على لاعب من الـ Pool ---------------- */

  const openNego = (p: WorldPlayerCashRow) => {
    setNego(p);
    setNegoCounter(null);
    setNegoFailed(0);
    setNegoOffer(String(pEgpValue(p)));
  };

  const sendOffer = async (amount: number) => {
    if (!supabase || !nego) return;
    setBusy(true); setNote("");
    const { data, error } = await supabase.rpc("football_transfer_negotiate", {
      p_world_player_id: nego.id, p_offer: amount,
    });
    setBusy(false);
    if (error) { say("err", error.message); return; }
    const res = data as CashNegotiateResult & NegotiateResult;

    if (res.status === "accepted") {
      setNego(null);
      say("ok", `تم التعاقد مع ${nego.name} من ${nego.world_club_name} بـ ${formatEgp(res.paid ?? amount)} ✅`);
      await load(false);
      return;
    }
    if (res.status === "countered") {
      // السعر المضاد معروض بوضوح — الزر هو إعادة النداء بنفس المبلغ
      setNegoCounter(res.counter ?? null);
      setNegoFailed((f) => f + 1);
      say("ok", `النادي رفض 👎 وقالب بسعر مضاد: ${formatEgp(res.counter ?? 0)}`);
      return;
    }
    // رفض — البايع زعل واللاعب اختفى من الـ Pool
    setNego(null);
    say("err", "النادي رفض عرضك وزعل 😠 — اللاعب خرج من السوق");
    await load(false);
  };

  /** القيمة الفعّالة بالجنيه — من السيرفر (value_egp) أو من المعادلة (db/151) */
  const pEgpValue = (p: WorldPlayerCashRow) => p.value_egp ?? egpValue(p.rarity, p.overall);

  const negoMin = nego ? Math.max(CASH_TRANSFER_OFFER_MIN, Math.ceil(pEgpValue(nego) * TRANSFER_COUNTER_THRESHOLD)) : 0;
  const negoValue = Number.parseInt(negoOffer, 10);

  /* ---------------- قائمة البيع ---------------- */

  const listedIds = useMemo(
    () => new Set(listings.map((l) => l.player_id)),
    [listings],
  );
  const sellables = useMemo(
    () => players.map((p) => ({ ...p, value_egp: (p as FootballPlayerRow & { value_egp?: number | null }).value_egp, listed: listedIds.has(p.id) })),
    [players, listedIds],
  );
  const incoming = useMemo(
    () => bids.filter((b) => b.bidder === "ai" && b.listing_id && b.status === "pending"),
    [bids],
  );

  const submitListing = async () => {
    if (!supabase || !sellPlayer) return;
    const ask = Number.parseInt(sellAsk, 10);
    const vEgp = sellPlayer.value_egp ?? egpValue(sellPlayer.rarity, sellPlayer.overall);
    const min = Math.max(500_000, Math.ceil(vEgp * TRANSFER_LIST_MIN_RATIO));
    const max = vEgp * TRANSFER_LIST_MAX_RATIO;
    if (!Number.isFinite(ask) || ask < min || ask > max) {
      say("err", `السعر لازم بين ${formatEgp(min)} و ${formatEgp(max)}`);
      return;
    }
    setBusy(true); setNote("");
    const { data, error } = await supabase.rpc("football_transfer_list_own", {
      p_player_id: sellPlayer.id, p_ask: ask,
    });
    setBusy(false);
    if (error) { say("err", error.message); return; }
    const res = data as { listing_id: string; ask: number; min: number; max: number };
    setSellPlayer(null);
    setSellAsk("");
    say("ok", `${sellPlayer.name} معروض بـ ${formatEgp(res.ask)} — صلاحية ${TRANSFER_LISTING_HOURS} ساعة ⏳`);
    await load(false);
  };

  const respond = async (bid: TransferBidRow, accept: boolean) => {
    if (!supabase) return;
    setBusy(true); setNote("");
    const { data, error } = await supabase.rpc("football_transfer_respond", {
      p_bid_id: bid.id, p_accept: accept,
    });
    setBusy(false);
    if (error) { say("err", error.message); return; }
    const res = data as CashRespondResult & RespondResult;
    if (res.status === "accepted") {
      say("ok", `تم البيع بـ ${formatEgp(res.earned ?? bid.amount)} — الخزينة: ${formatEgp(res.balance ?? 0)} ✅`);
    } else {
      say("ok", "تم رفض العرض");
    }
    await load(false);
  };

  if (!ready) {
    return <FootballShell eyebrow="Magic Football" title="🤝 سوق الانتقالات"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  }
  if (!clubName) {
    return (
      <FootballShell eyebrow="Magic Football" title="🤝 سوق الانتقالات" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  const playerById = new Map(players.map((p) => [p.id, p]));

  return (
    <FootballShell
      eyebrow={`${clubName} — Transfer Window`}
      title="🤝 سوق الانتقالات"
      lede="فاوض أندية العالم على مواهبهم، واعرض لاعبيك واستقبل عروض المديرين. الأرقام كلها من السيرفر — الفاوضة فن."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
          {note}
        </p>
      )}

      {/* الرصيد (الجنيه + الكوينز) + التبويبات */}
      <section className="fb-card flex flex-wrap items-center gap-3 p-4">
        <span className="fb-score fb-gold text-2xl">{cash != null ? formatEgp(cash) : "—"}</span>
        <span className="text-xs font-bold fb-muted">خزينة النادي (الجنيه)</span>
        <span className="text-sm fb-muted">🪙 {coins?.toLocaleString("en") ?? "—"}</span>
        <span className="text-xs font-bold fb-muted">الكوينز (المتجر والأركيد)</span>
        <div className="flex gap-1.5 ms-auto">
          <button onClick={() => setTab("buy")} className="fb-chip" data-active={tab === "buy"}>
            🌍 اشترِ من العالم
          </button>
          <button onClick={() => setTab("sell")} className="fb-chip" data-active={tab === "sell"}>
            📋 قائمة البيع {incoming.length > 0 && `(${incoming.length})`}
          </button>
        </div>
        <button onClick={() => load(true)} disabled={busy} className="fb-btn fb-btn-ghost text-sm">
          🔄 تجديد الـ Pool
        </button>
      </section>

      {/* ═══════════ تبويب الشراء من العالم ═══════════ */}
      {tab === "buy" && (
        <>
          {nego && (
            <section className="fb-card space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-black">🤝 فاوضة: {nego.name} <span className="fb-muted text-sm font-bold">({nego.world_club_name})</span></h2>
                <button onClick={() => setNego(null)} className="fb-btn fb-btn-ghost text-sm">إلغاء</button>
              </div>

              {negoCounter != null && (
                <p className="fb-pill w-fit fb-gold" data-tone="gold">
                  السعر المضاد من النادي: {formatEgp(negoCounter)}
                  {negoFailed >= TRANSFER_MAX_FAILED_NEGOS && " — آخر فرصة!"}
                </p>
              )}
              <p className="text-xs fb-muted">
                القيمة السوقية: {formatEgp(pEgpValue(nego))} — عرض ≥ القيمة = قبول فوري،
                عرض ≥ {formatEgp(Math.ceil(pEgpValue(nego) * TRANSFER_COUNTER_THRESHOLD))} = سعر مضاد،
                أقل = رفض واللاعب يختفي. (فاوضات فاشلة: {negoFailed}/{TRANSFER_MAX_FAILED_NEGOS})
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number" min={CASH_TRANSFER_OFFER_MIN} max={CASH_TRANSFER_OFFER_MAX}
                  value={negoOffer}
                  onChange={(e) => setNegoOffer(e.target.value)}
                  className="fb-input w-44"
                  placeholder="عرضك (جنيه)"
                  aria-label="قيمة العرض بالجنيه"
                />
                <button
                  onClick={() => sendOffer(negoValue)}
                  disabled={busy || !Number.isFinite(negoValue)}
                  className="fb-btn fb-btn-gold text-sm disabled:opacity-50"
                >
                  قدّم العرض {Number.isFinite(negoValue) ? formatEgp(negoValue) : "—"}
                </button>
                {negoCounter != null && (
                  <button
                    onClick={() => { setNegoOffer(String(negoCounter)); void sendOffer(negoCounter ?? 0); }}
                    disabled={busy}
                    className="fb-btn fb-btn-ghost text-sm"
                  >
                    اقبل السعر المضاد {formatEgp(negoCounter)}
                  </button>
                )}
              </div>
            </section>
          )}

          {pool.length === 0 ? (
            <p className="fb-card px-4 py-3 text-sm fb-muted">
              الـ Pool فاضي — الـ tick بيعيد تعبئته لـ {TRANSFER_POOL_SIZE} لاعب، جرّب «تجديد الـ Pool».
            </p>
          ) : (
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {pool.map((p) => (
                <div key={p.id} className="flex flex-col gap-2">
                  {/* القيمة بالجنيه تحت على الزر — الكارت من غير قيمة كوينز */}
                  <PlayerCard player={{ ...p, value: undefined }} />
                  <p className="text-[11px] fb-muted text-center">{p.world_club_name} · {POSITION_LABELS[p.position]}</p>
                  <button
                    onClick={() => openNego(p)}
                    disabled={busy || (cash ?? 0) < Math.ceil(pEgpValue(p) * TRANSFER_COUNTER_THRESHOLD)}
                    className="fb-btn fb-btn-gold text-sm disabled:opacity-50"
                    title="افتح فاوضة"
                  >
                    🤝 فاوضة (القيمة {formatEgp(pEgpValue(p))})
                  </button>
                </div>
              ))}
            </section>
          )}
        </>
      )}

      {/* ═══════════ تبويب قائمة البيع ═══════════ */}
      {tab === "sell" && (
        <>
          {/* عرض لاعب للبيع */}
          <section className="fb-card space-y-3 p-4">
            <h2 className="text-lg font-black">📋 حط لاعب في قائمة البيع</h2>
            <p className="text-xs fb-muted">
              السعر من {TRANSFER_LIST_MIN_RATIO}× إلى {TRANSFER_LIST_MAX_RATIO}× القيمة —
              واللاعب المعروض بيتم شيله من التشكيلة على السيرفر (مينفعش يلعب وهو معروض).
            </p>
            {!sellPlayer ? (
              <div className="flex flex-wrap gap-1.5">
                {sellables.map((p) => {
                  const vEgp = p.value_egp ?? egpValue(p.rarity, p.overall);
                  return (
                    <button
                      key={p.id}
                      disabled={p.listed}
                      onClick={() => { setSellPlayer(p); setSellAsk(String(Math.max(500_000, Math.ceil(vEgp * TRANSFER_LIST_MIN_RATIO)))); }}
                      className="fb-chip disabled:opacity-40"
                      data-active={false}
                    >
                      {p.name} ({p.overall}{p.listed ? " · معروض" : ""} · {formatEgp(vEgp)})
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="fb-pill">{sellPlayer.name} — القيمة {formatEgp(sellPlayer.value_egp ?? egpValue(sellPlayer.rarity, sellPlayer.overall))}</span>
                <input
                  type="number"
                  value={sellAsk}
                  onChange={(e) => setSellAsk(e.target.value)}
                  className="fb-input w-36"
                  aria-label="السعر المطلوب"
                />
                <button onClick={submitListing} disabled={busy} className="fb-btn fb-btn-gold text-sm">
                  اعرضه للبيع
                </button>
                <button onClick={() => setSellPlayer(null)} className="fb-btn fb-btn-ghost text-sm">إلغاء</button>
              </div>
            )}
          </section>

          {/* المعروضات + العروض الواردة */}
          {listings.length === 0 ? (
            <p className="fb-card px-4 py-3 text-sm fb-muted">مفيش لاعبين معروضين حاليًا.</p>
          ) : (
            <section className="space-y-3">
              {listings.map((l) => {
                const p = playerById.get(l.player_id);
                const myBids = incoming.filter((b) => b.listing_id === l.id);
                return (
                  <div key={l.id} className="fb-card space-y-3 p-4">
                    <div className="flex flex-wrap items-center gap-3">
                      {p && <div className="w-40"><PlayerCard player={p} compact /></div>}
                      <div className="space-y-1">
                        <p className="font-black">{p?.name ?? "لاعب"}</p>
                        <p className="text-sm fb-muted">مطلوب: {formatEgp(l.ask_price_egp ?? l.ask_price)}</p>
                        <p className="fb-clock text-xs" title="الوقت المتبقي على انتهاء المعروض">
                          ⏳ {countdown(l.expires_at, now)} <span className="fb-muted">/ {TRANSFER_LISTING_HOURS} ساعة</span>
                        </p>
                      </div>
                    </div>

                    {myBids.length === 0 ? (
                      <p className="text-xs fb-muted">مفيش عروض لسه — الصبر… العروض بتوصل لما تفتح الصفحة.</p>
                    ) : (
                      <div className="space-y-2 border-t border-white/10 pt-3">
                        {myBids.map((b) => (
                          <div key={b.id} className="flex flex-wrap items-center gap-2">
                            <span className="fb-pill">🤖 مدير AI</span>
                            <span className="font-black fb-gold">{formatEgp(b.amount)}</span>
                            <span className="fb-clock text-xs" title="صلاحية العرض">
                              ⏳ {countdown(b.expires_at, now)} <span className="fb-muted">/ {TRANSFER_BID_TTL_HOURS} ساعة</span>
                            </span>
                            <button onClick={() => respond(b, true)} disabled={busy} className="fb-btn fb-btn-gold text-sm ms-auto">
                              ✅ اقبل
                            </button>
                            <button onClick={() => respond(b, false)} disabled={busy} className="fb-btn fb-btn-ghost text-sm">
                              ❌ ارفض
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          )}
        </>
      )}
    </FootballShell>
  );
}
