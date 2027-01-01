"use client";

// ===========================================================================
// MAGICLY — Community C44: كافيه المذاكرة (Study Cafe)
// scene كافيه حيّ: شخصيات الطلبة بتتحرك + ويتر بيشيل الصواني + بيانو
// + مشروبات ببخار + كروت تفاعلية (ملف / تحدي / صداقة)
// ===========================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Coffee, Loader2, UserPlus, Swords, User as UserIcon, LogIn, LogOut, X } from "lucide-react";
import { startCafeAmbience, startEgyptianAmbience } from "@/lib/cafe/sounds";
import { CAFE_JOKES, type CafeJoke, NEWS_TICKER } from "@/lib/cafe/comics";
import { MENU, MENU_BY_ID, MENU_CATEGORIES, type MenuItem } from "@/lib/cafe/menu";

type Student = {
  user_id: string;
  name: string;
  public_user_code: string | null;
  avatar_url: string | null;
  faculty: string | null;
  university: string | null;
  subject: string;
  status: "studying" | "break";
  drink: keyof typeof DRINKS;
  mood: keyof typeof MOODS;
  zone: "study" | "lounge";
  activity: "study" | "chess" | "match" | "chat";
  joined_at: string;
};

const DRINKS = {
  qahwa: { emoji: "☕", label: "قهوة" },
  shay: { emoji: "🍵", label: "شاي" },
  nescafe: { emoji: "🥤", label: "نسكافيه" },
  orange: { emoji: "🍊", label: "عصير" },
  water: { emoji: "💧", label: "مية" },
} as const;

// C47 — مزاج الطالب الظاهر فوق رأسه في الكافيه
const MOODS = {
  happy: { emoji: "😊", label: "مبسوط" },
  frown: { emoji: "😤", label: "عابس" },
  tense: { emoji: "😬", label: "متوتر" },
  sleepy: { emoji: "😴", label: "نعسان" },
  stuck: { emoji: "🤯", label: "المادة تقيلة" },
  focused: { emoji: "🧠", label: "مركّز" },
} as const;

const GREETS = {
  wave: { emoji: "👋", label: "ابعت تحية" },
  encourage: { emoji: "💪", label: "شجّع صاحبك" },
  coffee: { emoji: "☕", label: "عزّمه على مشروبه" },
} as const;

// C48 — مناطق الكافيه: ركن مذاكرة / لاونج (شطرنج وماتش ودردشة)
const ZONES = {
  study: { emoji: "📚", label: "ركن المذاكرة", arrow: "⬅️" },
  lounge: { emoji: "🛋️", label: "اللاونج", arrow: "➡️" },
} as const;
type Zone = keyof typeof ZONES;

const ACTIVITIES = {
  study: { emoji: "📖", label: "بيذاكر" },
  chess: { emoji: "♟️", label: "بيلعب شطرنج" },
  match: { emoji: "⚽", label: "بيتفرج على الماتش" },
  chat: { emoji: "💬", label: "بيدردش" },
} as const;
type Activity = keyof typeof ACTIVITIES;

type GreetKind = keyof typeof GREETS;
type Greeting = { id: string; kind: GreetKind; from_name: string; from_user: string; created_at: string };

// C49 — نظام الكوميكس والنكت والضحك بين الشخصيات
type ComicBubble = { id: string; userId: string; text: string; emoji: string; at: number };
const COMEDY_EMOJIS = ["😂", "🤣", "😆", "😹", "💀", "🤪", "🤡"];
const randomJoke = (): CafeJoke => CAFE_JOKES[Math.floor(Math.random() * CAFE_JOKES.length)];

const CAFE_CSS = `
@keyframes cafe-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes cafe-steam { 0% { opacity: .0; transform: translateY(0) scale(.8); } 30% { opacity: .8; } 100% { opacity: 0; transform: translateY(-10px) scale(1.2); } }
@keyframes cafe-waiter { 0% { transform: translateX(0); } 50% { transform: translateX(120px); } 100% { transform: translateX(0); } }
@keyframes cafe-note { 0% { opacity: 0; transform: translateY(4px) rotate(-8deg); } 30% { opacity: 1; } 100% { opacity: 0; transform: translateY(-14px) rotate(10deg); } }
.cafe-bob { animation: cafe-bob 3.2s ease-in-out infinite; }
.cafe-steam { animation: cafe-steam 2.4s ease-out infinite; }
.cafe-waiter { animation: cafe-waiter 14s ease-in-out infinite; }
.cafe-note { animation: cafe-note 2.8s ease-out infinite; }
@keyframes cafe-snow { 0% { transform: translateY(-10px); opacity: 0; } 10% { opacity: 1; } 100% { transform: translateY(340px) translateX(24px); opacity: 0; } }
@keyframes cafe-lantern { 0%,100% { transform: translateY(0) rotate(-3deg); } 50% { transform: translateY(8px) rotate(3deg); } }
@keyframes cafe-twinkle { 0%,100% { opacity: .2; } 50% { opacity: 1; } }
.cafe-snow { animation: cafe-snow linear infinite; }
.cafe-lantern { animation: cafe-lantern 4s ease-in-out infinite; }
.cafe-twinkle { animation: cafe-twinkle 2s ease-in-out infinite; }
@keyframes cafe-wave-hand { 0%,100% { transform: rotate(0deg); } 25% { transform: rotate(18deg); } 75% { transform: rotate(-12deg); } }
.cafe-wave-hand { display: inline-block; animation: cafe-wave-hand 1s ease-in-out infinite; transform-origin: bottom center; }
.cafe-waiter-walk { transition: left 1.6s ease-in-out, top 1.6s ease-in-out; }
@keyframes cafe-pop { 0% { transform: scale(.4); opacity: 0; } 60% { transform: scale(1.15); } 100% { transform: scale(1); opacity: 1; } }
.cafe-pop { animation: cafe-pop .45s ease-out both; }
@keyframes cafe-sway { 0%,100% { transform: rotate(-4deg); } 50% { transform: rotate(4deg); } }
.cafe-sway { animation: cafe-sway 5s ease-in-out infinite; transform-origin: top center; }
@keyframes cafe-cross-to-end { from { left: 3%; } to { left: 88%; } }
@keyframes cafe-cross-to-start { from { left: 88%; } to { left: 3%; } }
.cafe-walk-to-end { animation: cafe-cross-to-end 2.2s ease-in-out forwards; }
.cafe-walk-to-start { animation: cafe-cross-to-start 2.2s ease-in-out forwards; }
@keyframes cafe-ball { 0%,100% { transform: translateY(0) rotate(0deg); } 50% { transform: translateY(-8px) rotate(180deg); } }
.cafe-ball { display: inline-block; animation: cafe-ball 1.6s ease-in-out infinite; }
@keyframes cafe-marquee { 0% { transform: translateX(0); } 100% { transform: translateX(-50%); } }
.cafe-marquee { animation: cafe-marquee 20s linear infinite; }
`;

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "الآن";
  if (mins < 60) return `منذ ${mins} د`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `منذ ${h} س` : new Date(iso).toLocaleDateString("ar-EG");
}

