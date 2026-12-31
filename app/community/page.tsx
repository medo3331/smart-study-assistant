"use client";

// ===========================================================================
// MAGICLY — Community C1: مركز الاكتشاف والعلاقات
// ===========================================================================
// تابات: اكتشف (بحث + اقتراحات) · الأصدقاء · الطلبات · ملفي
// كل الإجراءات عبر /api/community/* والـRPCs بتفرض الخصوصية والحظر سيرفر سايد.
// ===========================================================================

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, UserPlus, Users, Bell, User as UserIcon, Trophy, Check, X, MessageCircle, Rss, Bookmark, Hash, Crown, Flame, Plus, Sparkles, PenLine, Brain, Home, MoreHorizontal, ChevronDown, Coffee } from "lucide-react";
import type { SocialProfileSummary, CommunityPostRow, PostReactionsSummary } from "@/lib/community/types";
import { relationErrorAr } from "@/lib/community/types";
import PostCard from "@/components/community/PostCard";
import CommunityComposer from "@/components/community/CommunityComposer";
import StoriesBar from "@/components/community/StoriesBar";
import ModerationStatus from "@/components/community/ModerationStatus";

type LeaderRow = {
  rank: number;
  user_id: string;
  display_name: string | null;
  public_user_code: string | null;
  avatar_url: string | null;
  xp: number;
  streak: number | null;
};

type FriendRow = {
  friend_id: string;
  display_name: string | null;
  avatar_url: string | null;
  public_user_code: string | null;
  friends_since: string;
};

type RequestRow = {
  request_id: string;
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
  public_user_code: string | null;
  created_at: string;
};

type SocialProfile = {
  display_name: string | null;
  handle: string | null;
  bio: string | null;
  avatar_url: string | null;
  cover_url: string | null;
  university: string | null;
  faculty: string | null;
  major: string | null;
  year: string | null;
  interests: string[] | null;
  account_privacy: "public" | "private";
  allow_friend_requests: boolean;
  allow_messages: boolean;
  show_academic_info: boolean;
};

type Tab = "feed" | "community" | "requests" | "saved" | "profile" | "rank";

const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:opacity-50 disabled:cursor-not-allowed";
const primaryBtn = `${btn} bg-marker text-[var(--on-accent)] hover:opacity-90`;
const ghostBtn = `${btn} border border-rule text-ink hover:bg-paper-2`;
const smallBtn = "inline-flex items-center gap-1.5 rounded-lg border border-rule px-2.5 py-1 text-xs font-semibold text-ink transition hover:bg-paper-2 disabled:opacity-50";
const inputCls = "w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-marker";

// C39 — redesign: 5 أقسام واضحة في التنقل + «المزيد» للقائمة الفرعية
const MAIN_TABS: { id: Tab; label: string; icon: typeof Search }[] = [
  { id: "feed", label: "الرئيسية", icon: Home },
  { id: "community", label: "المجتمع", icon: Users },
];
const MORE_TABS: { id: Tab; label: string; icon: typeof Search }[] = [
  { id: "rank", label: "🏆 الترتيب والصدارة", icon: Trophy },
  { id: "saved", label: "المحفوظات", icon: Bookmark },
  { id: "requests", label: "طلبات الصداقة", icon: Bell },
  { id: "profile", label: "ملفي", icon: UserIcon },
];
const NAV_LINK_CLS =
  "inline-flex shrink-0 items-center gap-2 rounded-full border border-rule bg-paper-2 px-4 py-2 text-sm font-semibold text-ink shadow-sm transition hover:bg-paper/50";

export default function CommunityHubPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("feed");
  const [moreOpen, setMoreOpen] = useState(false);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  // feed
  const [feed, setFeed] = useState<CommunityPostRow[]>([]);
  const [reactionsMap, setReactionsMap] = useState<Record<string, PostReactionsSummary>>({});
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedBefore, setFeedBefore] = useState<string | null>(null);
  const [feedDone, setFeedDone] = useState(false);
  // الكومبوزر في مكوّن مستقل CommunityComposer (C7 + Magic AI)

  // leaderboard + trending
  const [leaderboard, setLeaderboard] = useState<LeaderRow[]>([]);
  const [myRank, setMyRank] = useState<number | null>(null);
  const [weeklyBoard, setWeeklyBoard] = useState<LeaderRow[]>([]);
  const [myWeeklyRank, setMyWeeklyRank] = useState<number | null>(null);
  const [lbScope, setLbScope] = useState<"week" | "all">("week");
  const [trending, setTrending] = useState<{ tag: string; post_count: number }[]>([]);
  // C32 — إحصائيات الهيدر + إشارة فتح الكومبوزر من الزرار العائم
  const [stats, setStats] = useState({ active_today: 0, members: 0, posts_today: 0 });
  const [composerSignal, setComposerSignal] = useState(0);

  // saved
  const [savedPosts, setSavedPosts] = useState<CommunityPostRow[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);

  // discover
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SocialProfileSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [suggestions, setSuggestions] = useState<SocialProfileSummary[]>([]);
  const [requested, setRequested] = useState<Record<string, "sent" | "error">>({});

  // friends & requests
  const [friends, setFriends] = useState<FriendRow[]>([]);
  const [incoming, setIncoming] = useState<RequestRow[]>([]);
  const [outgoing, setOutgoing] = useState<RequestRow[]>([]);
  const [relationsLoading, setRelationsLoading] = useState(false);

  // profile editor
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [interestsText, setInterestsText] = useState("");
  const [handleDraft, setHandleDraft] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [canModerate, setCanModerate] = useState(false);

  const loadRelations = useCallback(async () => {
    setRelationsLoading(true);
    try {
      const res = await fetch("/api/community/friends");
      if (res.status === 401) {
        setAuthed(false);
        return;
      }
      setAuthed(true);
      const data = await res.json();
      if (data.success) {
        setFriends(data.friends || []);
        setIncoming(data.incoming || []);
        setOutgoing(data.outgoing || []);
      }
    } catch {
      setActionError("مشكلة شبكة — حاول تاني.");
    } finally {
      setRelationsLoading(false);
    }
  }, []);

  const loadSuggestions = useCallback(async () => {
    try {
      const res = await fetch("/api/community/suggestions");
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) setSuggestions(data.suggestions || []);
    } catch {
      // الاقتراحات ليست حرجة — نتجاهل الفشل بصمت
    }
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      const res = await fetch("/api/community/profile");
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && data.profile) {
        setProfile(data.profile);
        if (data.profile.user_id) setCurrentUserId(data.profile.user_id);
        setInterestsText((data.profile.interests || []).join("، "));
        setHandleDraft(data.profile.handle ?? "");
      }
    } catch {
      // تجاهل
    }
  }, []);

  const loadFeed = useCallback(async (before?: string | null, append = false) => {
    setFeedLoading(true);
    try {
      const url = `/api/community/posts${before ? `?before=${encodeURIComponent(before)}` : ""}`;
      const res = await fetch(url);
      const data = await res.json();
      const posts: CommunityPostRow[] = data.success ? data.posts || [] : [];
      setFeed((prev) => (append ? [...prev, ...posts] : posts));
      if (posts.length < 20) setFeedDone(true);
      else setFeedBefore(posts[posts.length - 1]?.created_at ?? null);
      // C33 — عدّادات التفاعلات لدفعة المنشورات في طلب واحد
      if (posts.length > 0) {
        try {
          const rres = await fetch("/api/community/reactions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ postIds: posts.map((p) => p.post_id) }),
          });
          const rdata = await rres.json().catch(() => null);
          if (rres.ok && rdata?.success) {
            setReactionsMap((prev) => ({ ...prev, ...(rdata.perPost ?? {}) }));
          }
        } catch {
          // تجاهل — الكروت هتجلب تفاعلاتها لوحدها لو مفيش
        }
      }
    } catch {
      setFeed([]);
    } finally {
      setFeedLoading(false);
    }
  }, []);

  const loadSaved = useCallback(async () => {
    setSavedLoading(true);
    try {
      const res = await fetch("/api/community/saved-posts");
      const data = await res.json();
      setSavedPosts(data.success ? data.posts || [] : []);
    } catch {
      setSavedPosts([]);
    } finally {
      setSavedLoading(false);
    }
  }, []);

  const loadLeaderboard = useCallback(async () => {
    try {
      const res = await fetch("/api/community/leaderboard");
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        setLeaderboard(data.leaderboard || []);
        setMyRank(data.myRank ?? null);
        setWeeklyBoard(data.weekly || []);
        setMyWeeklyRank(data.myWeeklyRank ?? null);
      }
    } catch {
      // تجاهل
    }
  }, []);

  const loadTrending = useCallback(async () => {
    try {
      const res = await fetch("/api/community/trending");
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) setTrending(data.trending || []);
    } catch {
      // تجاهل
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loadFeed is shared with pagination handlers; setState is part of the async fetch lifecycle, not render sync
    if (tab === "feed" && feed.length === 0 && !feedDone) void loadFeed(null, false);
    if (tab === "saved" && savedPosts.length === 0) void loadSaved();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loadLeaderboard is shared with refresh flows; setState is part of the async fetch lifecycle, not render sync
    void loadLeaderboard();
    void loadTrending();
    // C32 — إحصائيات الهيدر
    void (async () => {
      try {
        const res = await fetch("/api/community/stats");
        const d = await res.json().catch(() => null);
        if (res.ok && d?.success) {
          setStats({ active_today: d.active_today ?? 0, members: d.members ?? 0, posts_today: d.posts_today ?? 0 });
        }
      } catch { /* الهيدر يعرض أصفار */ }
    })();
  }, [loadLeaderboard, loadTrending]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- shared loaders (also called after follow actions); setState is part of the async fetch lifecycle, not render sync
    void loadRelations();
    void loadSuggestions();
    void loadProfile();
  }, [loadRelations, loadSuggestions, loadProfile]);

  // هل المستخدم مشرف مجتمع؟ لإظهار رابط لوحة الإشراف داخل المجتمع
  useEffect(() => {
    void fetch("/api/community/can-moderate")
      .then((r) => r.json())
      .then((d) => setCanModerate(d.success && d.canModerate === true))
      .catch(() => undefined);
  }, []);

  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(`/api/users/search?query=${encodeURIComponent(q)}&limit=20`);
      const data = await res.json();
      setResults(data.success ? data.profiles || [] : []);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }, []);

  const sendFriendRequest = async (targetId: string) => {
    setActionError(null);
    try {
      const res = await fetch("/api/community/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request", target: targetId }),
      });
      const data = await res.json();
      if (data.ok === false) {
        setRequested((prev) => ({ ...prev, [targetId]: "error" }));
        setActionError(relationErrorAr(data.code, data.error || "تعذّر إرسال الطلب."));
      } else {
        setRequested((prev) => ({ ...prev, [targetId]: "sent" }));
        void loadSuggestions();
      }
    } catch {
      setActionError("مشكلة شبكة — حاول تاني.");
    }
  };

  const friendAction = async (
    action: "accept" | "reject" | "cancel" | "remove",
    payload: { requestId?: string; target?: string },
  ) => {
    setActionError(null);
    try {
      const res = await fetch("/api/community/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await res.json();
      if (data.ok === false) {
        setActionError(relationErrorAr(data.code, data.error || "تعذّر تنفيذ الإجراء."));
      }
      await loadRelations();
    } catch {
      setActionError("مشكلة شبكة — حاول تاني.");
    }
  };

  const startChat = async (targetId: string) => {
    setActionError(null);
    try {
      const res = await fetch("/api/messages/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receiver_profile_id: targetId, note: "" }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setActionError(data?.error || "تعذّر بدء المحادثة.");
        return;
      }
      router.push("/inbox");
    } catch {
      setActionError("مشكلة شبكة — حاول تاني.");
    }
  };

  const saveProfile = async () => {
    if (!profile) return;
    setSavingProfile(true);
    setProfileSaved(false);
    setProfileError(null);
    try {
      const interests = interestsText
        .split(/[,،]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/community/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...profile, interests, handle: handleDraft.trim() || null }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setProfileError(data.error || "تعذّر الحفظ.");
      } else {
        setProfileSaved(true);
        void loadProfile();
      }
    } catch {
      setProfileError("مشكلة شبكة — حاول تاني.");
    } finally {
      setSavingProfile(false);
    }
  };

  if (authed === false) {
    return (
      <main className="mx-auto w-full max-w-2xl px-4 py-16 text-center" dir="rtl">
        <Users className="mx-auto mb-4 h-12 w-12 text-ink-soft" />
        <h1 className="text-2xl font-extrabold text-ink">مجتمع Magicly</h1>
        <p className="mt-2 text-sm text-ink-soft">
          سجّل دخولك عشان تلاقي زمايلك، تبعت طلبات صداقة، وتتابع طلاب في نفس مجالك.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/login?next=/community" className={primaryBtn}>
            تسجيل الدخول
          </Link>
          <Link href="/community/competitions" className={ghostBtn}>
            تحديات المجتمع
          </Link>
        </div>
      </main>
    );
  }

  const pendingCount = incoming.length;

  return (
    <main className="mx-auto w-full max-w-5xl px-3 py-5 sm:px-5 sm:py-8" dir="rtl">
      {/* C32 — هيدر احترافي: بانر متدرج + إحصائيات حية + روابط سريعة */}
      <header className="mb-5 overflow-hidden rounded-3xl bg-gradient-to-l from-violet-600 via-indigo-600 to-violet-700 p-6 text-white shadow-lg shadow-violet-200 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-white/70">
              <Sparkles className="h-3.5 w-3.5" /> مجتمع Magicly
            </p>
            <h1 className="text-2xl font-extrabold leading-snug sm:text-3xl">
              زمايلك في نفس الجامعة والتخصص
            </h1>
            <p className="mt-1.5 max-w-xl text-sm text-white/80">
              انشر إنجازك، اسأل زمايلك، شارك في التحديات — وكل ده بمجتمع بيذاكر زيّك.
            </p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-3" aria-label="إحصائيات المجتمع">
          {[
            { label: "طالب نشط النهاردة", value: stats.active_today, emoji: "🟢" },
            { label: "طالب في المجتمع", value: stats.members, emoji: "👥" },
            { label: "منشور النهاردة", value: stats.posts_today, emoji: "✍️" },
          ].map((s) => (
            <div key={s.label} className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-2 backdrop-blur">
              <span aria-hidden>{s.emoji}</span>
              <span className="font-extrabold">{s.value.toLocaleString("ar-EG")}</span>
              <span className="text-xs text-white/75">{s.label}</span>
            </div>
          ))}
        </div>
      </header>

      {actionError && (
        <div className="mb-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-red-600" role="alert">
          {actionError}
        </div>
      )}

      {/* C39 — redesign: تنقل واضح — 5 أقسام + المزيد */}
      <div className="sticky top-0 z-20 -mx-3 mb-5 bg-paper/80 px-3 py-2 backdrop-blur sm:-mx-5 sm:px-5">
        <nav className="flex items-center gap-2 overflow-x-auto pb-1" aria-label="أقسام المجتمع">
          {MAIN_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              aria-current={tab === id ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold shadow-sm transition ${
                tab === id
                  ? "bg-gradient-to-l from-violet-600 to-indigo-600 text-white"
                  : "border border-rule bg-paper-2 text-ink hover:bg-paper/50"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
          <Link href="/community/study-rooms" className={NAV_LINK_CLS}>
            <Brain className="h-4 w-4" />
            غرف المذاكرة
          </Link>
          {/* C43/C44 — كافيه المذاكرة: لوحة الحضور الحيّة */}
          <Link href="/community/workstation" className={NAV_LINK_CLS}>
            <Coffee className="h-4 w-4" />
            كافيه المذاكرة
          </Link>
          <Link href="/community/competitions" className={NAV_LINK_CLS}>
            <Trophy className="h-4 w-4" />
            المسابقات
          </Link>
          <Link href="/community/communication-center" className={NAV_LINK_CLS}>
            <MessageCircle className="h-4 w-4" />
            رسائلي
          </Link>
          {/* المزيد — قائمة full-width تحت الـnav (موبيل وديسكتوب) */}
          <button
            onClick={() => setMoreOpen((v) => !v)}
            className={`${NAV_LINK_CLS} ${moreOpen || MORE_TABS.some((t) => t.id === tab) ? "border-marker/40 text-marker" : ""}`}
            aria-expanded={moreOpen}
            aria-haspopup="menu"
          >
            <MoreHorizontal className="h-4 w-4" />
            المزيد
            <ChevronDown className={`h-3 w-3 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
          </button>
        </nav>
        {moreOpen && (
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" role="menu" aria-label="أقسام إضافية">
            {MORE_TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                role="menuitem"
                onClick={() => {
                  setTab(id);
                  setMoreOpen(false);
                }}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                  tab === id ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper-2 text-ink hover:border-marker"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{label}</span>
                {id === "requests" && pendingCount > 0 && (
                  <span className="ms-auto rounded-full bg-danger px-1.5 text-xs font-bold text-[var(--on-danger)]">{pendingCount}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 🛡️ C9 — رابط لوحة الإشراف للمشرفين (يظهر للمخوّلين فقط) */}
      {canModerate && (
        <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5">
          <span className="flex items-center gap-2 text-xs font-bold text-amber-700">
            🛡️ أنت مشرف مجتمع — عندك صلاحيات مراجعة التقارير والعقوبات
          </span>
          <Link
            href="/community/moderation"
            className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-onmarker transition hover:bg-amber-500"
          >
            فتح لوحة الإشراف
          </Link>
        </div>
      )}

      {/* 🛡️ C4 — لافتة حالة الإشراف (عقوبة نشطة / اعتراض) */}
      <ModerationStatus />

      {/* -------------------------------------------------------- الفيد --- */}
      {tab === "feed" && (
        <section className="space-y-4">
          {/* الحالات (ستوريز — C18) */}
          <StoriesBar />

          {/* الكومبوزر (C7 — مطوّر + Magic AI) */}
          <div id="community-composer">
            <CommunityComposer
              displayName={profile?.display_name}
              openSignal={composerSignal}
              onPublished={() => {
                setFeedDone(false);
                void loadFeed(null, false);
                void loadTrending();
              }}
            />
          </div>

          {/* المنشورات */}
          {feedLoading && feed.length === 0 ? (
            <p className="rounded-xl border border-rule bg-paper-2 px-4 py-6 text-center text-sm text-ink-soft">
              جارٍ تحميل الفيد...
            </p>
          ) : feed.length === 0 ? (
            <p className="rounded-xl border border-rule bg-paper-2 px-4 py-6 text-center text-sm text-ink-soft">
              الفيد فاضي لسه — انشر أول منشور، أو ضيف أصدقاء من تاب «المجتمع» عشان تشوف منشوراتهم هنا.
            </p>
          ) : (
            <>
              {feed.map((p) => (
                <PostCard
                  key={p.post_id}
                  post={p}
                  currentUserId={currentUserId}
                  onDeleted={(id) => setFeed((prev) => prev.filter((x) => x.post_id !== id))}
                  onQuoted={() => void loadFeed(null, false)}
                  reactions={reactionsMap[p.post_id] ?? null}
                />
              ))}
              {!feedDone && feedBefore && (
                <button
                  onClick={() => void loadFeed(feedBefore, true)}
                  disabled={feedLoading}
                  className={`${ghostBtn} mx-auto block`}
                >
                  {feedLoading ? "جارٍ التحميل..." : "تحميل المزيد"}
                </button>
              )}
            </>
          )}
        </section>
      )}

      {/* --------------------------------------------------- الترتيب --- */}
      {tab === "rank" && (
        <section className="space-y-4">
          {/* الصدارة — ترتيب الطلاب حسب XP (أسبوعي / الكل) */}
          {(lbScope === "week" ? weeklyBoard : leaderboard).length > 0 && (
            <div className="rounded-2xl border border-rule bg-paper-2 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <Crown className="h-4 w-4 text-amber-500" />
                  صدارة الطلاب {lbScope === "week" ? "(آخر 7 أيام)" : "(XP)"}
                </h2>
                <div className="flex items-center gap-2">
                  <div className="flex rounded-full border border-rule bg-paper p-0.5 text-xs">
                    <button
                      onClick={() => setLbScope("week")}
                      className={`rounded-full px-3 py-1 transition ${lbScope === "week" ? "bg-marker/10 font-bold text-marker" : "text-ink-soft hover:text-ink"}`}
                    >
                      الأسبوع
                    </button>
                    <button
                      onClick={() => setLbScope("all")}
                      className={`rounded-full px-3 py-1 transition ${lbScope === "all" ? "bg-marker/10 font-bold text-marker" : "text-ink-soft hover:text-ink"}`}
                    >
                      الكل
                    </button>
                  </div>
                  {lbScope === "all" && myRank !== null && (
                    <span className="rounded-full bg-marker/10 px-3 py-1 text-xs font-bold text-marker">
                      ترتيبك: #{myRank}
                    </span>
                  )}
                  {lbScope === "week" && myWeeklyRank !== null && (
                    <span className="rounded-full bg-marker/10 px-3 py-1 text-xs font-bold text-marker">
                      ترتيبك: #{myWeeklyRank}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex gap-3 overflow-x-auto pb-1">
                {(lbScope === "week" ? weeklyBoard : leaderboard).map((l) => (
                  <Link
                    key={l.user_id}
                    href={`/u/${l.public_user_code ?? l.user_id}`}
                    className="flex w-24 shrink-0 flex-col items-center gap-1 rounded-xl border border-rule bg-paper p-2 text-center transition hover:border-marker/50"
                  >
                    {l.rank <= 3 && <span aria-hidden>{l.rank === 1 ? "🥇" : l.rank === 2 ? "🥈" : "🥉"}</span>}
                    {l.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={l.avatar_url} alt="" className="h-10 w-10 rounded-full object-cover" />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-marker/10 font-bold text-marker">
                        {(l.display_name || "؟").trim().charAt(0)}
                      </div>
                    )}
                    <span className="w-full truncate text-xs font-bold text-ink">{l.display_name || "طالب"}</span>
                    <span className="text-[11px] text-ink-soft">{l.xp} XP</span>
                    {l.streak !== null && l.streak > 0 && (
                      <span className="flex items-center gap-0.5 text-[11px] text-amber-600">
                        <Flame className="h-3 w-3" />{l.streak}
                      </span>
                    )}
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* ترندات الهاشتاجات */}
          {trending.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 text-xs font-bold text-ink-soft">
                <Flame className="h-3.5 w-3.5 text-amber-500" /> ترند:
              </span>
              {trending.map((t) => (
                <Link
                  key={t.tag}
                  href={`/community/tag/${encodeURIComponent(t.tag)}`}
                  className="inline-flex items-center gap-1 rounded-full border border-rule bg-paper-2 px-3 py-1 text-xs font-semibold text-marker transition hover:bg-paper"
                >
                  <Hash className="h-3 w-3" />
                  {t.tag}
                  <span className="text-ink-soft">({t.post_count})</span>
                </Link>
              ))}
            </div>
          )}

        </section>
      )}

      {/* --------------------------------------------------- المحفوظات --- */}
      {tab === "saved" && (
        <section>
          {savedLoading ? (
            <p className="text-sm text-ink-soft">جارٍ التحميل...</p>
          ) : savedPosts.length === 0 ? (
            <p className="rounded-xl border border-rule bg-paper-2 px-4 py-6 text-center text-sm text-ink-soft">
              مفيش منشورات محفوظة — اضغط «حفظ» على أي منشور في الفيد.
            </p>
          ) : (
            <div className="space-y-4">
              {savedPosts.map((p) => (
                <PostCard
                  key={p.post_id}
                  post={p}
                  currentUserId={currentUserId}
                  onDeleted={(id) => setSavedPosts((prev) => prev.filter((x) => x.post_id !== id))}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* ------------------------------------------------------- المجتمع: اكتشف + جروبات --- */}
      {tab === "community" && (
        <>
          <Link
            href="/community/groups"
            className="mb-4 flex items-center justify-between rounded-2xl border border-rule bg-paper-2 p-4 transition hover:border-marker"
          >
            <span className="flex items-center gap-2 text-sm font-bold text-ink">
              <Users className="h-4 w-4 text-marker" /> تصفّح جروبات الدراسة
            </span>
            <span className="text-xs text-marker">←</span>
          </Link>
        <section>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch(query);
            }}
            className="mb-4 flex gap-2"
            role="search"
          >
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالاسم أو كود MAG (مثال: MAG-ABC-1234)..."
              className="w-full rounded-xl border border-rule bg-paper-2 px-4 py-2.5 text-sm text-ink outline-none focus:border-marker"
              aria-label="بحث عن الطلاب"
            />
            <button type="submit" className={primaryBtn} disabled={searching}>
              {searching ? "جارٍ البحث..." : "بحث"}
            </button>
          </form>

          {results.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {results.map((p) => (
                <PersonCard
                  key={p.profile_id}
                  id={p.profile_id}
                  name={p.display_name}
                  avatarUrl={p.avatar_url}
                  subtitle={[p.university, p.faculty].filter(Boolean).join(" — ") || null}
                  bio={p.is_visible ? p.bio : null}
                  note={p.is_visible ? null : "حساب خاص — البيانات المختصرة فقط"}
                  action={
                    requested[p.profile_id] === "sent" ? (
                      <span className="text-xs font-semibold text-emerald-600">تم إرسال الطلب ✓</span>
                    ) : requested[p.profile_id] === "error" ? (
                      <span className="text-xs font-semibold text-red-600">حاول تاني</span>
                    ) : (
                      <button onClick={() => void sendFriendRequest(p.profile_id)} className={smallBtn}>
                        <UserPlus className="h-3.5 w-3.5" />
                        إضافة صديق
                      </button>
                    )
                  }
                />
              ))}
            </div>
          ) : (
            <>
              <h2 className="mb-3 text-lg font-bold text-ink">اقتراحات ليك</h2>
              {suggestions.length === 0 ? (
                <p className="rounded-xl border border-rule bg-paper-2 px-4 py-6 text-center text-sm text-ink-soft">
                  مفيش اقتراحات حاليًا — املأ بياناتك الأكاديمية في تاب «ملفي» عشان نقترحلك طلاب من نفس جامعتك وتخصصك.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {suggestions.map((p) => (
                    <PersonCard
                      key={p.profile_id}
                      id={p.profile_id}
                      name={p.display_name}
                      avatarUrl={p.avatar_url}
                      subtitle={[p.university, p.faculty, p.specialization].filter(Boolean).join(" — ") || null}
                      bio={p.is_visible ? p.bio : null}
                      action={
                        requested[p.profile_id] === "sent" ? (
                          <span className="text-xs font-semibold text-emerald-600">تم إرسال الطلب ✓</span>
                        ) : (
                          <button onClick={() => void sendFriendRequest(p.profile_id)} className={smallBtn}>
                            <UserPlus className="h-3.5 w-3.5" />
                            إضافة صديق
                          </button>
                        )
                      }
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </section>
        </>
      )}

      {/* ---------------------------------------------------- الأصدقاء (جوّه تاب المجتمع) --- */}
      {tab === "community" && (
        <section>
          {relationsLoading ? (
            <p className="text-sm text-ink-soft">جارٍ التحميل...</p>
          ) : friends.length === 0 ? (
            <p className="rounded-xl border border-rule bg-paper-2 px-4 py-6 text-center text-sm text-ink-soft">
              لسه مفيش أصدقاء — ابدأ من تاب «المجتمع» وابعت طلبات صداقة.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {friends.map((f) => (
                <PersonCard
                  key={f.friend_id}
                  id={f.friend_id}
                  name={f.display_name}
                  avatarUrl={f.avatar_url}
                  magCode={f.public_user_code}
                  action={
                    <div className="flex gap-2">
                      <button onClick={() => void startChat(f.friend_id)} className={smallBtn}>
                        <MessageCircle className="h-3.5 w-3.5" />
                        محادثة
                      </button>
                      <button
                        onClick={() => void friendAction("remove", { target: f.friend_id })}
                        className="rounded-lg px-2 py-1 text-xs font-semibold text-ink-soft hover:text-red-600"
                      >
                        إزالة
                      </button>
                    </div>
                  }
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* ----------------------------------------------------- الطلبات --- */}
      {tab === "requests" && (
        <section className="space-y-6">
          <div>
            <h2 className="mb-3 text-lg font-bold text-ink">طلبات واردة ({incoming.length})</h2>
            {incoming.length === 0 ? (
              <p className="rounded-xl border border-rule bg-paper-2 px-4 py-4 text-center text-sm text-ink-soft">
                مفيش طلبات واردة.
              </p>
            ) : (
              <div className="space-y-2">
                {incoming.map((r) => (
                  <div
                    key={r.request_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-paper-2 px-4 py-3"
                  >
                    <PersonInline name={r.display_name} magCode={r.public_user_code} userId={r.user_id} />
                    <div className="flex gap-2">
                      <button
                        onClick={() => void friendAction("accept", { requestId: r.request_id })}
                        className={`${smallBtn} !bg-emerald-600 !text-white`}
                      >
                        <Check className="h-3.5 w-3.5" />
                        قبول
                      </button>
                      <button
                        onClick={() => void friendAction("reject", { requestId: r.request_id })}
                        className="rounded-lg border border-rule px-3 py-1 text-xs font-semibold text-ink-soft hover:text-red-600"
                      >
                        <X className="ml-1 inline h-3.5 w-3.5" />
                        رفض
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <h2 className="mb-3 text-lg font-bold text-ink">طلبات أرسلتها ({outgoing.length})</h2>
            {outgoing.length === 0 ? (
              <p className="rounded-xl border border-rule bg-paper-2 px-4 py-4 text-center text-sm text-ink-soft">
                مفيش طلبات معلّقة.
              </p>
            ) : (
              <div className="space-y-2">
                {outgoing.map((r) => (
                  <div
                    key={r.request_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-paper-2 px-4 py-3"
                  >
                    <PersonInline name={r.display_name} magCode={r.public_user_code} userId={r.user_id} />
                    <button
                      onClick={() => void friendAction("cancel", { requestId: r.request_id })}
                      className="text-xs font-semibold text-ink-soft hover:text-red-600"
                    >
                      إلغاء الطلب
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* -------------------------------------------------------- ملفي --- */}
      {tab === "profile" && (
        <section className="mx-auto max-w-2xl">
          {!profile ? (
            <p className="text-sm text-ink-soft">جارٍ تحميل ملفك...</p>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveProfile();
              }}
              className="space-y-4 rounded-2xl border border-rule bg-paper-2 p-5"
            >
              <Field label="الاسم الظاهر">
                <input
                  value={profile.display_name ?? ""}
                  onChange={(e) => setProfile({ ...profile, display_name: e.target.value })}
                  className={inputCls}
                  maxLength={60}
                />
              </Field>
              <Field label="اسم المستخدم في المجتمع (يظهر باسم @user)">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-ink-soft" dir="ltr">@</span>
                  <input
                    value={handleDraft}
                    onChange={(e) => setHandleDraft(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                    className={`${inputCls} font-mono`}
                    dir="ltr"
                    maxLength={20}
                    placeholder="مثال: ahmed_2005"
                  />
                </div>
                <p className="mt-1 text-xs text-ink-soft">
                  3–20 حرف إنجليزي صغير أو أرقام أو _ — بيه البحث عنك في الرسايل والمجتمع، وتقدر تغيّره في أي وقت.
                </p>
              </Field>
              <Field label="نبذة عنك">
                <textarea
                  value={profile.bio ?? ""}
                  onChange={(e) => setProfile({ ...profile, bio: e.target.value })}
                  className={`${inputCls} min-h-24`}
                  maxLength={500}
                />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="الجامعة">
                  <input value={profile.university ?? ""} onChange={(e) => setProfile({ ...profile, university: e.target.value })} className={inputCls} />
                </Field>
                <Field label="الكلية">
                  <input value={profile.faculty ?? ""} onChange={(e) => setProfile({ ...profile, faculty: e.target.value })} className={inputCls} />
                </Field>
                <Field label="التخصص">
                  <input value={profile.major ?? ""} onChange={(e) => setProfile({ ...profile, major: e.target.value })} className={inputCls} />
                </Field>
                <Field label="السنة الدراسية">
                  <input value={profile.year ?? ""} onChange={(e) => setProfile({ ...profile, year: e.target.value })} className={inputCls} />
                </Field>
              </div>
              <Field label="الاهتمامات (افصل بينهم بفاصلة)">
                <input value={interestsText} onChange={(e) => setInterestsText(e.target.value)} className={inputCls} />
              </Field>
              <Field label="خصوصية الحساب">
                <select
                  value={profile.account_privacy}
                  onChange={(e) => setProfile({ ...profile, account_privacy: e.target.value as "public" | "private" })}
                  className={inputCls}
                >
                  <option value="public">عام — الطلاب يقدروا يلاقوك ويتابعوك</option>
                  <option value="private">خاص — طلب صداقة قبل الوصول لبياناتك</option>
                </select>
              </Field>
              <div className="space-y-2 rounded-xl bg-paper/40 p-3">
                <Toggle
                  label="السماح بطلبات الصداقة"
                  checked={profile.allow_friend_requests}
                  onChange={(v) => setProfile({ ...profile, allow_friend_requests: v })}
                />
                <Toggle
                  label="السماح بمراسلتك"
                  checked={profile.allow_messages}
                  onChange={(v) => setProfile({ ...profile, allow_messages: v })}
                />
                <Toggle
                  label="إظهار بياناتي الأكاديمية (الجامعة/الكلية/التخصص)"
                  checked={profile.show_academic_info}
                  onChange={(v) => setProfile({ ...profile, show_academic_info: v })}
                />
              </div>
              {profileError && <p className="text-sm text-red-600">{profileError}</p>}
              {profileSaved && <p className="text-sm text-emerald-600">تم الحفظ ✓</p>}
              <button type="submit" className={primaryBtn} disabled={savingProfile}>
                {savingProfile ? "جارٍ الحفظ..." : "حفظ التغييرات"}
              </button>
            </form>
          )}
        </section>
      )}

      {/* C32 — الزرار العائم لإضافة منشور (يفتح الكومبوزر في تاب الفيد) */}
      <button
        onClick={() => {
          setTab("feed");
          setComposerSignal((c) => c + 1);
          requestAnimationFrame(() => {
            document.getElementById("community-composer")?.scrollIntoView({ behavior: "smooth", block: "center" });
          });
        }}
        aria-label="إضافة منشور جديد"
        className="fixed bottom-6 left-6 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-l from-violet-600 to-indigo-600 text-white shadow-xl shadow-violet-300 transition hover:scale-105 active:scale-95"
      >
        <Plus className="h-6 w-6" />
      </button>
    </main>
  );
}

// ---------------------------------------------------------------- helpers ---

function PersonCard({
  id,
  name,
  avatarUrl,
  magCode,
  subtitle,
  bio,
  note,
  action,
}: {
  id: string;
  name: string | null;
  avatarUrl: string | null;
  magCode?: string | null;
  subtitle?: string | null;
  bio?: string | null;
  note?: string | null;
  action: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-rule bg-paper-2 p-4">
      <div className="flex items-start gap-3">
        <Avatar url={avatarUrl} name={name} />
        <div className="min-w-0 flex-1">
          <Link href={`/u/${magCode ?? id}`} className="block truncate font-bold text-ink hover:text-marker">
            {name || "طالب بدون اسم"}
          </Link>
          {magCode && <p className="text-xs text-ink-soft">{magCode}</p>}
          {subtitle && <p className="mt-0.5 truncate text-xs text-ink-soft">{subtitle}</p>}
          {bio && <p className="mt-1 line-clamp-2 text-xs text-ink-soft">{bio}</p>}
          {note && <p className="mt-1 text-xs italic text-ink-soft">{note}</p>}
        </div>
      </div>
      <div className="mt-3">{action}</div>
    </div>
  );
}

function PersonInline({ name, magCode, userId }: { name: string | null; magCode: string | null; userId: string }) {
  return (
    <div className="flex items-center gap-2">
      <Link href={`/u/${magCode ?? userId}`} className="font-semibold text-ink hover:text-marker">
        {name || "طالب"}
      </Link>
      {magCode && <span className="text-xs text-ink-soft">{magCode}</span>}
    </div>
  );
}

function Avatar({ url, name }: { url: string | null; name: string | null }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={name || "صورة"} className="h-12 w-12 shrink-0 rounded-full object-cover" />;
  }
  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-marker/10 text-lg font-bold text-marker">
      {(name || "؟").trim().charAt(0)}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-ink">{label}</span>
      {children}
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-sm text-ink">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
    </label>
  );
}