// C47 — مدة الجلسة: الطالب بيذاكر بقاله قد إيه (بيتحدّث مع كل tick)
function studyDuration(iso: string, now: number): string {
  const mins = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "لسّه داخل";
  if (mins < 60) return `بيذاكر من ${mins} دقيقة`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `بيذاكر من ${h} س و ${m} د` : `بيذاكر من ${h} ساعة`;
}

export default function WorkstationPage() {
  const [students, setStudents] = useState<Student[]>([]);
  const [me, setMe] = useState<{ subject: string; status: string; drink: keyof typeof DRINKS; mood?: keyof typeof MOODS; zone?: Zone; activity?: Activity; joined_at?: string; coins?: number | null } | null>(null);
  const [myId, setMyId] = useState<string | null>(null);
  const myIdRef = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [subject, setSubject] = useState("");
  const [status, setStatus] = useState<"studying" | "break">("studying");
  const [drink, setDrink] = useState<keyof typeof DRINKS>("qahwa");
  const [joining, setJoining] = useState(false);

  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // C45 — ديكور مواسم + صوت + طلبيات + فعاليات
  const [decor, setDecor] = useState<"none" | "winter" | "ramadan">("none");
  const [orders, setOrders] = useState<{ id: string; drink: keyof typeof DRINKS; menu_item?: string | null; kind?: string; status: string }[]>([]);
  const [events, setEvents] = useState<{ id: string; title: string; description: string | null; starts_at: string; ends_at: string }[]>([]);
  const [soundOn, setSoundOn] = useState(false);
  const ambienceRef = useRef<ReturnType<typeof startCafeAmbience> | null>(null);
  const [ordering, setOrdering] = useState(false);
  const onDark = decor === "ramadan";

  // C47 — مزاجي + تحيات + طلبات معلقة للكل + ساعة حيّة لمدد الجلسات
  const [myMood, setMyMood] = useState<keyof typeof MOODS>("focused");
  const [pendingOrders, setPendingOrders] = useState<{ id: string; user_id: string; drink: keyof typeof DRINKS; menu_item?: string | null; kind?: string }[]>([]);
  // C48 — منطقتي ونشاطي ومحفظتي الوهمية وحالة المشي بين المناطق
  const [myZone, setMyZone] = useState<Zone>("study");
  const [myActivity, setMyActivity] = useState<Activity>("study");
  const [coins, setCoins] = useState<number | null>(null);
  const [menuPanelOpen, setMenuPanelOpen] = useState(false);
  const [walkingTo, setWalkingTo] = useState<Zone | null>(null);

  // C49 — الكوميكس والنكت والضحك بين الشخصيات
  const [comics, setComics] = useState<ComicBubble[]>([]);
  const [myComicBubble, setMyComicBubble] = useState<ComicBubble | null>(null);
  const [ambience, setAmbience] = useState<"none" | "egyptian" | "ramadan" | "winter">("none");
  const audioCtxRef = useRef<ReturnType<typeof startEgyptianAmbience> | ReturnType<typeof startCafeAmbience> | null>(null);
  const lastJokeRef = useRef<number>(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [sentGreets, setSentGreets] = useState<Record<string, { kind: GreetKind; at: number }>>({});
  const [myGreetBubble, setMyGreetBubble] = useState<{ kind: GreetKind; from_name: string } | null>(null);
  const seenGreetingsRef = useRef<Set<string>>(new Set());
  const [greetingBusy, setGreetingBusy] = useState(false);

  // C47 — الويتر: بيتحرك فعليًا من الكاونتر لترابيزات الطلبة ويكلم صاحبها
  const sceneRef = useRef<HTMLDivElement | null>(null);
  const seatRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const waiterCounterRef = useRef(0);
  const waiterServedRef = useRef<Set<string>>(new Set());
  const waiterPrevXRef = useRef<number | null>(null);
  const prevOrdersRef = useRef<{ id: string; status: string }[]>([]);
  const [waiter, setWaiter] = useState<{ x: number | null; y: number; targetId: string | null; servingDrink: string | null; flip: boolean; line: string }>({ x: null, y: 120, targetId: null, servingDrink: null, flip: false, line: "أهلاً بيكم في الكافيه ☕" });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/community/workstation");
      if (res.status === 401) {
        setAuthed(false);
        return;
      }
      setAuthed(true);
      const data = await res.json();
      if (data.success) {
        setStudents(data.students || []);
        setMe(data.me);
        setDecor(data.decor ?? "none");
        setOrders(data.orders || []);
        setEvents(data.events || []);
        setPendingOrders(data.pendingOrders || []);
        if (data.me?.mood) setMyMood(data.me.mood);
        // C49 — لو طلب اتمشى واتوفّر، المزاج يتحسن (مباشر لي)
        if (myIdRef.current) {
          const orders = (data.orders || []) as { id: string; status: string; user_id?: string }[];
          for (const o of orders) {
            const was = prevOrdersRef.current.find((p) => p.id === o.id);
            if (was && was.status === "pending" && o.status === "served" && o.user_id === myIdRef.current) {
              setMyMood("happy");
              setMe((prev) => (prev ? { ...prev, mood: "happy" } : prev));
              setNotice("😊 مزاجك تحسن بعد ما شربتك! الكافيه خفيف");
            }
          }
        }
        prevOrdersRef.current = (data.orders || []) as { id: string; status: string }[];
        if (data.me?.zone) setMyZone(data.me.zone);
        if (data.me?.activity) setMyActivity(data.me.activity);
        setCoins(typeof data.me?.coins === "number" ? data.me.coins : null);
        // C47/C49 — تحية أو نكتة جديدة وصلتني: فقاعة فوق شخصيتي + تنبيه
        for (const g of (data.greetings || []) as Greeting[]) {
          if (!seenGreetingsRef.current.has(g.id)) {
            seenGreetingsRef.current.add(g.id);
            if ((g.kind as string) === "joke") {
              setMyComicBubble({ id: g.id, userId: g.from_user, text: g.from_name + " بيقول نكتة", emoji: "😂", at: Date.now() });
              setNotice(`😂 ${g.from_name} بيقولك نكتة في الكافيه!`);
            } else {
              setMyGreetBubble({ kind: g.kind, from_name: g.from_name });
              setNotice(`${GREETS[g.kind]?.emoji ?? "👋"} ${g.from_name} ${g.kind === "encourage" ? "بيشجعك" : g.kind === "coffee" ? "عزمك على مشروب ☕" : "بيقولك أهلاً"}`);
            }
          }
        }
      }
    } catch {
      // تجاهل
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void fetch("/api/community/profile")
      .then((r) => r.json())
      .then((d) => {
        const id = d.success ? (d.profile?.user_id ?? null) : null;
        myIdRef.current = id;
        setMyId(id);
      })
      .catch(() => undefined);
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  // C47 — ساعة حيّة: مدد الجلسات والفقاعات بتتحدّث من غير إعادة تحميل
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!myGreetBubble) return;
    const t = setTimeout(() => setMyGreetBubble(null), 9_000);
    return () => clearTimeout(t);
  }, [myGreetBubble]);

  // C49 — فقاعة النكتة فوق شخصيتي تستمر ٨ ثواني
  useEffect(() => {
    if (!myComicBubble) return;
    const t = setTimeout(() => setMyComicBubble(null), 8_000);
    return () => clearTimeout(t);
  }, [myComicBubble]);

  // C49 — كوميكس عشوائي يظهر فوق شخصيات الكافيه كل ٤٥ ثانية
  useEffect(() => {
    if (students.length === 0) return;
    const t = setInterval(() => {
      if (Date.now() - lastJokeRef.current < 45_000) return;
      const target = students[Math.floor(Math.random() * students.length)];
      const joke = randomJoke();
      setComics((prev) => [
        ...prev.filter((c) => c.userId !== target.user_id),
        { id: `joke-${Date.now()}`, userId: target.user_id, text: joke.text, emoji: joke.emoji, at: Date.now() },
      ]);
      lastJokeRef.current = Date.now();
    }, 45_000);
    return () => clearInterval(t);
  }, [students]);

  // C49 — تنظيف الكوميكس القديمة بعد ٨ ثواني
  useEffect(() => {
    const t = setInterval(() => {
      const now = Date.now();
      setComics((prev) => {
        const next = prev.filter((c) => now - c.at < 8_000);
        return next.length === prev.length ? prev : next;
      });
    }, 5_000);
    return () => clearInterval(t);
  }, []);

  // C49 — إدارة الصوت الخلفي للأجواء (مصرية / مواسم)
  useEffect(() => {
    audioCtxRef.current?.stop();
    audioCtxRef.current = null;
    if (ambience === "egyptian") {
      audioCtxRef.current = startEgyptianAmbience();
    } else if (ambience === "ramadan" || ambience === "winter") {
      audioCtxRef.current = startCafeAmbience(ambience);
    }
    return () => {
      audioCtxRef.current?.stop();
      audioCtxRef.current = null;
    };
  }, [ambience]);

  // C47 — حركة الويتر: الكاونتر ← صاحب الطلب المعلّق ← باقي الترابيزات بالدور
  useEffect(() => {
    if (students.length === 0) return;
    const step = () => {
      const scene = sceneRef.current;
      if (!scene) return;
      const pendingFor = new Map<string, string>();
      for (const o of pendingOrders) if (!pendingFor.has(o.user_id)) pendingFor.set(o.user_id, o.menu_item || o.drink);
      const pendingStudents = students.filter((s) => pendingFor.has(s.user_id) && !waiterServedRef.current.has(s.user_id));
      let target: Student | undefined;
      let servingDrink: string | null = null;
      if (pendingStudents.length > 0) {
        target = pendingStudents[0];
        servingDrink = pendingFor.get(target.user_id) ?? null;
        waiterServedRef.current.add(target.user_id);
      } else {
        waiterServedRef.current.clear();
        waiterCounterRef.current = (waiterCounterRef.current + 1) % students.length;
        target = students[waiterCounterRef.current];
      }
      if (!target) return;
      const seatEl = seatRefs.current.get(target.user_id);
      const sceneRect = scene.getBoundingClientRect();
      const greetName = target.name.split(" ")[0];
      let x = sceneRect.width * 0.85;
      let y = 120;
      if (seatEl) {
        const r = seatEl.getBoundingClientRect();
        x = r.left - sceneRect.left + r.width / 2;
        y = r.top - sceneRect.top + 54;
      }
      const idleLines = [
        `أهلاً ${greetName} 👋 نورت الكافيه`,
        `ذاكر براحتك يا ${greetName} 📚`,
        `القهوة على النار يا ${greetName} ☕`,
        `شد حيلك.. إحنا معاك يا ${greetName} 💪`,
      ];
      const flip = waiterPrevXRef.current !== null && x < waiterPrevXRef.current - 8;
      waiterPrevXRef.current = x;
      const servingItem = servingDrink ? MENU_BY_ID[servingDrink] : undefined;
      setWaiter({
        x,
        y,
        targetId: target.user_id,
        servingDrink,
        flip,
        line: servingDrink
          ? `اتفضل يا ${greetName}! ${servingItem?.emoji ?? "☕"} ${servingItem?.label ?? "طلبك"} وصل`
          : idleLines[waiterCounterRef.current % idleLines.length],
      });
    };
    step();
    const t = setInterval(step, 4_200);
    return () => clearInterval(t);
  }, [students, pendingOrders]);

  useEffect(() => {
    if (!me) return;
    const beat = () => {
      void fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: me.subject, status: me.status, drink: me.drink, mood: me.mood ?? myMood, zone: me.zone ?? myZone, activity: me.activity ?? myActivity }),
      }).catch(() => undefined);
    };
    const t = setInterval(beat, 60_000);
    return () => clearInterval(t);
  }, [me, myMood, myZone, myActivity]);

  // C45 — المؤثرات الصوتية حسب الديكور (بتبتدي بدوسة زرار المتصفح)
  useEffect(() => {
    if (!soundOn || (decor !== "ramadan" && decor !== "winter")) {
      ambienceRef.current?.stop();
      ambienceRef.current = null;
      return;
    }
    ambienceRef.current = startCafeAmbience(decor);
    return () => {
      ambienceRef.current?.stop();
      ambienceRef.current = null;
    };
  }, [soundOn, decor]);

  // C45 — طلب من الويتر · C48: صنف من القائمة بالعملة الوهمية
  const orderFromWaiter = async (item: MenuItem) => {
    if (ordering || !me) return;
    setOrdering(true);
    setError(null);
    try {
      const res = await fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "order", item: item.id }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        if (typeof data.coins === "number") setCoins(data.coins);
        setNotice(`🧑‍🍳 ${item.emoji} ${item.label} في الطريق — الويتر جايبهولك!`);
      } else {
        if (typeof data?.coins === "number") setCoins(data.coins);
        setError(data?.error || "معرفناش نرسل الطلب.");
      }
      void load();
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setOrdering(false);
    }
  };

  // C48 — المشي بالاتجاهات لمنطقة تانية في الكافيه
  const moveToZone = async (zone: Zone, activity?: Activity) => {
    if (!me) return;
    const act: Activity = zone === "study" ? "study" : activity && activity !== "study" ? activity : myActivity !== "study" ? myActivity : "chat";
    setMyZone(zone);
    setMyActivity(act);
    setMe({ ...me, zone, activity: act });
    setWalkingTo(zone);
    setNotice(zone === "lounge" ? "🚶‍♂️ رايح اللاونج ➡️ — شطرنج وماتش مستنيينك" : "🚶‍♂️ راجع ركن المذاكرة ⬅️ — هدوء وتركيز");
    setTimeout(() => setWalkingTo(null), 2400);
    try {
      await fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: me.subject, status: me.status, drink: me.drink, mood: me.mood ?? myMood, zone, activity: act }),
      });
    } catch {
      // الحركة المحلية تمت خلاص — والتحديث الدوري هيأكّدها
    }
  };

  const join = async () => {
    if (joining) return;
    setJoining(true);
    setError(null);
    try {
      const res = await fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: subject.trim() || "عام", status, drink, mood: myMood, zone: myZone, activity: myZone === "study" ? "study" : myActivity }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || "معرفناش ندخلك الكافيه.");
      } else {
        setNotice("دخلت الكافيه ☕ بصحتك — بص على أصحابك اللي بيذاكروا معاك!");
        setSubject("");
        void load();
      }
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setJoining(false);
    }
  };

  const leave = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/community/workstation", { method: "DELETE" });
      setMe(null);
      setNotice("خرجت من الكافيه — نورتنا تاني anytime ☕");
      void load();
    } finally {
      setBusy(false);
    }
  };

  const addFriend = async (userId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/community/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request", target: userId }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) setNotice("اتبعث طلب الصداقة ✅");
      else setError(data?.error || "معرفناش نبعت الطلب.");
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setBusy(false);
      setMenuFor(null);
    }
  };

  const challenge = async (userId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/community/workstation/${userId}/challenge`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) setNotice("اتبعث التحدي ⚔️ — استعد للكويز!");
      else setError(data?.error || "معرفناش نبعت التحدي.");
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setBusy(false);
      setMenuFor(null);
    }
  };

  // C47 — تغيير مزاجي فوق شخصيتي (بيتبعت مع الحضور فورًا)
  const changeMood = async (mood: keyof typeof MOODS) => {
    setMyMood(mood);
    if (!me) return;
    setMe({ ...me, mood });
    try {
      await fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: me.subject, status: me.status, drink: me.drink, mood, zone: me.zone ?? myZone, activity: me.activity ?? myActivity }),
      });
      void load();
    } catch {
      // المزاج المحلي اتغيّر خلاص
    }
  };

  // C47 — تحية / تشجيع / عزومة لطالب جالس
  const sendGreet = async (userId: string, kind: GreetKind) => {
    if (greetingBusy) return;
    setGreetingBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "greet", target: userId, kind }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setSentGreets((prev) => ({ ...prev, [userId]: { kind, at: Date.now() } }));
        setTimeout(() => setSentGreets((prev) => { const next = { ...prev }; delete next[userId]; return next; }), 8_000);
        setNotice(kind === "coffee" ? "☕ العزومة اتبعتت — الويتر في الطريق لصاحبك!" : `${GREETS[kind].emoji} التحية وصلت!`);
      } else {
        setError(data?.error || "معرفناش نبعت التحية.");
      }
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setGreetingBusy(false);
      setMenuFor(null);
    }
  };

  // C49 — أرسل نكتة لصاحبك (كوميكس الكافيه)
  const sendJoke = async (userId: string) => {
    if (greetingBusy) return;
    const joke = randomJoke();
    setGreetingBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "joke", target: userId, joke: joke.text }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setComics((prev) => [
          ...prev.filter((c) => c.userId !== userId),
          { id: `me-joke-${Date.now()}`, userId, text: joke.text, emoji: joke.emoji, at: Date.now() },
        ]);
        setNotice(`😂 النكتة وصلت لصاحبك!`);
      } else {
        setError(data?.error || "معرفناش نبعت النكتة.");
      }
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setGreetingBusy(false);
      setMenuFor(null);
    }
  };

  // C48 — كارت طالب قاعد على ترابيزة في أي منطقة (مذاكرة أو لاونج)
  const renderSeat = (s: Student, i: number) => {
    const isMe = s.user_id === myId;
    const menuOpen = menuFor === s.user_id;
    const mood = MOODS[s.mood] ?? MOODS.focused;
    const sentGreet = sentGreets[s.user_id];
    const hasPending = pendingOrders.some((o) => o.user_id === s.user_id);
    const bubbleGreet = isMe ? myGreetBubble : sentGreet ? { kind: sentGreet.kind } : null;
    const drinkItem = MENU_BY_ID[s.drink];
    const activity = s.zone === "lounge" ? ACTIVITIES[s.activity] ?? ACTIVITIES.chat : undefined;
    return (
      <div
        key={s.user_id}
        ref={(el) => {
          if (el) seatRefs.current.set(s.user_id, el);
          else seatRefs.current.delete(s.user_id);
        }}
        className="relative"
      >
        <button
          onClick={() => setMenuFor(menuOpen ? null : s.user_id)}
          className="group flex w-36 flex-col items-center"
          aria-expanded={menuOpen}
          aria-label={`خيارات ${s.name} — ${mood.label} — ${studyDuration(s.joined_at, nowTick)}`}
        >
          <span className="cafe-pop relative z-10 -mb-1 flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[11px] font-bold text-ink shadow" title={`مزاج ${s.name}: ${mood.label}`}>
            {bubbleGreet ? (
              <span className="cafe-wave-hand text-sm">{GREETS[bubbleGreet.kind].emoji}</span>
            ) : (
              mood.emoji
            )}
            {bubbleGreet ? ("from_name" in bubbleGreet ? ` من ${bubbleGreet.from_name}` : GREETS[bubbleGreet.kind].label) : mood.label}
          </span>
          {/* C49 — فقاعة الكوميكس / النكتة فوق الرأس */}
          {(() => {
            const comic = comics.find((c) => c.userId === s.user_id);
            const mine = s.user_id === myId ? myComicBubble : null;
            const c = mine || comic;
            if (!c) return null;
            return (
              <span className="cafe-pop relative z-10 -mb-1 mt-1 flex items-center gap-1 rounded-full bg-yellow-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 shadow animate-bounce" title={`نكتة من ${c.emoji}`}>
                {c.emoji} {c.text}
              </span>
            );
          })()}
          <span className="cafe-bob relative block" style={{ animationDelay: `${i * 0.45}s` }}>
            <span className="absolute -bottom-3 start-1/2 -z-0 -translate-x-1/2 text-3xl" aria-hidden="true">🪑</span>
            {s.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={s.avatar_url}
                alt=""
                className="relative h-20 w-20 rounded-full border-2 border-white object-cover shadow-md transition group-hover:scale-105"
              />
            ) : (
              <span className="relative flex h-20 w-20 items-center justify-center rounded-full border-2 border-white bg-marker/15 text-2xl font-bold text-marker shadow-md transition group-hover:scale-105">
                {s.name.slice(0, 1)}
              </span>
            )}
            <span className="absolute -bottom-0.5 -end-0.5 h-4 w-4 rounded-full border-2 border-white bg-emerald-500" />
          </span>
          <span className="mt-2 max-w-36 truncate rounded-full bg-white/90 px-2.5 py-1 text-xs font-bold text-ink shadow-sm">
            {s.name}
            {isMe ? " (أنت)" : ""}
          </span>
          <span className={`mt-1 max-w-36 truncate text-[11px] ${onDark ? "text-purple-100" : "text-amber-900"}`}>
            {s.faculty || s.university || "📚"} · {s.subject}
          </span>
          <span className={`text-[11px] font-semibold ${onDark ? "text-purple-200" : "text-amber-900/90"}`} title={`دخل الكافيه ${timeAgo(s.joined_at)}`}>
            {activity ? `${activity.emoji} ${activity.label}` : s.status === "break" ? "☕ في استراحة" : "🧠 بيذاكر"} · ⏱ {studyDuration(s.joined_at, nowTick)}
          </span>
          <span className={`text-[11px] ${onDark ? "text-purple-200" : "text-amber-900/80"}`}>
            {drinkItem?.emoji ?? DRINKS[s.drink]?.emoji ?? "☕"} {drinkItem?.label ?? DRINKS[s.drink]?.label ?? "مشروب"}
            {hasPending ? " · ⏳ طلب في الطريق" : ""}
          </span>
          {/* الترابيزة: في اللاونج شطرنج/كورة، وفي المذاكرة كتاب مفتوح */}
          <span className="relative mt-1 block h-7 w-32" aria-hidden="true">
            <span className="absolute -top-3 start-3 text-xl">
              {drinkItem?.emoji ?? DRINKS[s.drink]?.emoji ?? "☕"}
              <span className="cafe-steam absolute -top-2 start-1/2 text-sm" style={{ animationDelay: `${i * 0.6}s` }}>
                ~
              </span>
            </span>
            <span className="absolute -top-1 end-3 text-lg">{s.zone === "lounge" ? activity?.emoji ?? "💬" : "📖"}</span>
            <span className="absolute bottom-0 block h-3 w-full rounded-md bg-gradient-to-b from-amber-700 to-amber-900 shadow" />
            <span className="absolute bottom-0 start-1/2 block h-4 w-2 -translate-x-1/2 translate-y-full bg-amber-950" />
          </span>
        </button>

        {menuOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMenuFor(null)} aria-hidden="true" />
            <div className="absolute inset-x-0 top-full z-20 mt-1 w-40 rounded-xl border border-rule bg-paper-2 p-1.5 shadow-lg">
              <Link
                href={`/u/${s.public_user_code ?? s.user_id}`}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-paper"
                onClick={() => setMenuFor(null)}
              >
                <UserIcon className="h-3.5 w-3.5" /> الملف الشخصي
              </Link>
              {!isMe && (
                <>
                  <button
                    onClick={() => void challenge(s.user_id)}
                    disabled={busy}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-paper disabled:opacity-50"
                  >
                    <Swords className="h-3.5 w-3.5" /> تحدي أسئلة
                  </button>
                  <button
                    onClick={() => void addFriend(s.user_id)}
                    disabled={busy}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-paper disabled:opacity-50"
                  >
                    <UserPlus className="h-3.5 w-3.5" /> إضافة صديق
                  </button>
                  {(Object.keys(GREETS) as GreetKind[]).map((k) => (
                    <button
                      key={k}
                      onClick={() => void sendGreet(s.user_id, k)}
                      disabled={greetingBusy}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-paper disabled:opacity-50"
                    >
                      <span className="cafe-wave-hand">{GREETS[k].emoji}</span> {GREETS[k].label}
                    </button>
                  ))}
                  <button
                    onClick={() => void sendJoke(s.user_id)}
                    disabled={greetingBusy}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-paper disabled:opacity-50"
                  >
                    😂 حك نكتة
                  </button>
                </>
              )}
              {isMe && (
                <button
                  onClick={() => setMenuFor(null)}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink-soft"
                >
                  <X className="h-3.5 w-3.5" /> إغلاق
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  const studyStudents = students.filter((s) => s.zone !== "lounge");
  const loungeStudents = students.filter((s) => s.zone === "lounge");
  const seatedMins = me?.joined_at ? Math.max(0, Math.floor((nowTick - new Date(me.joined_at).getTime()) / 60_000)) : 0;
  const minsToGift = 10 - (seatedMins % 10);

  return (
    <main className="mx-auto w-full max-w-4xl px-3 py-5 sm:px-5 sm:py-8" dir="rtl">
      <style>{CAFE_CSS}</style>

      <header className="mb-5 flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-100">
            <Coffee className="h-5 w-5 text-amber-700" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-ink">كافيه المذاكرة ☕</h1>
            <p className="text-sm text-ink-soft">قعدة مذاكرة جماعية — شوف أصحابك وبيشربوا إيه دلوقتي.</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* C45 — تأثيرات صوتية */}
          <button
            onClick={() => setSoundOn((v) => !v)}
            className={`rounded-full border px-2.5 py-1 text-xs transition ${
              soundOn ? "border-marker bg-marker/10" : "border-rule bg-paper text-ink-soft hover:border-marker"
            }`}
            aria-pressed={soundOn}
            title={soundOn ? "إيقاف المؤثرات الصوتية" : "تشغيل المؤثرات الصوتية"}
            aria-label={soundOn ? "إيقاف الصوت" : "تشغيل الصوت"}
          >
            {soundOn ? "🔇" : "🔊"}
          </button>
          {/* C49 — الأجواء المصرية بصوت خلفية */}
          <button
            onClick={() => setAmbience((a) => (a === "egyptian" ? "none" : "egyptian"))}
            className={`rounded-full border px-2 py-1 text-xs transition ${
              ambience === "egyptian" ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
            }`}
            title={ambience === "egyptian" ? "إيقاف الأجواء المصرية" : "تشغيل الأجواء المصرية (إيقاع شعبي + قهوة)"}
            aria-label={ambience === "egyptian" ? "إيقاف الأجواء المصرية" : "تشغيل الأجواء المصرية"}
          >
            {ambience === "egyptian" ? "🇪🇬🔇" : "🇪🇬 مصر"}
          </button>
          <Link href="/community" className="text-xs text-ink-soft hover:text-marker">
            ← المجتمع
          </Link>
        </div>
      </header>

      {/* C49 — بانر التاريخ واليوم */}
      <div className="mb-2 flex items-center justify-between rounded-xl border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink-soft">
        <span>
          🗓️ {new Date().toLocaleDateString("ar-EG", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
        </span>
        <span>☕ كافيه المذاكرة — مفتوح طوال اليوم</span>
      </div>
      {/* شريط الأخبار المتحرك */}
      <div className="mb-3 overflow-hidden rounded-lg border border-rule bg-amber-50/60">
        <div className="cafe-marquee flex px-4 py-1.5 whitespace-nowrap" style={{ animationDelay: "-10s" }}>
          {NEWS_TICKER.map((n) => (
            <span key={n.id} className="text-xs font-semibold text-amber-800 mr-8">
              {n.text}
            </span>
          ))}
          {NEWS_TICKER.map((n) => (
            <span key={n.id + "-2"} className="text-xs font-semibold text-amber-800 mr-8">
              {n.text}
            </span>
          ))}
        </div>
      </div>

      {!authed ? (
        <div className="rounded-2xl border border-rule bg-paper-2 p-6 text-center">
          <p className="text-sm text-ink-soft">سجّل دخولك عشان تدخل الكافيه.</p>
          <Link href="/login?next=/community/workstation" className="mt-3 inline-block text-sm font-bold text-marker hover:underline">
            تسجيل الدخول
          </Link>
        </div>
      ) : (
        <>
          {/* انضمام / خروج */}
          {!me ? (
            <div className="mb-5 rounded-2xl border border-rule bg-paper-2 p-4">
              <p className="mb-3 text-sm font-bold text-ink">🎒 عايز تقعد في الكافيه؟</p>
              <div className="space-y-2.5">
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void join();
                  }}
                  placeholder="بتذاكر إيه دلوقتي؟ (مادة)"
                  className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-marker"
                  maxLength={40}
                  aria-label="المادة اللي بتذاكرها"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {(Object.keys(DRINKS) as (keyof typeof DRINKS)[]).map((d) => (
                    <button
                      key={d}
                      onClick={() => setDrink(d)}
                      className={`rounded-full border px-2.5 py-1.5 text-xs font-semibold transition ${
                        drink === d ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                      }`}
                      aria-pressed={drink === d}
                    >
                      {DRINKS[d].emoji} {DRINKS[d].label}
                    </button>
                  ))}
                  <button
                    onClick={() => setStatus((s) => (s === "studying" ? "break" : "studying"))}
                    className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                      status === "studying" ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-amber-300 bg-amber-50 text-amber-700"
                    }`}
                    aria-pressed={status === "break"}
                  >
                    {status === "studying" ? "🧠 بيذاكر" : "☕ في استراحة"}
                  </button>
                </div>
                {/* C48 — هتقعد في أنهي منطقة؟ */}
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="منطقة الكافيه">
                  <span className="text-xs font-bold text-ink">هتقعد فين:</span>
                  {(Object.keys(ZONES) as Zone[]).map((z) => (
                    <button
                      key={z}
                      onClick={() => { setMyZone(z); if (z === "lounge") setMyActivity("chat"); }}
                      className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                        myZone === z ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                      }`}
                      aria-pressed={myZone === z}
                    >
                      {ZONES[z].emoji} {ZONES[z].label}
                    </button>
                  ))}
                  {myZone === "lounge" &&
                    (["chess", "match", "chat"] as Activity[]).map((a) => (
                      <button
                        key={a}
                        onClick={() => setMyActivity(a)}
                        className={`rounded-full border px-2 py-1 text-xs font-semibold transition ${
                          myActivity === a ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                        }`}
                        aria-pressed={myActivity === a}
                      >
                        {ACTIVITIES[a].emoji} {ACTIVITIES[a].label}
                      </button>
                    ))}
                </div>
                {/* C47 — مزاجك الظاهر فوق شخصيتك */}
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="مزاجك في الكافيه">
                  <span className="text-xs font-bold text-ink">مزاجك:</span>
                  {(Object.keys(MOODS) as (keyof typeof MOODS)[]).map((m) => (
                    <button
                      key={m}
                      onClick={() => setMyMood(m)}
                      className={`rounded-full border px-2 py-1 text-xs font-semibold transition ${
                        myMood === m ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                      }`}
                      aria-pressed={myMood === m}
                      title={MOODS[m].label}
                    >
                      {MOODS[m].emoji} {MOODS[m].label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => void join()}
                  disabled={joining}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-marker px-4 py-2 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
                >
                  {joining ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
                  ادخل الكافيه
                </button>
              </div>
            </div>
          ) : (
            <div className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-marker/30 bg-marker/5 p-4">
              <p className="flex-1 text-sm font-bold text-ink">
                أنت في الكافيه — {ZONES[myZone].emoji} {ZONES[myZone].label} · {DRINKS[me.drink]?.emoji} {DRINKS[me.drink]?.label} · {me.status === "break" ? "☕ استراحة" : "🧠 بتذاكر"}: {me.subject}
              </p>
              {/* C48 — المحفظة الوهمية وهدية المذاكرة */}
              <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-extrabold text-amber-800" title="عملة الكافيه الوهمية">
                🪙 {coins !== null ? coins : "—"} جنيه كافيه
              </span>
              <span className="text-xs font-semibold text-emerald-700">
                🎁 هدية +٢٥ 🪙 بعد {minsToGift} دقائق مذاكرة
              </span>
              <button
                onClick={() => void leave()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rule px-3 py-1.5 text-xs font-bold text-ink-soft transition hover:border-red-300 hover:text-red-600 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" /> خروج
              </button>
              {/* C48 — اتحرك بين مناطق الكافيه */}
              <div className="flex w-full flex-wrap items-center gap-1.5 border-t border-marker/20 pt-2" role="group" aria-label="التنقل بين مناطق الكافيه">
                <span className="text-xs font-bold text-ink">اتحرك:</span>
                {(Object.keys(ZONES) as Zone[]).map((z) => (
                  <button
                    key={z}
                    onClick={() => void moveToZone(z)}
                    disabled={myZone === z}
                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                      myZone === z ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker disabled:opacity-50"
                    }`}
                    aria-pressed={myZone === z}
                  >
                    {z === "lounge" ? "➡️" : "⬅️"} {ZONES[z].emoji} {ZONES[z].label}
                  </button>
                ))}
                {myZone === "lounge" &&
                  (["chess", "match", "chat"] as Activity[]).map((a) => (
                    <button
                      key={a}
                      onClick={() => void moveToZone("lounge", a)}
                      className={`rounded-full border px-2 py-1 text-xs font-semibold transition ${
                        myActivity === a ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                      }`}
                      aria-pressed={myActivity === a}
                    >
                      {ACTIVITIES[a].emoji} {ACTIVITIES[a].label}
                    </button>
                  ))}
              </div>
              {/* C47 — تغيير المزاج وأنا قاعد */}
              <div className="flex w-full flex-wrap items-center gap-1.5 border-t border-marker/20 pt-2" role="group" aria-label="غيّر مزاجك">
                <span className="text-xs font-bold text-ink">مزاجك فوق راسك:</span>
                {(Object.keys(MOODS) as (keyof typeof MOODS)[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => void changeMood(m)}
                    className={`rounded-full border px-2 py-1 text-xs font-semibold transition ${
                      myMood === m ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                    }`}
                    aria-pressed={myMood === m}
                    title={MOODS[m].label}
                  >
                    {MOODS[m].emoji} {MOODS[m].label}
                  </button>
                ))}
              </div>
              {/* C48 — قائمة الكافيه: مصرية 🇪🇬 + أجنبية 🌍 + أكل 🍰 بالعملة الوهمية */}
              <div className="flex w-full flex-wrap items-center gap-2 border-t border-marker/20 pt-2">
                <button
                  onClick={() => setMenuPanelOpen((v) => !v)}
                  className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white transition hover:opacity-90"
                  aria-expanded={menuPanelOpen}
                >
                  📋 قائمة الكافيه {menuPanelOpen ? "▴" : "▾"}
                </button>
                {orders
                  .filter((o) => o.status === "pending")
                  .map((o) => {
                    const item = MENU_BY_ID[o.menu_item ?? o.drink];
                    return (
                      <span key={o.id} className="text-xs font-semibold text-amber-800">
                        {item?.emoji ?? DRINKS[o.drink]?.emoji} {item?.label ?? "طلبك"} في الطريق...
                      </span>
                    );
                  })}
                {orders
                  .filter((o) => o.status === "served")
                  .slice(0, 2)
                  .map((o) => {
                    const item = MENU_BY_ID[o.menu_item ?? o.drink];
                    return (
                      <span key={o.id} className="text-xs font-semibold text-emerald-700">
                        {item?.emoji ?? DRINKS[o.drink]?.emoji} {item?.label ?? "طلبك"} وصلت ✅
                      </span>
                    );
                  })}
              </div>
              {menuPanelOpen && (
                <div className="w-full space-y-3 rounded-xl border border-rule bg-paper p-3">
                  {MENU_CATEGORIES.map((cat) => (
                    <div key={cat.id}>
                      <p className="mb-1.5 text-xs font-extrabold text-ink">{cat.emoji} {cat.label}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {MENU.filter((m) => m.category === cat.id).map((item) => {
                          const afford = coins === null || coins >= item.price;
                          return (
                            <button
                              key={item.id}
                              onClick={() => void orderFromWaiter(item)}
                              disabled={ordering || !afford}
                              className="rounded-full border border-rule bg-paper-2 px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-amber-500 disabled:opacity-40"
                              title={afford ? `اطلب ${item.label} بـ${item.price} 🪙` : `محتاج ${item.price} 🪙 — معاك ${coins ?? 0}`}
                            >
                              {item.emoji} {item.label} · {item.price} 🪙
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <p className="text-[11px] font-semibold text-ink-soft">رصيدك الحالي: {coins !== null ? `${coins} 🪙` : "—"} · الهدية +٢٥ 🪙 كل ١٠ دقائق مذاكرة 🎁</p>
                </div>
              )}
            </div>
          )}

          {notice && <p className="mb-3 text-sm font-bold text-emerald-600">{notice}</p>}
          {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

          {/* ── scene الكافيه ── */}
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold text-ink">🟢 متصلين دلوقتي ({students.length})</h2>
            <p className="text-xs text-ink-soft">دوس على أي شخصية للاختيارات</p>
          </div>

          {/* C45 — فعاليات الكافيه */}
          {events.length > 0 && (
            <div className="mb-4 space-y-2">
              {events.map((ev) => {
                const now = Date.now();
                const active = now >= Date.parse(ev.starts_at) && now <= Date.parse(ev.ends_at);
                return (
                  <div key={ev.id} className="rounded-2xl border border-purple-200 bg-purple-50 p-3">
                    <p className="text-base font-bold text-purple-900">
                      {active ? "🔴 جاري الآن: " : "📅 "}
                      {ev.title}
                    </p>
                    {ev.description && <p className="mt-0.5 text-sm text-purple-800">{ev.description}</p>}
                    <p className="mt-1 text-xs text-purple-700">
                      {new Date(ev.starts_at).toLocaleString("ar-EG", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
                      {" — "}
                      {new Date(ev.ends_at).toLocaleString("ar-EG", { hour: "2-digit", minute: "2-digit" })}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          <div
            ref={sceneRef}
            className={`relative overflow-hidden rounded-3xl border-2 p-6 min-h-[420px] ${
              decor === "ramadan"
                ? "border-purple-300 bg-gradient-to-b from-purple-900 via-indigo-900 to-purple-800"
                : decor === "winter"
                  ? "border-sky-200 bg-gradient-to-b from-sky-100 via-indigo-100 to-sky-200"
                  : "border-amber-200 bg-gradient-to-b from-amber-100 via-orange-100 to-amber-200"
            }`}
          >
            {/* C45 — ديكورات المواسم */}
            {decor === "winter" && (
              <div className="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
                {Array.from({ length: 10 }).map((_, i) => (
                  <span
                    key={i}
                    className="cafe-snow absolute top-0 text-2xl"
                    style={{ left: `${(i * 7) % 100}%`, animationDuration: `${4 + (i % 5)}s`, animationDelay: `${i * 0.7}s` }}
                  >
                    ❄️
                  </span>
                ))}
              </div>
            )}
            {decor === "ramadan" && (
              <>
                <div className="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
                  {Array.from({ length: 10 }).map((_, i) => (
                    <span
                      key={i}
                      className="cafe-twinkle absolute text-xs text-amber-200"
                      style={{ left: `${(i * 11) % 100}%`, top: `${8 + ((i * 13) % 40)}%`, animationDelay: `${i * 0.4}s` }}
                    >
                      ✦
                    </span>
                  ))}
                </div>
                <span className="cafe-lantern absolute top-2 start-3 z-10 text-4xl" aria-hidden="true">
                  🏮
                </span>
                <span className="absolute top-2 end-3 z-10 text-4xl" aria-hidden="true">
                  🌙
                </span>
                <span className="absolute top-2 start-1/2 z-10 -translate-x-1/2 rounded-full bg-purple-700/90 px-4 py-1.5 text-xs font-bold text-amber-200">
                  🌙 رمضان كريم
                </span>
              </>
            )}
            {/* C47 — ديكور الكافيه: شبابيك + لمبات معلقة + رفوف + لوحة المنيو */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-0 flex items-start justify-between px-6 pt-1" aria-hidden="true">
              <span className="cafe-sway text-2xl">🪟</span>
              <span className="cafe-sway text-xl" style={{ animationDelay: ".8s" }}>💡</span>
              <span className="hidden rounded-lg border border-amber-900/40 bg-amber-950/85 px-3 py-1 text-[11px] font-bold text-amber-100 sm:block">
                ☕ قهوة · 🍵 شاي · 🥤 نسكافيه · 🍊 عصير · 💧 مية
              </span>
              <span className="cafe-sway text-xl" style={{ animationDelay: "1.6s" }}>💡</span>
              <span className="cafe-sway text-2xl" style={{ animationDelay: "2.2s" }}>🪟</span>
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-16 bg-[repeating-linear-gradient(90deg,rgba(120,72,20,.18)_0_40px,rgba(120,72,20,.08)_40px_80px)]" aria-hidden="true" />
            <span className="pointer-events-none absolute bottom-3 start-4 z-0 text-2xl" aria-hidden="true">🪴</span>
            <span className="pointer-events-none absolute bottom-3 end-4 z-0 text-2xl" aria-hidden="true">🪴</span>

            {/* C48 — منطقة الطاقم والموظفين خلف الكاونتر */}
            <div className="relative mb-3 mt-8 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300 bg-white/80 px-5 py-4 shadow-sm">
              <p className="text-sm font-bold text-amber-900">🧑‍🍳 منطقة الطاقم والموظفين · 🛎️ الكاونتر</p>
              <div className="flex items-center gap-3 text-xs font-bold text-amber-900" aria-hidden="true">
                <span className="cafe-bob inline-block text-2xl">👨‍🍳</span>
                <span>باريستا</span>
                <span className="text-2xl">🧾</span>
                <span>كاشير</span>
                <span className="cafe-bob inline-block text-2xl" style={{ animationDelay: ".7s" }}>🧑‍🍳</span>
                <span>ويتر</span>
              </div>
              <div className="flex items-center gap-4 text-3xl">
                {(Object.keys(DRINKS) as (keyof typeof DRINKS)[]).map((d, i) => (
                  <span key={d} className="relative inline-block" title={DRINKS[d].label}>
                    {DRINKS[d].emoji}
                    <span className="cafe-steam absolute -top-2 start-1/2 text-sm" style={{ animationDelay: `${i * 0.5}s` }}>
                      ~
                    </span>
                  </span>
                ))}
              </div>
            </div>

            {/* البيانو في ركن + ممر الويتر بين الكاونتر والترابيزات */}
            <div className="mb-1 flex items-center justify-between">
              <div className="relative text-5xl" title="بيانو الكافيه">
                🎹
                <span className="cafe-note absolute -top-3 start-2 text-lg text-amber-600">♪</span>
                <span className="cafe-note absolute -top-4 start-6 text-base text-amber-500" style={{ animationDelay: "1.2s" }}>
                  ♫
                </span>
              </div>
              <span className="rounded-full border border-dashed border-amber-700/60 bg-white/70 px-3 py-1 text-[11px] font-bold text-amber-900">
                🚶‍♂️ ممر الويتر — من الكاونتر للترابيزات
              </span>
              <span className="text-2xl" aria-hidden="true">📚</span>
            </div>

                        {/* C48 — الكافيه متقسم: لاونج 🛋️ (شطرنج وماتش) | ركن مذاكرة 📚 */}
            {loading ? (
              <p className="flex items-center gap-2 py-6 text-sm text-ink-soft">
                <Loader2 className="h-4 w-4 animate-spin" /> جارٍ تحميل الكافيه...
              </p>
            ) : (
              <div className="relative z-10 mt-3 grid gap-3 md:grid-cols-2">
                {/* اللاونج */}
                <section className="rounded-2xl border border-teal-200/70 bg-teal-50/60 p-3" aria-label="اللاونج">
                  <h3 className="text-sm font-extrabold text-teal-900">🛋️ اللاونج — شطرنج وماتش وقعدة حلوة</h3>
                  <div className="mt-2 flex items-center justify-between rounded-xl bg-teal-950/90 px-3 py-2 text-white" aria-hidden="true">
                    <span className="text-sm font-bold">📺 ماتش شغال <span className="cafe-ball">⚽</span></span>
                    <span className="text-xs font-bold text-amber-200">مصر ٢ - ١</span>
                    <span className="text-sm">♟️ طاولة شطرنج</span>
                  </div>
                  {loungeStudents.length === 0 ? (
                    <p className="py-6 text-center text-xs font-semibold text-teal-800/80">اللاونج فاضي — تعال اقعد العب شطرنج أو اتفرج على الماتش 🎬</p>
                  ) : (
                    <div className="flex flex-wrap items-end justify-center gap-x-4 gap-y-5 py-3">
                      {loungeStudents.map((s, i) => renderSeat(s, i))}
                    </div>
                  )}
                </section>

                {/* ركن المذاكرة */}
                <section className="rounded-2xl border border-amber-300/70 bg-white/50 p-3" aria-label="ركن المذاكرة">
                  <h3 className="text-sm font-extrabold text-amber-900">📚 ركن المذاكرة — هدوء وتركيز</h3>
                  <p className="mt-1 text-[11px] font-semibold text-amber-800/80">كل ١٠ دقائق مذاكرة ليها هدية +٢٥ 🪙 من الكافيه</p>
                  {studyStudents.length === 0 ? (
                    <p className="py-6 text-center text-xs font-semibold text-amber-800/80">الركن فاضي دلوقتي — ادخل وذاكر واكسب هدايا الكافيه 🎁</p>
                  ) : (
                    <div className="flex flex-wrap items-end justify-center gap-x-4 gap-y-5 py-3">
                      {studyStudents.map((s, i) => renderSeat(s, i))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* C48 — شخصيتي ماشية بالاتجاهات بين المناطق */}
            {walkingTo && (
              <div
                className={`pointer-events-none absolute bottom-20 z-30 flex items-center gap-1 ${walkingTo === "lounge" ? "cafe-walk-to-end" : "cafe-walk-to-start"}`}
                aria-hidden="true"
              >
                <span className="rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-bold text-ink shadow">
                  رايح {ZONES[walkingTo].label} {ZONES[walkingTo].arrow}
                </span>
                <span className="cafe-bob inline-block text-3xl" style={{ transform: walkingTo === "study" ? "scaleX(-1)" : "none" }}>🚶‍♂️</span>
              </div>
            )}

            {/* C47 — الويتر بيتحرك في ممره بين الكاونتر والترابيزات وبيكلم كل طالب */}
            {students.length > 0 && (
              <div
                className="cafe-waiter-walk pointer-events-none absolute z-30 flex flex-col items-center"
                style={{
                  left: waiter.x === null ? "88%" : waiter.x,
                  top: waiter.y,
                  transform: "translate(-50%, -88%)",
                }}
                aria-hidden="true"
              >
                <span className="cafe-pop mb-0.5 max-w-44 rounded-2xl rounded-b-sm bg-white px-2.5 py-1 text-center text-[11px] font-bold text-ink shadow-md">
                  {waiter.line}
                </span>
                <span className="relative block text-4xl" style={{ transform: waiter.flip ? "scaleX(-1)" : "none" }} title="الويتر بيخدم">
                  <span className="cafe-bob block">🧑‍🍳</span>
                  <span className="absolute -end-5 top-2 text-xl">
                    🍽️{waiter.servingDrink ? (MENU_BY_ID[waiter.servingDrink]?.emoji ?? DRINKS[waiter.servingDrink as keyof typeof DRINKS]?.emoji ?? "") : ""}
                  </span>
                </span>
              </div>
            )}
            {/* الأرضية */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 -z-0 h-2 bg-amber-900/30" aria-hidden="true" />
          </div>
        </>
      )}
    </main>
  );
}
