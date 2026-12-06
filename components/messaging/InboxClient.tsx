"use client";

// ===========================================================================
// MAGICLY — صندوق الرسائل الموحد (C13 — إعادة بناء كاملة)
// ---------------------------------------------------------------------------
// دردشات · طلبات مراسلة · دعم فني — في صفحة واحدة.
// - المحادثات بأسماء وأفاتار وآخر رسالة (زي واتساب)
// - محادثة جديدة: بحث موحّد بالاسم أو @handle أو كود MAG
// - طلب المراسلة: يتبعت → الطرف التاني يقبل → المحادثة تفتح فورًا
//   (والأصدقاء بيبقوا محادثة مباشرة من غير طلب)
// - الدعم الفني مدموج في نفس الصندوق
// - تحديث تلقائي كل 10 ثواني للمحادثات و5 ثواني للرسايل المفتوحة
// ===========================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import * as ui from "@/components/ui";
import SupportSection from "@/components/communication/SupportSection";
import {
  Search, MessageCircle, Send, X, Plus, Inbox, LifeBuoy,
  UserPlus, Loader2, Check, ShieldAlert, Paperclip, Mic, Square,
  Pencil, Trash2, File as FileIcon, Users, Palette, CheckCheck, CornerUpLeft, Flag,
  Clock, Images, Download, Languages, BellRing, LogOut, Crown, Play, Pause, Shield,
} from "lucide-react";

type Member = { user_id: string; display_name: string | null; avatar_url: string | null; last_active_at: string | null; role?: string };

type Conversation = {
  id: string;
  title: string;
  other_avatar: string | null;
  last_message_body: string | null;
  last_message_at: string | null;
  message_count: number;
  is_group?: boolean;
  group_name?: string | null;
  group_code?: string | null;
  members?: Member[];
  participant_count?: number;
  other_last_active_at?: string | null;
  unread_count?: number;
  is_muted?: boolean;
  is_archived?: boolean;
  last_message_type?: string;
};

type Msg = {
  id: string;
  sender_id: string;
  body: string;
  is_deleted: boolean;
  created_at: string;
  message_type?: "text" | "image" | "audio" | "file" | string;
  media_url?: string | null;
  edited_at?: string | null;
  reply_to_id?: string | null;
  reactions?: Record<string, string[]> | null;
  mentions?: string[] | null;
  scheduled_at?: string | null;
};

// رسالة مجدولة (بتاعتي — لسه موعدها مجاش)
type ScheduledMsg = { id: string; body: string; message_type?: string | null; media_url?: string | null; scheduled_at: string };

// مرفق جاهز للإرسال (اترفع على التخزين)
type PendingMedia = { url: string; kind: "image" | "audio" | "file"; type: string; name?: string };

type SearchResult = {
  profile_id: string;
  display_name: string | null;
  handle: string | null;
  avatar_url: string | null;
  university: string | null;
};

type MsgRequest = {
  id: string;
  sender_id: string;
  status: string;
  note: string | null;
  created_at: string;
  direction?: "incoming" | "sent";
  sender_name: string | null;
  sender_handle: string | null;
  sender_avatar: string | null;
  receiver_name?: string | null;
  receiver_handle?: string | null;
  receiver_avatar?: string | null;
};

type Tab = "chats" | "requests" | "support";

const MAG_RE = /^MAG-[A-Z0-9]{3}-[A-Z0-9]{4}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// C19 — خلفيات الشات الجاهزة (ستايل واتساب)
const WALLPAPERS: { key: string; label: string; css: string }[] = [
  { key: "wp-aurora",  label: "شفق",     css: "linear-gradient(135deg,#0f2027,#203a43,#2c5364)" },
  { key: "wp-dusk",    label: "غروب",    css: "linear-gradient(135deg,#42275a,#734b6d)" },
  { key: "wp-mint",    label: "نعناع",   css: "linear-gradient(135deg,#d4fc79,#96e6a1)" },
  { key: "wp-sand",    label: "رمل",     css: "linear-gradient(135deg,#f6d365,#fda085)" },
  { key: "wp-sky",     label: "سما",     css: "linear-gradient(135deg,#89f7fe,#66a6ff)" },
  { key: "wp-rose",    label: "وردة",    css: "linear-gradient(135deg,#fbc2eb,#a6c1ee)" },
  { key: "wp-forest",  label: "غابة",    css: "linear-gradient(135deg,#134e5e,#71b280)" },
  { key: "wp-night",   label: "ليل",     css: "linear-gradient(135deg,#232526,#414345)" },
];

const wallpaperStyle = (wp: string): React.CSSProperties | undefined => {
  if (!wp) return undefined;
  if (wp.startsWith("http")) {
    return { backgroundImage: `url(${wp})`, backgroundSize: "cover", backgroundPosition: "center" };
  }
  const preset = WALLPAPERS.find((w) => w.key === wp);
  return preset ? { backgroundImage: preset.css } : undefined;
};

// ---------------------------------------------------------------------------
// C22 — مشغل الرسائل الصوتية: موجة تشغيل + تشغيل/إيقاف + سرعة ×1/×1.5/×2
// ---------------------------------------------------------------------------

const VOICE_SPEEDS = [1, 1.5, 2];

/** أعمدة الموجة — مشتقة بشكل حتمي من معرف الرسالة (نفس الرسالة = نفس الموجة) */
const voiceBars = (seed: string): number[] => {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return Array.from({ length: 26 }, (_, i) => {
    h = (Math.imul(h, 1103515245) + 12345) >>> 0;
    return 18 + ((h >>> (i % 9)) % 82);
  });
};

function VoicePlayer({ url, mine, seed }: { url: string; mine: boolean; seed: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0); // 0..1
  const [speedIdx, setSpeedIdx] = useState(0);
  const bars = useMemo(() => voiceBars(seed), [seed]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); }
    else { void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false)); }
  };

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % VOICE_SPEEDS.length;
    setSpeedIdx(next);
    if (audioRef.current) audioRef.current.playbackRate = VOICE_SPEEDS[next];
  };

  return (
    <div className="flex items-center gap-2 py-0.5">
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onTimeUpdate={(e) => {
          const a = e.currentTarget;
          if (a.duration && Number.isFinite(a.duration)) setProgress(Math.min(a.currentTime / a.duration, 1));
        }}
        onEnded={() => { setPlaying(false); setProgress(0); }}
      />
      <button
        onClick={toggle}
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${mine ? "bg-white/25 text-white" : "bg-marker/15 text-marker"}`}
        aria-label={playing ? "إيقاف" : "تشغيل"}
      >
        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
      </button>
      <div className="flex h-8 items-center gap-[2px]" dir="ltr">
        {bars.map((b, i) => (
          <span
            key={i}
            className={`w-[3px] rounded-full transition-colors ${i / bars.length <= progress ? (mine ? "bg-white" : "bg-marker") : (mine ? "bg-white/35" : "bg-slate-300")}`}
            style={{ height: `${b}%`, minHeight: 5, maxHeight: 30 }}
          />
        ))}
      </div>
      <button
        onClick={cycleSpeed}
        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${mine ? "bg-white/25 text-white" : "bg-marker/10 text-marker"}`}
        title="سرعة التشغيل"
      >
        ×{VOICE_SPEEDS[speedIdx]}
      </button>
    </div>
  );
}

/** C22 — تحويل مفتاح VAPID من base64url لـ Uint8Array (للاشتراك في Web Push) */
const urlBase64ToUint8Array = (base64: string): Uint8Array => {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

export default function InboxClient() {
  const [me, setMe] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("chats");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [convLoading, setConvLoading] = useState(true);
  const [selectedConv, setSelectedConv] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [msgLoading, setMsgLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [requests, setRequests] = useState<MsgRequest[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // مرجع زمني ثابت للرندر — Date.now()/new Date() أثناء الرندر مخالفة لقواعد purity
  const [renderNow] = useState(() => new Date());

  // نافذة محادثة جديدة
  const [newConvOpen, setNewConvOpen] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [requestNote, setRequestNote] = useState<{ state: "sent" | "incoming" | "error"; text: string } | null>(null);

  // نافذة جروب جديد (C18)
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [friends, setFriends] = useState<{ friend_id: string; display_name: string | null; avatar_url: string | null }[]>([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [groupPicked, setGroupPicked] = useState<Set<string>>(new Set());
  const [groupCreating, setGroupCreating] = useState(false);

  // C19 — تجربة واتساب: قراءة ✓✓ + يكتب الآن + خلفية الشات
  const [peerLastReadAt, setPeerLastReadAt] = useState<string | null>(null);
  const [peerTyping, setPeerTyping] = useState(false);
  const typingSentAtRef = useRef(0);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const [wallpaper, setWallpaper] = useState<string>("");
  const [wpOpen, setWpOpen] = useState(false);

  // C20 — رد + تفاعلات + قايمة ⋮ + بحث + مؤرشفة
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [reactPickerFor, setReactPickerFor] = useState<string | null>(null);
  const [convMenuOpen, setConvMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<{ id: string; conversation_id: string; conversation_title: string; sender_name: string; mine?: boolean; body: string; created_at: string }[]>([]);
  const [showArchived, setShowArchived] = useState(false);

  // C22 — منشن + جدولة + معرض ميديا + أعضاء + ترجمة + Push
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionsPicked, setMentionsPicked] = useState<Member[]>([]);
  const [schedOpen, setSchedOpen] = useState(false);
  const [schedAt, setSchedAt] = useState("");
  const [scheduledMsgs, setScheduledMsgs] = useState<ScheduledMsg[]>([]);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryItems, setGalleryItems] = useState<Msg[]>([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [membersList, setMembersList] = useState<(Member & { role: string })[]>([]);
  const [membersBusy, setMembersBusy] = useState(false);
  const [translations, setTranslations] = useState<Record<string, { text: string; loading: boolean }>>({});
  const [pushReady, setPushReady] = useState(false);

  // C23 — الحالات (ستوري واتساب) في المراسلة — على نظام حالات المجتمع
  type StoryItem = { id: string; media_url: string; media_type: string; caption: string | null; created_at: string };
  type StoryGroup = { user_id: string; display_name: string | null; handle?: string | null; avatar_url: string | null; stories: StoryItem[] };
  const [stories, setStories] = useState<{ mine: StoryGroup | null; others: StoryGroup[] }>({ mine: null, others: [] });
  const [storiesLoading, setStoriesLoading] = useState(false);
  const [storyViewer, setStoryViewer] = useState<null | { groups: StoryGroup[]; gi: number; si: number }>(null);
  const [storyUploadOpen, setStoryUploadOpen] = useState(false);
  const [storyUploading, setStoryUploading] = useState(false);
  const [storyCaption, setStoryCaption] = useState("");
  const [storyFile, setStoryFile] = useState<File | null>(null);

  const listRef = useRef<HTMLDivElement>(null);

  // ------------------------------------------------- وسائط + صوت + تعديل (C17)
  const [pendingMedia, setPendingMedia] = useState<PendingMedia | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  // ------------------------------------------------------------- تحميل
  const loadMe = useCallback(async () => {
    try {
      const { data } = await createClient().auth.getUser();
      setMe(data.user?.id ?? null);
    } catch { /* تجاهل */ }
  }, []);

  const loadConversations = useCallback(async () => {
    try {
      const res = await fetch("/api/conversations", { cache: "no-store" });
      const data = await res.json();
      if (data.success) setConversations(data.conversations ?? []);
    } catch { /* الشبكة — المرة الجاية */ }
    finally { setConvLoading(false); }
  }, []);

  const loadRequests = useCallback(async () => {
    setRequestsLoading(true);
    try {
      const res = await fetch("/api/messages/requests", { cache: "no-store" });
      const data = await res.json();
      if (data.success) setRequests(data.requests ?? []);
    } catch { /* تجاهل */ }
    finally { setRequestsLoading(false); }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loadMe is shared with profile-update flows; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void loadMe(); }, [loadMe]);

  // C19 — خلفية الشات الخاصة بيا (preset أو صورة)
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/community/profile");
        if (!res.ok) return;
        const data = await res.json();
        if (data.success && data.profile?.chat_wallpaper) setWallpaper(String(data.profile.chat_wallpaper));
      } catch { /* تجاهل */ }
    })();
  }, []);

  const saveWallpaper = async (value: string) => {
    const prev = wallpaper;
    setWallpaper(value);
    setWpOpen(false);
    try {
      await fetch("/api/community/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_wallpaper: value || null }),
      });
    } catch { setWallpaper(prev); }
  };

  // C22 — حالة إشعارات المتصفح (Push) عند الفتح
  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setPushReady(Notification.permission === "granted");
    }
  }, []);

  // C23 — تحميل أصحاب الجروب لإضافتهم (المالك/الأدمن)
  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [groupFriends, setGroupFriends] = useState<{ friend_id: string; display_name: string | null; avatar_url: string | null }[]>([]);
  const [groupFriendsLoading, setGroupFriendsLoading] = useState(false);
  const [addPicked, setAddPicked] = useState<Set<string>>(new Set());
  const [addingBusy, setAddingBusy] = useState(false);

  const loadGroupFriends = useCallback(async () => {
    setGroupFriendsLoading(true);
    try {
      const res = await fetch("/api/community/friends");
      const data = await res.json();
      setGroupFriends(data.success ? (data.friends ?? []) : []);
    } catch { setGroupFriends([]); }
    finally { setGroupFriendsLoading(false); }
  }, []);

  const addMembersToGroup = async () => {
    if (!selectedConv || addPicked.size === 0) return;
    setAddingBusy(true);
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_ids: [...addPicked] }),
      });
      const data = await res.json();
      if (data.success) {
        setAddPicked(new Set());
        setAddMembersOpen(false);
        void openMembers();
        void loadConversations();
        setError(`تمت إضافة ${data.added ?? 0} عضو للجروب ✅`);
      } else {
        setError(data.error || "تعذّر الإضافة.");
      }
    } catch { setError("مشكلة شبكة."); }
    finally { setAddingBusy(false); }
  };

  // C23 — تحميل الحالات (ستوري) — نفس نظام حالات المجتمع (تنتهي بعد 24 ساعة)
  const loadStories = useCallback(async () => {
    setStoriesLoading(true);
    try {
      const res = await fetch("/api/community/stories", { cache: "no-store" });
      const data = await res.json();
      if (data.success) setStories({ mine: data.mine ?? null, others: data.others ?? [] });
    } catch { /* تجاهل */ }
    finally { setStoriesLoading(false); }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch lifecycle
  useEffect(() => { void loadStories(); }, [loadStories]);

  // C23 — نشر حالة جديدة (صورة/فيديو + كابشن)
  const publishStory = async () => {
    if (!storyFile) { setError("اختار صورة أو فيديو للحالة."); return; }
    setStoryUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", storyFile);
      const upRes = await fetch("/api/community/upload", { method: "POST", body: fd });
      const upData = await upRes.json();
      if (!upData.success) { setError(upData.error || "تعذّر رفع الحالة."); return; }
      const res = await fetch("/api/community/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ media_url: upData.url, media_type: "image", caption: storyCaption.trim() || null }),
      });
      const data = await res.json();
      if (!data.success) { setError(data.error || "تعذّر نشر الحالة."); return; }
      setStoryUploadOpen(false);
      setStoryFile(null);
      setStoryCaption("");
      void loadStories();
      setError(null);
    } catch { setError("مشكلة شبكة أثناء نشر الحالة."); }
    finally { setStoryUploading(false); }
  };

  // C22 — تفعيل Web Push: إشعارات الرسايل توصل حتى لو التاب مقفول
  const enablePush = async () => {
    try {
      if (!("Notification" in window) || !("serviceWorker" in navigator)) {
        setError("المتصفح بتاعك مش بيدعم الإشعارات.");
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setError("مسموحتش بالإشعارات — اسمح ليها من إعدادات المتصفح.");
        return;
      }
      // سجّل الـ SW لو لسه — `serviceWorker.ready` بيفضل معلق للأبد لو مفيش تسجيل
      await navigator.serviceWorker.register("/sw.js").catch(() => null);
      const reg = await navigator.serviceWorker.ready;
      const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
      if (!key) { setError("الإشعارات مش متاحة حاليًا."); return; }

      // اشتراك موجود من قبل؟ نستخدمه بدل ما نعمل جديد (وتفادي InvalidStateError)
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(key) as BufferSource,
        });
      }

      // حفظ الاشتراك — مع محاولة تانية لو السيرفر زعلان مؤقتًا (503/502)
      let saved = false;
      let lastError: string | null = null;
      for (let attempt = 0; attempt < 2 && !saved; attempt++) {
        try {
          const res = await fetch("/api/push/subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ subscription: sub.toJSON() }),
          });
          if (res.ok) { saved = true; break; }
          lastError = `السيرفر رد بكود ${res.status}`;
        } catch (e) {
          lastError = e instanceof Error ? e.message : "مشكلة شبكة";
        }
        if (attempt === 0) await new Promise((r) => setTimeout(r, 1500));
      }
      if (saved) {
        setPushReady(true);
        setError("✅ إشعارات الرسايل اتفتحت — هتوصلك حتى لو التاب مقفول.");
      } else {
        setError(`تعذّر حفظ الاشتراك — ${lastError ?? "حاول تاني"}. لو تكررت جرّب حدّث الصفحة.`);
      }
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      if (name === "InvalidStateError") {
        setError("الاشتراك موجود بالفعل — جرّب حدّث الصفحة واضغط تاني.");
      } else {
        setError("تعذّر تفعيل الإشعارات — جرّب حدّث الصفحة وجرّب تاني.");
      }
    }
  };

  // C21 — فتح المحادثة مباشرة من إشعار رسالة (/?conv=ID أو /inbox?conv=ID)
  useEffect(() => {
    const conv = new URLSearchParams(window.location.search).get("conv");
    if (conv && UUID_RE.test(conv)) {
      void openConversation(conv);
      // تنظيف الرابط من غير reload
      window.history.replaceState(null, "", "/inbox");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- shared loaders (also called after send/read actions); setState is part of the async fetch lifecycle, not render sync
    void loadConversations();
    void loadRequests();
  }, [loadConversations, loadRequests]);

  // روابط قديمة بتوصل بـ ?category=support (ردود الدعم و/support) — نفتح تاب الدعم مباشرة،
  // ولو فيه ?ticket=<id> بنفتح التذكرة نفسها (Deep-link من الإشعارات).
  const [supportTicketId, setSupportTicketId] = useState<string | null>(null);
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing tab from URL ?category (external system) on mount; render-phase read would break SSR hydration
    if (sp.get("category") === "support") setTab("support");
    const ticket = sp.get("ticket");
    if (ticket) { setSupportTicketId(ticket); setTab("support"); }
  }, []);

  // تحديث دوري: المحادثات كل 10 ثواني، الرسايل المفتوحة كل 5
  useEffect(() => {
    const t = setInterval(() => { void loadConversations(); }, 10_000);
    return () => clearInterval(t);
  }, [loadConversations]);

  // اللايف شات — استقبال الرسايل لحظيًا عبر Realtime (مع البولينج كشبكة أمان)
  useEffect(() => {
    if (!selectedConv) return;
    const sb = createClient();
    const ch = sb
      .channel(`messaging:${selectedConv}`, { config: { broadcast: { self: false } } })
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${selectedConv}` },
        (payload: { new: Msg }) => {
          const row = payload.new;
          if (!row?.id) return;
          setMessages((prev) => (prev.some((m) => m.id === row.id) ? prev : [...prev, row]));
          void loadConversations();
          requestAnimationFrame(() => {
            listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
          });
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${selectedConv}` },
        (payload: { new: Msg }) => {
          const row = payload.new;
          if (!row?.id) return;
          // C22 — الرسائل المجدولة بتوصل كـUPDATE (scheduled_at → NULL) لما وقتها يجه:
          // لو مش موجودة في القايمة بنضيفها، ولو رسالة مجدولة بتاعتي بنشيلها من الشيبس
          setMessages((prev) => {
            const i = prev.findIndex((m) => m.id === row.id);
            if (i >= 0) return prev.map((m) => (m.id === row.id ? { ...m, ...row } : m));
            if (row.is_deleted || row.scheduled_at) return prev;
            return [...prev, row];
          });
          setScheduledMsgs((prev) => prev.filter((s) => s.id !== row.id));
          void loadConversations();
        }
      )
      // C19 — مؤشر «يكتب الآن…» عبر broadcast (مؤقت، من غير داتابيز)
      .on("broadcast", { event: "typing" }, (msg: { payload?: { uid?: string } }) => {
        if (msg.payload?.uid && msg.payload.uid !== me) {
          setPeerTyping(true);
          setTimeout(() => setPeerTyping(false), 3000);
        }
      })
      .subscribe();
    channelRef.current = ch;
    return () => {
      channelRef.current = null;
      void sb.removeChannel(ch);
      setPeerTyping(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedConv]);

  // ------------------------------------------------------------- المحادثة
  const openConversation = useCallback(async (convId: string, silent = false) => {
    if (!silent) {
      setSelectedConv(convId);
      setMsgLoading(true);
      setMessages([]);
      // C22 — تصفير حالات المحادثة القديمة
      setGalleryOpen(false);
      setGalleryItems([]);
      setMentionOpen(false);
      setMentionsPicked([]);
      setSchedOpen(false);
      setSchedAt("");
      setTranslations({});
      setMembersOpen(false);
    }
    try {
      const res = await fetch(`/api/conversations/${convId}`, { cache: "no-store" });
      const data = await res.json();
      if (data.success) {
        setMessages(data.messages ?? []);
        // آخر قراءة الطرف التاني — لعلامات ✓✓ (C19)
        setPeerLastReadAt(data.peer_last_read_at ?? null);
        // C20 — البادج في الهيدر يتحدث فورًا
        window.dispatchEvent(new Event("magicly:messages-read"));
        // C22 — رسايلي المجدولة + تصفير حالات الرسالة
        setScheduledMsgs([]);
        try {
          const sRes = await fetch(`/api/conversations/${convId}/scheduled`, { cache: "no-store" });
          const sData = await sRes.json();
          if (sData.success) setScheduledMsgs(sData.scheduled ?? []);
        } catch { /* تجاهل */ }
      }
      else if (!silent) setError(data.error || "تعذّر فتح المحادثة.");
    } catch { if (!silent) setError("مشكلة شبكة."); }
    finally { setMsgLoading(false); }
  }, []);

  // تحديث الرسايل المفتوحة دوريًا كل 5 ثواني
  useEffect(() => {
    if (!selectedConv) return;
    const t = setInterval(() => { void openConversation(selectedConv, true); }, 5_000);
    return () => clearInterval(t);
  }, [selectedConv]);

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitMessage();
  };

  // C22 — الإرسال الفعلي (فوري أو مجدول)
  const submitMessage = async (scheduleIso?: string) => {
    if (!selectedConv || sending) return;
    const body = draft.trim();
    // رسالة وسائط من غير نص ولا مرفق = مفيش حاجة تتبعت
    if (!body && !pendingMedia) return;
    setSending(true);
    try {
      const base: Record<string, unknown> = { reply_to_id: replyTo?.id };
      if (pendingMedia) {
        base.body = body || " ";
        base.message_type = pendingMedia.kind;
        base.media_url = pendingMedia.url;
      } else {
        base.body = body;
      }
      // C22 — منشن أعضاء الجروب
      if (selectedConvMeta?.is_group && mentionsPicked.length > 0) {
        base.mentions = mentionsPicked.map((mm) => mm.user_id);
      }
      if (scheduleIso) base.schedule_at = scheduleIso;
      const res = await fetch(`/api/conversations/${selectedConv}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(base),
      });
      const data = await res.json();
      if (data.success) {
        setDraft("");
        setPendingMedia(null);
        setReplyTo(null);
        setMentionsPicked([]);
        setSchedOpen(false);
        setSchedAt("");
        if (data.scheduled && data.message?.scheduled_at) {
          // رسالة مجدولة — تظهر كشيب فوق حقل الكتابة لحد ما تتبعت
          setScheduledMsgs((prev) => [...prev, {
            id: data.message.id,
            body: data.message.body ?? "",
            message_type: data.message.message_type ?? null,
            media_url: data.message.media_url ?? null,
            scheduled_at: data.message.scheduled_at,
          } as ScheduledMsg]);
        } else {
          await openConversation(selectedConv, true);
        }
        void loadConversations();
        requestAnimationFrame(() => {
          listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
        });
      } else {
        setError(data.error || "الرسالة مااتبعتش.");
      }
    } catch {
      setError("مشكلة شبكة — الرسالة مااتبعتش.");
    } finally {
      setSending(false);
    }
  };

  // C22 — إلغاء رسالة مجدولة
  const cancelScheduled = async (messageId: string) => {
    if (!selectedConv) return;
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/scheduled`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: messageId }),
      });
      const data = await res.json();
      if (data.success) setScheduledMsgs((prev) => prev.filter((s) => s.id !== messageId));
      else setError(data.error || "تعذّر الإلغاء.");
    } catch { setError("مشكلة شبكة."); }
  };

  // C22 — الترجمة الفورية لرسالة
  const translateMessage = async (m: Msg) => {
    if (!selectedConv) return;
    setTranslations((prev) => ({ ...prev, [m.id]: { text: "", loading: true } }));
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: m.id }),
      });
      const data = await res.json();
      if (data.success) {
        setTranslations((prev) => ({ ...prev, [m.id]: { text: data.translated, loading: false } }));
      } else {
        setTranslations((prev) => ({ ...prev, [m.id]: { text: data.error || "فشلت الترجمة.", loading: false } }));
      }
    } catch {
      setTranslations((prev) => ({ ...prev, [m.id]: { text: "مشكلة شبكة.", loading: false } }));
    }
  };

  // C22 — معرض ميديا المحادثة
  const openGallery = async () => {
    if (!selectedConv) return;
    setGalleryOpen((v) => !v);
    setSearchOpen(false);
    if (galleryOpen) return;
    setGalleryLoading(true);
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/media`, { cache: "no-store" });
      const data = await res.json();
      setGalleryItems(data.success ? (data.media ?? []) : []);
    } catch { setGalleryItems([]); }
    finally { setGalleryLoading(false); }
  };

  // C22 — لوحة أعضاء الجروب وأدوارهم
  const openMembers = async () => {
    if (!selectedConv) return;
    setConvMenuOpen(false);
    setMembersOpen(true);
    setMembersBusy(true);
    setAddMembersOpen(false);
    setAddPicked(new Set());
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/members`, { cache: "no-store" });
      const data = await res.json();
      setMembersList(data.success ? (data.members ?? []) : []);
      if (data.my_role === "owner" || data.my_role === "admin") void loadGroupFriends();
    } catch { setMembersList([]); }
    finally { setMembersBusy(false); }
  };

  const changeMemberRole = async (userId: string, role: "admin" | "member") => {
    if (!selectedConv) return;
    setMembersBusy(true);
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/members`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, role }),
      });
      const data = await res.json();
      if (data.success) {
        setMembersList((prev) => prev.map((mm) => (mm.user_id === userId ? { ...mm, role } : mm)));
        void loadConversations();
      } else setError(data.error || "تعذّر تحديث الدور.");
    } catch { setError("مشكلة شبكة."); }
    finally { setMembersBusy(false); }
  };

  const removeMember = async (userId: string) => {
    if (!selectedConv) return;
    setMembersBusy(true);
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/members`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId }),
      });
      const data = await res.json();
      if (data.success) {
        setMembersList((prev) => prev.filter((mm) => mm.user_id !== userId));
        if (data.left) { setMembersOpen(false); setSelectedConv(null); }
        void loadConversations();
      } else setError(data.error || "تعذّر إزالة العضو.");
    } catch { setError("مشكلة شبكة."); }
    finally { setMembersBusy(false); }
  };

  // ------------------------------------------------- رفع وسائط (C17)
  const uploadFile = async (file: File) => {
    if (uploadingMedia || recording) return;
    setUploadingMedia(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/conversations/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (data.success) {
        setPendingMedia({ url: data.url, kind: data.kind, type: data.type, name: file.name });
      } else {
        setError(data.error || "تعذّر رفع الملف.");
      }
    } catch {
      setError("مشكلة شبكة أثناء رفع الملف.");
    } finally {
      setUploadingMedia(false);
    }
  };

  // ------------------------------------------------- تسجيل صوتي (C17)
  const startRecording = async () => {
    if (recording || sending) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: "audio/webm" });
      chunksRef.current = [];
      mr.ondataavailable = (ev) => { if (ev.data.size > 0) chunksRef.current.push(ev.data); };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        if (blob.size > 0) await uploadFile(new File([blob], `voice-${Date.now()}.webm`, { type: "audio/webm" }));
      };
      mr.start();
      recorderRef.current = mr;
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch {
      setError("مسموحش بالمايك — اسمح للموقع بالوصول للميكروفون.");
    }
  };

  const stopRecording = (send: boolean) => {
    const mr = recorderRef.current;
    if (!mr || mr.state === "inactive") return;
    if (!send) mr.onstop = null; // إلغاء — من غير رفع
    mr.stop();
    recorderRef.current = null;
    setRecording(false);
    if (recordTimerRef.current) { clearInterval(recordTimerRef.current); recordTimerRef.current = null; }
    setRecordSeconds(0);
  };

  // ------------------------------------------------- تعديل/حذف رسالة (C17)
  const startEdit = (m: Msg) => { setEditingId(m.id); setEditDraft(m.body); };
  const saveEdit = async () => {
    if (!editingId || !selectedConv) return;
    const body = editDraft.trim();
    if (!body) return;
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/messages/${editingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      const data = await res.json();
      if (data.success) {
        const updated = data.message as Msg;
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)));
        setEditingId(null);
        setEditDraft("");
      } else {
        setError(data.error || "تعذّر التعديل.");
      }
    } catch { setError("مشكلة شبكة."); }
  };

  const deleteMessage = async (messageId: string) => {
    if (!selectedConv) return;
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/messages/${messageId}`, { method: "DELETE" });
      const data = await res.json();
      if (data.success) {
        setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, is_deleted: true, body: "", media_url: null } : m)));
        void loadConversations();
      } else {
        setError(data.error || "تعذّر الحذف.");
      }
    } catch { setError("مشكلة شبكة."); }
  };

  // إلغاء طلب مراسلة بعتّه (C17)
  const cancelRequest = async (req: MsgRequest) => {
    try {
      const res = await fetch(`/api/messages/requests/${req.id}/cancel`, { method: "POST" });
      const data = await res.json();
      if (data.success) {
        setRequests((prev) => prev.filter((r) => r.id !== req.id));
      } else {
        setError(data.error || "تعذّر إلغاء الطلب.");
      }
    } catch { setError("مشكلة شبكة."); }
  };

  // ------------------------------------------------------------- بحث المستخدمين
  const runSearch = useCallback(async (q: string) => {
    const query = q.trim();
    if (query.length < 2) { setResults([]); return; }
    setSearchLoading(true);
    try {
      if (MAG_RE.test(query)) {
        // كود MAG — بحث مباشر
        const res = await fetch(`/api/users/mag-lookup?mag_id=${encodeURIComponent(query)}`);
        const data = await res.json();
        setResults(
          data.success && data.user
            ? [{ profile_id: data.user.profile_id, display_name: data.user.display_name, handle: data.user.handle ?? null, avatar_url: data.user.avatar_url ?? null, university: data.user.university ?? null }]
            : [],
        );
      } else {
        // اسم أو @handle — البحث العام بيفهم الاتنين (C11)
        const res = await fetch(`/api/users/search?query=${encodeURIComponent(query.replace(/^@/, ""))}`);
        const data = await res.json();
        setResults(data.success ? (data.profiles ?? []) : []);
      }
    } catch {
      setResults([]);
    } finally {
      setSearchLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => { void runSearch(searchInput); }, 300);
    return () => clearTimeout(t);
  }, [searchInput, runSearch]);

  const sendRequest = async (target: SearchResult) => {
    setRequestNote(null);
    try {
      const res = await fetch("/api/messages/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receiver_profile_id: target.profile_id, note: "" }),
      });
      const data = await res.json();
      if (!data.success) {
        setRequestNote({ state: "error", text: data.error || "تعذّر إرسال الطلب." });
        return;
      }
      const status = data.request?.status as string | undefined;
      if (status === "conversation" && data.request?.conversation_id) {
        // أصدقاء → المحادثة اتفتحت فورًا
        setNewConvOpen(false);
        setSearchInput("");
        setResults([]);
        void loadConversations();
        void openConversation(data.request.conversation_id);
        return;
      }
      if (status === "incoming_pending") {
        setRequestNote({ state: "incoming", text: "ده هو اللي بعتلك طلب مراسلة — قبله من تاب «طلبات المراسلة» وهتتنفتح المحادثة." });
        void loadRequests();
        return;
      }
      setRequestNote({ state: "sent", text: `اتبعت طلب مراسلة لـ ${target.display_name ?? "الطالب"} — هيوصلله إشعار، ولما يقبل هتلاقي المحادثة هنا.` });
      setSearchInput("");
      setResults([]);
    } catch {
      setRequestNote({ state: "error", text: "مشكلة شبكة — حاول تاني." });
    }
  };

  // ------------------------------------------------------------- الجروبات (C18)
  // C20 — بوابة: إنشاء الجروب محتاج موافقة المشرفين
  const [groupGate, setGroupGate] = useState<null | { requestStatus: string | null }>(null);

  const sendGroupRequest = async () => {
    try {
      const res = await fetch("/api/community/group-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: "" }),
      });
      const data = await res.json();
      if (data.success) {
        setGroupGate({ requestStatus: "pending" });
      } else {
        setError(data.error || "تعذّر إرسال الطلب.");
        setGroupGate(null);
      }
    } catch { setError("مشكلة شبكة."); }
  };

  const openGroupModal = async () => {
    // فحص البوابة الأول
    try {
      const gRes = await fetch("/api/community/group-requests");
      const gData = await gRes.json();
      if (gData.success && !gData.can_create_groups) {
        setGroupGate({ requestStatus: gData.request?.status ?? null });
        return;
      }
    } catch { /* لو فشل الفحص نكمل عادي */ }
    setGroupGate(null);
    setGroupOpen(true);
    setGroupName("");
    setGroupPicked(new Set());
    setFriendsLoading(true);
    try {
      const res = await fetch("/api/community/friends");
      const data = await res.json();
      setFriends(data.success ? (data.friends ?? []) : []);
    } catch { setFriends([]); }
    finally { setFriendsLoading(false); }
  };

  const toggleGroupPick = (id: string) => {
    setGroupPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const createGroup = async () => {
    if (!groupName.trim() || groupPicked.size === 0) return;
    setGroupCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/conversations/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: groupName.trim(), participant_ids: [...groupPicked] }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || "تعذّر إنشاء الجروب.");
        return;
      }
      setGroupOpen(false);
      setTab("chats");
      void loadConversations();
      if (data.conversation?.id) void openConversation(data.conversation.id);
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setGroupCreating(false);
    }
  };

  // ------------------------------------------------------------- أفعال C20
  const REACTION_EMOJIS = ["❤️", "👍", "😂", "🔥", "🎉"];

  const toggleReaction = async (m: Msg, emoji: string) => {
    setReactPickerFor(null);
    if (!selectedConv) return;
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/messages/${m.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emoji }),
      });
      const data = await res.json();
      if (data.success && data.reactions) {
        // التحديث اللحظي هيوصل من Realtime — ده fallback فوري
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, reactions: data.reactions } : x)));
      }
    } catch { /* تجاهل */ }
  };

  const convState = async (action: "mute" | "unmute" | "archive" | "unarchive") => {
    if (!selectedConv) return;
    setConvMenuOpen(false);
    try {
      await fetch(`/api/conversations/${selectedConv}/state?action=${action}`, { method: "POST" });
      void loadConversations();
    } catch { /* تجاهل */ }
  };

  const convBlock = async () => {
    if (!selectedConv) return;
    setConvMenuOpen(false);
    const other = selectedConvMeta?.members?.find((mm) => mm.user_id !== me);
    if (!other) return;
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/block`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blocked_id: other.user_id }),
      });
      const data = await res.json();
      setError(data.success ? "تم الحظر — التواصل متوقف في المحادثة دي." : (data.error || "تعذّر الحظر."));
    } catch { setError("مشكلة شبكة."); }
  };

  const reportMessage = async (m: Msg) => {
    if (!selectedConv) return;
    setReactPickerFor(null);
    try {
      const res = await fetch(`/api/conversations/${selectedConv}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: `بلاغ عن رسالة: ${(m.body || "").slice(0, 120)}`, message_id: m.id }),
      });
      const data = await res.json();
      setError(data.success ? "اتبعت البلاغ للمشرفين ✅" : (data.error || "تعذّر إرسال البلاغ."));
    } catch { setError("مشكلة شبكة."); }
  };

  // البحث في الرسايل (debounced)
  useEffect(() => {
    if (!searchOpen) return;
    const q = searchQuery.trim();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- debounced search: clearing results below the minimum query length is an intentional UI reset tied to the input
    if (q.length < 2) { setSearchResults([]); return; }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/messages/search?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        setSearchResults(data.success ? (data.results ?? []) : []);
      } catch { setSearchResults([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [searchQuery, searchOpen]);

  // C21 — توقيت ذكي للقايمة: اليوم → الساعة، أمس → «أمس»، أقدم → تاريخ
  const listTime = (ts: string | null | undefined): string => {
    if (!ts) return "";
    const t = new Date(ts);
    const now = new Date();
    if (t.toDateString() === now.toDateString()) {
      return t.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
    }
    if (new Date(now.getTime() - 86_400_000).toDateString() === t.toDateString()) return "أمس";
    return t.toLocaleDateString("ar-EG", { day: "numeric", month: "short" });
  };

  // C21 — انضمام لجروب بكود دعوة
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);

  const joinGroup = async () => {
    if (!/^[A-Z0-9]{4,8}$/i.test(joinCode.trim())) { setError("اكتب كود صحيح (4–8 حروف/أرقام)."); return; }
    setJoinBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/conversations/group/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: joinCode.trim() }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || "تعذّر الانضمام.");
        return;
      }
      setJoinOpen(false);
      setJoinCode("");
      setTab("chats");
      void loadConversations();
      if (data.conversation_id) void openConversation(data.conversation_id);
    } catch { setError("مشكلة شبكة."); }
    finally { setJoinBusy(false); }
  };

  // حالة النشاط — ستايل واتساب: «متصل الآن» / «آخر ظهور اليوم الساعة…» / «أمس»
  const activityLabel = (lastActive: string | null | undefined): { text: string; online: boolean } | null => {
    if (!lastActive) return null;
    const t = new Date(lastActive);
    const diffMin = (renderNow.getTime() - t.getTime()) / 60_000;
    const time = t.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
    if (diffMin < 2) return { text: "متصل الآن", online: true };
    const d = renderNow;
    const isToday = t.toDateString() === d.toDateString();
    const isYesterday = new Date(d.getTime() - 86_400_000).toDateString() === t.toDateString();
    if (isToday) return { text: `آخر ظهور اليوم الساعة ${time}`, online: false };
    if (isYesterday) return { text: `آخر ظهور أمس الساعة ${time}`, online: false };
    return { text: `آخر ظهور ${t.toLocaleDateString("ar-EG", { day: "numeric", month: "long" })} الساعة ${time}`, online: false };
  };

  // C22 — اختيار عضو من قايمة المنشن: بيستبدل @الكلمة الجزئية باسمه كامل
  const pickMention = (mm: Member) => {
    const name = mm.display_name ?? "طالب";
    setDraft((d) => d.replace(/@([^\s@]*)$/, `@${name} `));
    setMentionsPicked((prev) => (prev.some((x) => x.user_id === mm.user_id) ? prev : [...prev, mm]));
    setMentionOpen(false);
    setMentionQuery("");
  };

  // C22 — عرض نص الرسالة مع تظليل المنشنات (@الاسم) في الجروبات
  const renderBody = (m: Msg): React.ReactNode => {
    const body = m.body ?? "";
    if (selectedConvMeta?.is_group && (m.mentions ?? []).length > 0 && body) {
      const names = (m.mentions ?? [])
        .map((uid) => selectedConvMeta?.members?.find((mm) => mm.user_id === uid)?.display_name ?? null)
        .filter((n): n is string => !!n && n.length > 0)
        .sort((a, b) => b.length - a.length);
      if (names.length > 0) {
        const esc = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        const re = new RegExp(`@?(?:${esc.join("|")})`, "g");
        const nodes: React.ReactNode[] = [];
        let last = 0;
        let match: RegExpExecArray | null;
        let k = 0;
        while ((match = re.exec(body)) !== null) {
          if (match.index > last) nodes.push(body.slice(last, match.index));
          nodes.push(
            <span key={`mn-${k++}`} className="rounded bg-sky-500/25 px-0.5 font-bold text-sky-700">
              {match[0]}
            </span>,
          );
          last = match.index + match[0].length;
        }
        if (last < body.length) nodes.push(body.slice(last));
        return nodes;
      }
    }
    return body;
  };

  // ------------------------------------------------------------- الطلبات
  const respondRequest = async (req: MsgRequest, accept: boolean) => {
    const url = `/api/messages/requests/${req.id}/${accept ? "accept" : "reject"}`;
    try {
      const res = await fetch(url, { method: "POST" });
      const data = await res.json();
      if (data.success) {
        setRequests((prev) => prev.filter((r) => r.id !== req.id));
        if (accept && data.conversation?.id) {
          setTab("chats");
          void loadConversations();
          void openConversation(data.conversation.id);
        }
      } else {
        setError(data.error || "تعذّر تنفيذ الإجراء.");
      }
    } catch {
      setError("مشكلة شبكة.");
    }
  };

  // ------------------------------------------------------------- UI
  const pendingRequests = requests.filter((r) => r.status === "pending" && r.direction === "incoming");
  const selectedConvMeta = conversations.find((c) => c.id === selectedConv) ?? null;

  // C22 — أعضاء مطابقين لكلمة المنشن الجزئية
  const mentionCandidates = (selectedConvMeta?.members ?? []).filter((mm) =>
    mm.user_id !== me && (mm.display_name ?? "طالب").toLowerCase().includes(mentionQuery.toLowerCase()),
  ).slice(0, 6);

  const avatar = (url: string | null, name: string | null, cls: string) =>
    url ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" className={`${cls} shrink-0 rounded-full object-cover`} />
    ) : (
      <div className={`${cls} flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-marker to-amber-600 font-bold text-[var(--on-accent)]`}>
        {(name ?? "؟").trim().charAt(0)}
      </div>
    );

  return (
    <div className="flex h-[calc(100vh-64px)] bg-paper" dir="rtl">
      {/* ------------------------------------------------------- الشريط الجانبي */}
      <aside className={`flex w-full flex-col border-l border-rule/40 md:w-96 lg:w-[420px] ${selectedConv ? "hidden md:flex" : "flex"}`}>
        <div className="space-y-3 border-b border-rule/40 p-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="flex items-center gap-2 text-lg font-extrabold text-ink">
              <Inbox className="h-5 w-5 text-marker" />
              الرسايل
            </h1>
            <div className="flex items-center gap-2">
              {!pushReady && (
                <button
                  onClick={() => void enablePush()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100"
                  title="إشعارات توصلك حتى لو التاب مقفول"
                >
                  <BellRing className="h-3.5 w-3.5" />
                  إشعارات
                </button>
              )}
              <button
                onClick={() => { setJoinOpen(true); setError(null); }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rule/60 bg-paper px-3 py-1.5 text-xs font-bold text-ink-soft transition hover:text-marker"
                title="انضم لجروب بكود الدعوة"
              >
                🔗 انضمام بکود
              </button>
              <button
                onClick={() => void openGroupModal()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-marker/50 bg-marker/5 px-3 py-1.5 text-xs font-bold text-marker transition hover:bg-marker/10"
              >
                <UserPlus className="h-3.5 w-3.5" />
                جروب
              </button>
              <button
                onClick={() => { setNewConvOpen(true); setRequestNote(null); setSearchInput(""); setResults([]); }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-marker px-3 py-1.5 text-xs font-bold text-[var(--on-accent)] transition hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" />
                محادثة جديدة
              </button>
            </div>
          </div>
          <div className="flex gap-1 rounded-xl border border-rule/40 bg-paper-2/60 p-1">
            {([
              { id: "chats" as Tab, label: "الدردشة", icon: MessageCircle, badge: 0 },
              { id: "requests" as Tab, label: "الطلبات", icon: UserPlus, badge: pendingRequests.length },
              { id: "support" as Tab, label: "الدعم", icon: LifeBuoy, badge: 0 },
            ]).map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium transition ${
                  tab === t.id ? "bg-paper text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                }`}
              >
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
                {t.badge > 0 && (
                  <span className="rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white">{t.badge}</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {tab === "chats" && (
            <div className="p-2">
              {/* C23 — شريط الحالات (ستايل واتساب) */}
              <div className="mb-1 flex items-center gap-3 overflow-x-auto px-1 py-2">
                <button
                  onClick={() => (stories.mine && stories.mine.stories.length > 0
                    ? setStoryViewer({ groups: [stories.mine, ...stories.others], gi: 0, si: 0 })
                    : setStoryUploadOpen(true))}
                  className="relative shrink-0"
                  title={stories.mine?.stories.length ? "شوف حالتك" : "ضيف حالة"}
                >
                  {avatar(stories.mine?.avatar_url ?? null, stories.mine?.display_name ?? "حالتي", "h-14 w-14 text-sm")}
                  <span className={`absolute bottom-0 left-0 flex h-5 w-5 items-center justify-center rounded-full border-2 border-paper text-[11px] font-bold leading-none ${stories.mine?.stories.length ? "bg-marker text-[var(--on-accent)]" : "bg-emerald-500 text-white"}`}>
                    {stories.mine?.stories.length ? "👁" : "+"}
                  </span>
                </button>
                {storiesLoading && <span className="shrink-0 text-[11px] text-slate-400">بتحمّل الحالات…</span>}
                {!storiesLoading && stories.others.length === 0 && (
                  <span className="shrink-0 text-[11px] text-slate-400">مفيش حالات — اضغط + وانشر صورتك 📸</span>
                )}
                {stories.others.map((g, gi) => (
                  <button
                    key={g.user_id}
                    onClick={() => setStoryViewer({ groups: [stories.mine, ...stories.others].filter((x): x is StoryGroup => !!x), gi: stories.mine ? gi + 1 : gi, si: 0 })}
                    className="shrink-0 rounded-full p-[2.5px] transition hover:scale-105"
                    style={{ backgroundImage: "linear-gradient(135deg,#f59e0b,#ec4899,#8b5cf6)" }}
                    title={`حالة ${g.display_name ?? "طالب"}`}
                  >
                    <span className="block rounded-full border-2 border-paper">
                      {avatar(g.avatar_url, g.display_name, "h-12 w-12 text-xs")}
                    </span>
                  </button>
                ))}
              </div>
              <div className="mb-2 flex items-center gap-2 px-1">
                <button
                  onClick={() => { setSearchOpen((v) => !v); setSearchQuery(""); setSearchResults([]); }}
                  className={`rounded-lg p-1.5 transition ${searchOpen ? "bg-marker/10 text-marker" : "text-ink-soft hover:bg-paper-3"}`}
                  aria-label="بحث في الرسايل" title="بحث في الرسايل"
                >
                  <Search className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setShowArchived((v) => !v)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    showArchived ? "bg-marker/10 text-marker" : "text-ink-soft hover:bg-paper-3"
                  }`}
                  title="المحادثات المؤرشفة"
                >
                  📦 المؤرشفة
                </button>
              </div>
              {searchOpen && (
                <div className="mb-2 px-1">
                  <input
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ابحث في كل رسايلك…"
                    className="w-full rounded-xl border border-rule/50 bg-paper-2/50 px-3 py-2 text-sm text-ink outline-none focus:border-marker"
                  />
                  {searchResults.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {searchResults.map((r) => (
                        <li key={r.id}>
                          <button
                            onClick={() => { setSearchOpen(false); void openConversation(r.conversation_id); }}
                            className="w-full rounded-xl border border-rule/40 p-2.5 text-right transition hover:border-marker/50"
                          >
                            <p className="text-[11px] font-bold text-marker">{r.conversation_title} · {r.mine ? "رسالتك" : r.sender_name}</p>
                            <p className="truncate text-xs text-ink-soft">{r.body}</p>
                            <p className="text-[10px] text-slate-400">{new Date(r.created_at).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {searchQuery.trim().length >= 2 && searchResults.length === 0 && (
                    <p className="mt-2 px-1 text-[11px] text-slate-400">مفيش نتائج.</p>
                  )}
                </div>
              )}
              {convLoading ? (
                <div className="space-y-2 p-2">{[1, 2, 3].map((i) => <ui.Skeleton key={i} className="h-16 w-full" />)}</div>
              ) : conversations.length === 0 ? (
                <div className="p-8 text-center text-slate-400">
                  <MessageCircle className="mx-auto mb-3 h-12 w-12 opacity-40" />
                  <p className="text-sm font-semibold text-ink">مفيش محادثات لسه</p>
                  <p className="mt-1 text-xs">اضغط «محادثة جديدة» وابحث بالاسم أو @المعرف أو كود MAG.</p>
                </div>
              ) : (
                conversations
                  .filter((c) => (showArchived ? c.is_archived : !c.is_archived))
                  .map((c) => {
                  const convOnline = !c.is_group && activityLabel(c.other_last_active_at)?.online;
                  const unread = c.unread_count ?? 0;
                  return (
                    <button
                      key={c.id}
                      onClick={() => void openConversation(c.id)}
                      className={`flex w-full items-center gap-3 rounded-xl p-3 text-right transition ${
                        selectedConv === c.id ? "bg-marker/10" : "hover:bg-paper-2/70"
                      }`}
                    >
                      <span className="relative shrink-0">
                        {avatar(c.other_avatar, c.title, "h-11 w-11 text-sm")}
                        {convOnline && (
                          <span className="absolute bottom-0 left-0 h-3 w-3 rounded-full border-2 border-paper bg-emerald-500" aria-label="متصل الآن" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-ink">
                            {c.is_group && <Users className="ml-1 inline h-3.5 w-3.5 text-marker" />}
                            {c.title}
                          </span>
                          {c.last_message_at && (
                            <span className="shrink-0 text-[10px] text-slate-400">{listTime(c.last_message_at)}</span>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-xs text-slate-400">
                            {c.last_message_type === "image" && !c.last_message_body?.trim() ? "📷 صورة"
                              : c.last_message_type === "audio" ? "🎤 رسالة صوتية"
                              : c.last_message_type === "file" ? "📎 مرفق"
                              : c.last_message_body || `${c.message_count} رسالة`}
                          </p>
                          <span className="flex shrink-0 items-center gap-1">
                            {c.is_muted && <span title="مكتومة">🔇</span>}
                            {unread > 0 && (
                              <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                {unread > 20 ? "20+" : unread}
                              </span>
                            )}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {tab === "requests" && (
            <div className="p-3">
              <h2 className="mb-3 text-sm font-bold text-ink">طلبات المراسلة</h2>
              <p className="mb-3 -mt-2 text-[11px] text-slate-400">الواصلة ليك تحت — واللي بعتّها تحتايهم بتقدر تلغيها.</p>
              {requestsLoading ? (
                <ui.Skeleton className="h-20 w-full" />
              ) : pendingRequests.length === 0 ? (
                <div className="p-6 text-center">
                  <UserPlus className="mx-auto mb-2 h-10 w-10 text-slate-300" />
                  <p className="text-sm text-ink-soft">مفيش طلبات مراسلة معلّقة.</p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {pendingRequests.map((r) => (
                    <li key={r.id} className="rounded-xl border border-rule/50 bg-paper-2/50 p-3">
                      <div className="flex items-center gap-3">
                        {avatar(r.sender_avatar, r.sender_name, "h-9 w-9 text-xs")}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-ink">{r.sender_name ?? "طالب"}</p>
                          {r.sender_handle && (
                            <p className="font-mono text-[10px] text-marker" dir="ltr">@{r.sender_handle}</p>
                          )}
                          {r.note ? <p className="mt-0.5 truncate text-xs text-ink-soft">«{r.note}»</p> : null}
                        </div>
                        <div className="flex shrink-0 gap-1.5">
                          <button
                            onClick={() => void respondRequest(r, true)}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                          >
                            قبول
                          </button>
                          <button
                            onClick={() => void respondRequest(r, false)}
                            className="rounded-lg bg-paper px-3 py-1.5 text-xs font-medium text-ink-soft hover:bg-paper-3"
                          >
                            رفض
                          </button>
                        </div>
                      </div>
                      <p className="mt-1.5 text-[10px] text-slate-400">{new Date(r.created_at).toLocaleString("ar-EG")}</p>
                    </li>
                  ))}
                </ul>
              )}
              {/* الطلبات اللي بعتها أنت — معلقة (تنلغي) وماليها رد (C17) */}
              {requests.some((r) => r.direction === "sent") && (
                <div className="mt-4">
                  <h3 className="mb-2 text-[11px] font-bold text-slate-400">الطلبات اللي بعتّها</h3>
                  <ul className="space-y-1.5">
                    {requests.filter((r) => r.direction === "sent").slice(0, 15).map((r) => (
                      <li key={r.id} className="flex items-center gap-2 rounded-lg bg-paper-2/40 px-3 py-2 text-xs">
                        {avatar(r.receiver_avatar ?? null, r.receiver_name ?? null, "h-7 w-7 text-[10px]")}
                        <span className="min-w-0 flex-1 truncate font-semibold text-ink">{r.receiver_name ?? "طالب"}</span>
                        {r.status === "pending" ? (
                          <>
                            <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">معلّق</span>
                            <button
                              onClick={() => void cancelRequest(r)}
                              className="shrink-0 rounded-md bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-600 hover:bg-rose-100"
                            >
                              إلغاء
                            </button>
                          </>
                        ) : (
                          <span className="shrink-0 text-[10px] text-slate-400">
                            {r.status === "accepted" ? "اتقبل ✓" : r.status === "rejected" ? "اترفض" : r.status === "canceled" ? "ألغيته" : "انتهى"}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {tab === "support" && (
            <div className="p-3">
              <SupportSection initialTicketId={supportTicketId} />
            </div>
          )}
        </div>
      </aside>

      {/* ----------------------------------------------------------- الشاشة */}
      <main className={`flex min-w-0 flex-1 flex-col ${selectedConv ? "flex" : "hidden md:flex"}`}>
        {!selectedConv ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <ui.Card className="w-full max-w-md p-8 text-center">
              <MessageCircle className="mx-auto mb-4 h-14 w-14 text-slate-300" />
              <h2 className="mb-2 text-xl font-extrabold text-ink">صندوق الرسايل</h2>
              <p className="mb-4 text-sm text-ink-soft">
                تواصل مع زمايلك، اقبل طلبات المراسلة، وكلمنا في الدعم — كله من هنا.
              </p>
              <button
                onClick={() => { setTab("chats"); setNewConvOpen(true); }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-marker px-4 py-2 text-sm font-bold text-[var(--on-accent)] hover:opacity-90"
              >
                <Plus className="h-4 w-4" /> ابدأ محادثة
              </button>
            </ui.Card>
          </div>
        ) : (
          <>
            <header className="flex items-center gap-3 border-b border-rule/40 bg-paper-2/40 px-4 py-3">
              <button onClick={() => setSelectedConv(null)} className="rounded-lg p-1 hover:bg-paper-3 md:hidden" aria-label="رجوع">
                <X className="h-5 w-5 text-ink-soft" />
              </button>
              {avatar(selectedConvMeta?.other_avatar ?? null, selectedConvMeta?.title ?? "محادثة", "h-9 w-9 text-xs")}
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-bold text-ink">{selectedConvMeta?.title ?? "محادثة"}</h2>
                {peerTyping ? (
                  <p className="animate-pulse text-[11px] font-semibold text-marker">يكتب الآن…</p>
                ) : selectedConvMeta?.is_group ? (
                  <p className="truncate text-[11px] text-slate-400">
                    {(selectedConvMeta.members ?? []).map((mm) => mm.display_name || "طالب").join("، ") || "جروب مذاكرة"}
                  </p>
                ) : (() => {
                  // C21 — تأكيد القراءة في الهيدر: آخر رسالة ليا اتقرت؟
                  const myLast = [...messages].reverse().find((x) => x.sender_id === me && !x.is_deleted);
                  if (peerLastReadAt && myLast && myLast.created_at <= peerLastReadAt) {
                    return (
                      <p className="flex items-center gap-1 text-[11px] font-semibold text-sky-600">
                        <CheckCheck className="h-3 w-3" /> شاف رسايلك
                      </p>
                    );
                  }
                  const act = activityLabel(selectedConvMeta?.other_last_active_at);
                  return act ? (
                    <p className={`flex items-center gap-1 text-[11px] ${act.online ? "text-emerald-600" : "text-slate-400"}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${act.online ? "animate-pulse bg-emerald-500" : "bg-slate-300"}`} />
                      {act.text}
                    </p>
                  ) : null;
                })()}
              </div>
              <button
                onClick={() => void openGallery()}
                className={`rounded-lg p-1.5 transition hover:bg-paper-3 hover:text-marker ${galleryOpen ? "bg-marker/10 text-marker" : "text-ink-soft"}`}
                aria-label="معرض الوسائط" title="معرض الوسائط"
              >
                <Images className="h-5 w-5" />
              </button>
              <button
                onClick={() => setWpOpen((v) => !v)}
                className="rounded-lg p-1.5 text-ink-soft transition hover:bg-paper-3 hover:text-marker"
                aria-label="تغيير خلفية الشات" title="خلفية الشات"
              >
                <Palette className="h-5 w-5" />
              </button>
              <div className="relative">
                <button
                  onClick={() => setConvMenuOpen((v) => !v)}
                  className="rounded-lg px-1.5 py-1.5 text-lg font-bold text-ink-soft transition hover:bg-paper-3 hover:text-ink"
                  aria-label="خيارات المحادثة" title="خيارات"
                >
                  ⋮
                </button>
                {convMenuOpen && (
                  <div className="absolute left-0 top-10 z-40 w-48 rounded-2xl border border-rule bg-paper p-1.5 shadow-xl">
                    <button onClick={() => void openMembers()} className="w-full rounded-xl px-3 py-2 text-right text-sm text-ink transition hover:bg-paper-2">
                      👥 الأعضاء والأدوار
                    </button>
                    <button onClick={() => { setConvMenuOpen(false); window.open(`/api/conversations/${selectedConv}/export`, "_blank"); }} className="w-full rounded-xl px-3 py-2 text-right text-sm text-ink transition hover:bg-paper-2">
                      📤 تصدير المحادثة
                    </button>
                    <button onClick={() => void convState(selectedConvMeta?.is_muted ? "unmute" : "mute")} className="w-full rounded-xl px-3 py-2 text-right text-sm text-ink transition hover:bg-paper-2">
                      {selectedConvMeta?.is_muted ? "🔔 إلغاء الكتم" : "🔇 كتم المحادثة"}
                    </button>
                    <button onClick={() => void convState(selectedConvMeta?.is_archived ? "unarchive" : "archive")} className="w-full rounded-xl px-3 py-2 text-right text-sm text-ink transition hover:bg-paper-2">
                      {selectedConvMeta?.is_archived ? "📥 إلغاء الأرشفة" : "📦 أرشفة"}
                    </button>
                    {!selectedConvMeta?.is_group && (
                      <button onClick={() => void convBlock()} className="w-full rounded-xl px-3 py-2 text-right text-sm text-rose-600 transition hover:bg-rose-50">
                        🚫 حظر الطرف التاني
                      </button>
                    )}
                    {selectedConvMeta?.is_group && selectedConvMeta.group_code && (
                      <button
                        onClick={() => {
                          void navigator.clipboard?.writeText(selectedConvMeta.group_code ?? "");
                          setConvMenuOpen(false);
                          setError(`كود الدعوة اتنسخ: ${selectedConvMeta.group_code} — ابعته لأصحابك يدخلوا به من «انضمام بکود».`);
                        }}
                        className="w-full rounded-xl px-3 py-2 text-right text-sm text-ink transition hover:bg-paper-2"
                      >
                        🔗 كود الدعوة: <b className="font-mono tracking-widest">{selectedConvMeta.group_code}</b> 📋
                      </button>
                    )}
                  </div>
                )}
              </div>
            </header>

            {/* لوحة الخلفية (C19) */}
            {wpOpen && (
              <div className="absolute left-4 top-14 z-40 w-64 rounded-2xl border border-rule bg-paper p-3 shadow-xl">
                <p className="mb-2 text-xs font-bold text-ink">خلفية الشات</p>
                <div className="grid grid-cols-4 gap-2">
                  <button
                    onClick={() => void saveWallpaper("")}
                    className={`h-10 rounded-lg border border-rule bg-paper-2 text-[10px] font-bold text-ink-soft ${!wallpaper ? "ring-2 ring-marker" : ""}`}
                    title="بدون خلفية"
                  >
                    بدون
                  </button>
                  {WALLPAPERS.map((w) => (
                    <button
                      key={w.key}
                      onClick={() => void saveWallpaper(w.key)}
                      style={{ backgroundImage: w.css }}
                      className={`h-10 rounded-lg transition hover:scale-105 ${wallpaper === w.key ? "ring-2 ring-marker" : ""}`}
                      title={w.label}
                    />
                  ))}
                </div>
                <button
                  onClick={() => document.getElementById("chat-wallpaper-input")?.click()}
                  className="mt-2 w-full rounded-lg border border-rule/50 py-1.5 text-xs font-semibold text-ink-soft transition hover:text-marker"
                >
                  صورة من جهازك…
                </button>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  id="chat-wallpaper-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    void (async () => {
                      try {
                        const fd = new FormData();
                        fd.append("file", f);
                        const res = await fetch("/api/conversations/upload", { method: "POST", body: fd });
                        const data = await res.json();
                        if (data.success) void saveWallpaper(data.url);
                      } catch { /* تجاهل */ }
                    })();
                  }}
                />
              </div>
            )}

            {/* C22 — معرض الوسائط */}
            {galleryOpen ? (
              <div className="flex-1 overflow-y-auto p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink"><Images className="h-4 w-4 text-marker" /> معرض الوسائط</h3>
                  <button onClick={() => setGalleryOpen(false)} className="rounded-lg p-1 hover:bg-paper-2" aria-label="إغلاق المعرض">
                    <X className="h-4 w-4 text-ink-soft" />
                  </button>
                </div>
                {galleryLoading ? (
                  <div className="grid grid-cols-3 gap-2">{[1, 2, 3, 4, 5, 6].map((i) => <ui.Skeleton key={i} className="h-24 w-full" />)}</div>
                ) : galleryItems.length === 0 ? (
                  <div className="pt-10 text-center text-sm text-slate-400">مفيش وسائط في المحادثة دي لسه.</div>
                ) : (
                  <div className="space-y-4">
                    {galleryItems.some((g) => g.message_type === "image") && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-bold text-slate-400">الصور</p>
                        <div className="grid grid-cols-3 gap-2">
                          {galleryItems.filter((g) => g.message_type === "image").map((g) => (
                            <a key={g.id} href={g.media_url ?? "#"} target="_blank" rel="noopener noreferrer" className="block aspect-square overflow-hidden rounded-xl border border-rule/40">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={g.media_url ?? ""} alt="صورة" className="h-full w-full object-cover transition hover:scale-105" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                    {galleryItems.some((g) => g.message_type === "audio") && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-bold text-slate-400">الرسايل الصوتية</p>
                        <div className="space-y-2">
                          {galleryItems.filter((g) => g.message_type === "audio").map((g) => (
                            <div key={g.id} className="rounded-xl border border-rule/40 bg-paper-2/60 p-2">
                              <VoicePlayer url={g.media_url ?? ""} mine={g.sender_id === me} seed={g.id} />
                              <p className="mt-1 text-[10px] text-slate-400">{new Date(g.created_at).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {galleryItems.some((g) => g.message_type === "file") && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-bold text-slate-400">الملفات</p>
                        <div className="space-y-1.5">
                          {galleryItems.filter((g) => g.message_type === "file").map((g) => (
                            <a key={g.id} href={g.media_url ?? "#"} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-xl border border-rule/40 p-2 text-xs font-semibold text-ink transition hover:border-marker/50">
                              <FileIcon className="h-4 w-4 text-marker" /> مرفق · {new Date(g.created_at).toLocaleDateString("ar-EG")}
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
            <div
              ref={listRef}
              className="relative flex-1 space-y-2.5 overflow-y-auto p-4"
              style={wallpaperStyle(wallpaper)}
            >
              {/* طبقة تبييض خفيفة فوق الخلفية عشان وضوح الرسايل */}
              {wallpaper && <div className="pointer-events-none absolute inset-0 bg-white/45" aria-hidden />}
              <div className="relative">
              {msgLoading ? (
                <div className="space-y-3">{[1, 2, 3].map((i) => <ui.Skeleton key={i} className="h-14 w-2/3" />)}</div>
              ) : messages.length === 0 ? (
                <div className="pt-12 text-center text-slate-400">
                  <p className="text-sm font-semibold">ابدأ المحادثة</p>
                  <p className="mt-1 text-xs">ابعت أول رسالة.</p>
                </div>
              ) : (
                messages.map((m, idx) => {
                  const mine = m.sender_id === me;
                  const deleted = m.is_deleted;
                  const isEditing = editingId === m.id;
                  // C20 — فاصل التاريخ بين الأيام
                  const showDate = idx === 0 || new Date(m.created_at).toDateString() !== new Date(messages[idx - 1].created_at).toDateString();
                  const dateLabel = new Date(m.created_at).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" });
                  const isToday = new Date(m.created_at).toDateString() === new Date().toDateString();
                  const replyTarget = m.reply_to_id ? messages.find((x) => x.id === m.reply_to_id) : null;
                  const reactions = (m.reactions ?? {}) as Record<string, string[]>;
                  return (
                    <div key={m.id}>
                      {showDate && (
                        <div className="my-3 flex justify-center">
                          <span className="rounded-full bg-black/10 px-3 py-1 text-[11px] font-bold text-white mix-blend-luminosity">
                            {idx === 0 || isToday ? (isToday ? "اليوم" : dateLabel) : dateLabel}
                          </span>
                        </div>
                      )}
                    <div className={`group flex items-end gap-1.5 ${mine ? "justify-start" : "justify-end"}`}>
                      {/* أدوات رسايلي: تعديل/حذف */}
                      {mine && !deleted && !isEditing ? (
                        <div className="flex shrink-0 gap-1 opacity-40 transition group-hover:opacity-100">
                          {m.message_type === "text" || !m.message_type ? (
                            <button
                              onClick={() => startEdit(m)}
                              className="rounded-md p-1 text-slate-400 hover:bg-paper-3 hover:text-ink"
                              aria-label="تعديل الرسالة" title="تعديل"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                          <button
                            onClick={() => void deleteMessage(m.id)}
                            className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            aria-label="حذف الرسالة" title="حذف"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : null}
                      {/* أدوات رسايل التانيين: تفاعل + رد + بلاغ */}
                      {!mine && !deleted && !isEditing ? (
                        <div className="flex shrink-0 gap-1 opacity-40 transition group-hover:opacity-100">
                          <button
                            onClick={() => setReactPickerFor(reactPickerFor === m.id ? null : m.id)}
                            className="rounded-md p-1 text-slate-400 hover:bg-paper-3 hover:text-marker"
                            aria-label="تفاعل" title="تفاعل"
                          >
                            😊
                          </button>
                          <button
                            onClick={() => setReplyTo(m)}
                            className="rounded-md p-1 text-slate-400 hover:bg-paper-3 hover:text-marker"
                            aria-label="رد" title="رد"
                          >
                            <CornerUpLeft className="h-3.5 w-3.5" />
                          </button>
                          {/* C22 — ترجمة الرسائل النصية */}
                          {(m.message_type === "text" || !m.message_type) && m.body && m.body !== " " ? (
                            <button
                              onClick={() => void translateMessage(m)}
                              className="rounded-md p-1 text-slate-400 hover:bg-paper-3 hover:text-marker"
                              aria-label="ترجمة" title="ترجمة الرسالة"
                            >
                              <Languages className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                          <button
                            onClick={() => void reportMessage(m)}
                            className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            aria-label="بلاغ" title="إبلاغ للمشرفين"
                          >
                            <Flag className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : null}
                      {/* زر رد على رسايلي كمان */}
                      {mine && !deleted && !isEditing ? (
                        <div className="flex shrink-0 gap-1 opacity-40 transition group-hover:opacity-100">
                          <button
                            onClick={() => setReplyTo(m)}
                            className="rounded-md p-1 text-slate-400 hover:bg-paper-3 hover:text-marker"
                            aria-label="رد على رسالتك" title="رد"
                          >
                            <CornerUpLeft className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : null}
                      {/* C20 — منتقي التفاعلات */}
                      {reactPickerFor === m.id && (
                        <div className="mb-2 flex gap-1 rounded-full border border-rule bg-paper px-2.5 py-1 shadow-lg">
                          {REACTION_EMOJIS.map((e) => (
                            <button key={e} onClick={() => void toggleReaction(m, e)} className="text-lg transition hover:scale-125" aria-label={`تفاعل ${e}`}>
                              {e}
                            </button>
                          ))}
                        </div>
                      )}
                      <div
                        className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed shadow-md ${
                          deleted
                            ? "border border-dashed border-rule/60 bg-paper-2/50 italic text-slate-400"
                            : mine ? "bg-marker text-[var(--on-accent)] ring-1 ring-black/10" : "border border-rule/50 bg-paper-2 text-ink ring-1 ring-black/5"
                        }`}
                      >
                        {deleted ? (
                          <p>اتمسحت الرسالة 🗑️</p>
                        ) : isEditing ? (
                          <div className="w-64">
                            <textarea
                              autoFocus
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void saveEdit(); }
                                if (e.key === "Escape") { setEditingId(null); setEditDraft(""); }
                              }}
                              rows={2}
                              className="w-full resize-none rounded-lg border border-rule/50 bg-paper px-2 py-1.5 text-sm text-ink outline-none focus:border-marker"
                            />
                            <div className="mt-1.5 flex gap-1.5">
                              <button onClick={() => void saveEdit()} className="rounded-md bg-marker px-2.5 py-1 text-xs font-bold text-[var(--on-accent)]">حفظ</button>
                              <button onClick={() => { setEditingId(null); setEditDraft(""); }} className="rounded-md bg-paper-3 px-2.5 py-1 text-xs text-ink-soft">إلغاء</button>
                            </div>
                          </div>
                        ) : (
                          <>
                            {/* C20 — اقتباس الرسالة المُردّ عليها */}
                            {m.reply_to_id && (
                              <div className="mb-1.5 rounded-lg border-r-2 border-marker bg-[var(--panel-tint)] px-2 py-1">
                                <p className="text-[10px] font-bold text-marker">
                                  {replyTarget
                                    ? (replyTarget.sender_id === me ? "رسالتك" : (selectedConvMeta?.members?.find((mm) => mm.user_id === replyTarget.sender_id)?.display_name ?? "طالب"))
                                    : "رسالة"}
                                </p>
                                <p className="truncate text-[11px] text-ink-soft">{replyTarget?.body ?? "…"}</p>
                              </div>
                            )}
                            {/* اسم المرسل في الجروبات */}
                            {selectedConvMeta?.is_group && !mine && (
                              <p className="mb-0.5 text-[11px] font-bold text-marker">
                                {selectedConvMeta.members?.find((mm) => mm.user_id === m.sender_id)?.display_name ?? "طالب"}
                              </p>
                            )}
                            {/* الوسائط */}
                            {m.message_type === "image" && m.media_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={m.media_url} alt="مرفق" className="mb-1.5 max-h-64 rounded-xl border border-white/20 object-cover" />
                            ) : null}
                            {m.message_type === "audio" && m.media_url ? (
                              <VoicePlayer url={m.media_url} mine={mine} seed={m.id} />
                            ) : null}
                            {m.message_type === "file" && m.media_url ? (
                              <a href={m.media_url} target="_blank" rel="noopener noreferrer"
                                className="mb-1.5 flex items-center gap-1.5 rounded-lg bg-[var(--tag-bg)] px-2.5 py-1.5 text-xs font-semibold underline">
                                <FileIcon className="h-3.5 w-3.5" /> فتح المرفق
                              </a>
                            ) : null}
                            {m.body && m.body !== " " ? <p className="whitespace-pre-wrap break-words">{renderBody(m)}</p> : null}
                            {/* C22 — الترجمة الفورية */}
                            {translations[m.id] && (
                              translations[m.id].loading ? (
                                <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-400">
                                  <Loader2 className="h-3 w-3 animate-spin" /> بترجم…
                                </p>
                              ) : (
                                <div className="mt-1 rounded-lg border border-rule/40 bg-[var(--panel-tint)] px-2 py-1">
                                  <p className="flex items-center gap-1 text-[10px] font-bold text-marker"><Languages className="h-3 w-3" /> الترجمة</p>
                                  <p className="whitespace-pre-wrap break-words text-[12px] text-ink-soft">{translations[m.id].text}</p>
                                </div>
                              )
                            )}
                            <p
                              className={`mt-1 text-[10px] ${mine ? "text-[var(--on-accent)]/70" : "text-slate-400"}`}
                              title={new Date(m.created_at).toLocaleString("ar-EG", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                            >
                              {new Date(m.created_at).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}
                              {m.edited_at ? " · عدّلت" : ""}
                              {mine && (
                                peerLastReadAt && m.created_at <= peerLastReadAt ? (
                                  <CheckCheck className="mr-0.5 inline h-3 w-3 text-sky-300" aria-label="اتقرأت" />
                                ) : (
                                  <Check className="mr-0.5 inline h-3 w-3" aria-label="اتبعت" />
                                )
                              )}
                            </p>
                          </>
                        )}
                      </div>
                      {/* C20 — التفاعلات أسفل الفقاعة */}
                      {Object.keys(reactions).length > 0 && (
                        <div className={`mt-0.5 flex gap-1 ${mine ? "justify-start" : "justify-end"}`}>
                          {Object.entries(reactions).map(([emoji, uids]) => (
                            <button
                              key={emoji}
                              onClick={() => void toggleReaction(m, emoji)}
                              className={`flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[11px] transition ${
                                uids.includes(me ?? "") ? "border-marker bg-marker/10" : "border-rule/50 bg-paper-2/80"
                              }`}
                              title={uids.map((uid) => selectedConvMeta?.members?.find((mm) => mm.user_id === uid)?.display_name ?? "طالب").join("، ")}
                            >
                              <span>{emoji}</span>
                              <span className="font-bold text-ink-soft">{uids.length}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    </div>
                  );
                })
              )}
              </div>
            </div>
            )}

            {/* C20 — معاينة الرد قبل الإرسال */}
            {replyTo && !recording && (
              <div className="mx-4 mb-1 flex items-center gap-2 rounded-xl border-r-4 border-marker bg-paper-2/80 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold text-marker">
                    بترد على {replyTo.sender_id === me ? "رسالتك" : (selectedConvMeta?.members?.find((mm) => mm.user_id === replyTo.sender_id)?.display_name ?? "طالب")}
                  </p>
                  <p className="truncate text-xs text-ink-soft">{replyTo.body || "مرفق"}</p>
                </div>
                <button onClick={() => setReplyTo(null)} className="rounded p-1 text-slate-400 hover:text-rose-600" aria-label="إلغاء الرد">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {error && (
              <div className="mx-4 mb-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                <ShieldAlert className="ml-1 inline h-3.5 w-3.5" /> {error}
              </div>
            )}

            {/* معاينة المرفق قبل الإرسال (C17) */}
            {pendingMedia ? (
              <div className="mx-4 mb-2 flex items-center gap-2 rounded-xl border border-rule/50 bg-paper-2/70 p-2">
                {pendingMedia.kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={pendingMedia.url} alt="مرفق" className="h-12 w-12 rounded-lg object-cover" />
                ) : pendingMedia.kind === "audio" ? (
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-marker/10 text-marker"><Mic className="h-4 w-4" /></span>
                ) : (
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-marker/10 text-marker"><FileIcon className="h-4 w-4" /></span>
                )}
                <span className="min-w-0 flex-1 truncate text-xs text-ink-soft">
                  {pendingMedia.kind === "audio" ? "تسجيل صوتي جاهز" : pendingMedia.name || "مرفق جاهز"}
                </span>
                <button onClick={() => setPendingMedia(null)} className="rounded p-1 text-slate-400 hover:text-rose-600" aria-label="إزالة المرفق">
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : null}

            {/* C22 — رسايلي المجدولة (شيبس فوق حقل الكتابة) */}
            {scheduledMsgs.length > 0 && (
              <div className="mx-4 mb-1 space-y-1">
                {scheduledMsgs.map((s) => (
                  <div key={s.id} className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs">
                    <Clock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span className="min-w-0 flex-1 truncate text-amber-800">
                      مجدولة {new Date(s.scheduled_at).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} — {s.body || (s.message_type === "audio" ? "رسالة صوتية" : s.message_type === "image" ? "صورة" : "مرفق")}
                    </span>
                    <button onClick={() => void cancelScheduled(s.id)} className="shrink-0 rounded p-0.5 text-amber-700 hover:text-rose-600" aria-label="إلغاء الرسالة المجدولة" title="إلغاء">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* C22 — منتقي المنشن + موعّد الجدولة */}
            {(mentionOpen || schedOpen) && (
              <div className="relative mx-4 mb-1">
                {mentionOpen && mentionCandidates.length > 0 && (
                  <div className="absolute bottom-0 right-0 z-40 w-64 rounded-2xl border border-rule bg-paper p-1.5 shadow-xl">
                    <p className="px-2 pb-1 text-[10px] font-bold text-slate-400">منشن عضو:</p>
                    {mentionCandidates.map((mm) => (
                      <button key={mm.user_id} onClick={() => pickMention(mm)} className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-right transition hover:bg-paper-2">
                        {avatar(mm.avatar_url, mm.display_name, "h-7 w-7 text-[10px]")}
                        <span className="truncate text-xs font-bold text-ink">{mm.display_name ?? "طالب"}</span>
                        {mm.role && mm.role !== "member" && <span className="text-[10px] text-marker">{mm.role === "owner" ? "👑" : "🛡️"}</span>}
                      </button>
                    ))}
                  </div>
                )}
                {schedOpen && (
                  <div className="absolute bottom-0 right-0 z-40 w-72 rounded-2xl border border-rule bg-paper p-3 shadow-xl">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="flex items-center gap-1 text-xs font-bold text-ink"><Clock className="h-3.5 w-3.5 text-marker" /> جدولة الإرسال</p>
                      <button onClick={() => { setSchedOpen(false); setSchedAt(""); }} className="rounded p-0.5 hover:bg-paper-2" aria-label="إغلاق">
                        <X className="h-3.5 w-3.5 text-ink-soft" />
                      </button>
                    </div>
                    <input
                      type="datetime-local"
                      value={schedAt}
                      onChange={(e) => setSchedAt(e.target.value)}
                      className="mb-2 w-full rounded-xl border border-rule/50 bg-paper-2/50 px-3 py-2 text-sm text-ink outline-none focus:border-marker"
                    />
                    <button
                      onClick={() => {
                        if (!schedAt) { setError("اختار موعد الرسالة الأول."); return; }
                        const iso = new Date(schedAt).toISOString();
                        void submitMessage(iso);
                      }}
                      disabled={sending}
                      className="w-full rounded-xl bg-marker py-2 text-xs font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-40"
                    >
                      {sending ? <Loader2 className="ml-1 inline h-3.5 w-3.5 animate-spin" /> : null}
                      جدولة الرسالة ⏰
                    </button>
                  </div>
                )}
              </div>
            )}

            {recording ? (
              <div className="flex items-center gap-2 border-t border-rule/40 bg-paper-2/40 p-3">
                <span className="flex h-3 w-3 shrink-0 animate-pulse rounded-full bg-rose-600" aria-hidden="true" />
                <span className="flex-1 text-sm font-semibold text-ink">
                  بيسجل… <span className="ltr-num tnum">{recordSeconds}</span> ثانية
                </span>
                <button onClick={() => stopRecording(false)} className="rounded-lg bg-paper px-3 py-2 text-xs font-medium text-ink-soft hover:bg-paper-3">إلغاء</button>
                <button onClick={() => stopRecording(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-marker px-3.5 py-2 text-xs font-bold text-[var(--on-accent)] hover:opacity-90">
                  <Square className="h-3.5 w-3.5" /> إرسال التسجيل
                </button>
              </div>
            ) : (
              <form onSubmit={sendMessage} className="flex items-end gap-2 border-t border-rule/40 bg-paper-2/40 p-3">
                <input
                  type="file"
                  accept="image/*,application/pdf,text/plain,.doc,.docx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadFile(f);
                    e.target.value = "";
                  }}
                  id="chat-media-input"
                />
                <button
                  type="button"
                  onClick={() => document.getElementById("chat-media-input")?.click()}
                  disabled={uploadingMedia || sending}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-rule/50 bg-paper text-ink-soft transition hover:text-marker disabled:opacity-40"
                  aria-label="إرفاق صورة أو ملف" title="إرفاق"
                >
                  {uploadingMedia ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => void startRecording()}
                  disabled={uploadingMedia || sending}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-rule/50 bg-paper text-ink-soft transition hover:text-marker disabled:opacity-40"
                  aria-label="تسجيل صوتي" title="رسالة صوتية"
                >
                  <Mic className="h-4 w-4" />
                </button>
                {/* C22 — جدولة الإرسال */}
                <button
                  type="button"
                  onClick={() => { setSchedOpen((v) => !v); setMentionOpen(false); }}
                  disabled={uploadingMedia || sending}
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-rule/50 transition disabled:opacity-40 ${schedOpen ? "bg-marker/10 text-marker" : "bg-paper text-ink-soft hover:text-marker"}`}
                  aria-label="جدولة الإرسال" title="جدولة الرسالة"
                >
                  <Clock className="h-4 w-4" />
                </button>
                <textarea
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    // C19 — إشارة الكتابة (كل ثانيتين بحد أقصى)
                    const now = Date.now();
                    if (channelRef.current && me && now - typingSentAtRef.current > 2000) {
                      typingSentAtRef.current = now;
                      void channelRef.current.send({ type: "broadcast", event: "typing", payload: { uid: me } });
                    }
                    // C22 — منشن: @ في الجروبات بتفتح قايمة الأعضاء
                    if (selectedConvMeta?.is_group) {
                      const caret = e.target.selectionStart ?? e.target.value.length;
                      const mm = e.target.value.slice(0, caret).match(/@([^\s@]*)$/);
                      if (mm) { setMentionQuery(mm[1]); setMentionOpen(true); }
                      else setMentionOpen(false);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void sendMessage(e); }
                  }}
                  rows={1}
                  placeholder={pendingMedia ? "اكتب تعليق على المرفق (اختياري)…" : "اكتب رسالتك… (Enter للإرسال)"}
                  className="max-h-32 min-h-12 w-full flex-1 resize-none rounded-xl border border-rule/50 bg-paper px-3 py-2.5 text-[15px] text-ink outline-none placeholder:text-slate-400 focus:border-marker"
                />
                <button
                  type="submit"
                  disabled={(!draft.trim() && !pendingMedia) || sending || uploadingMedia}
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-marker text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-40"
                  aria-label="إرسال"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </form>
            )}
          </>
        )}
      </main>

      {/* ------------------------------------------------ أعضاء الجروب والأدوار (C22) */}
      {membersOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-paper shadow-2xl">
            <div className="flex items-center justify-between border-b border-rule/40 p-4">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink">
                <Users className="h-5 w-5 text-marker" />
                أعضاء الجروب
              </h2>
              <button onClick={() => setMembersOpen(false)} className="rounded-lg p-1.5 hover:bg-paper-2" aria-label="إغلاق">
                <X className="h-5 w-5 text-ink-soft" />
              </button>
            </div>
            <div className="space-y-2 p-4">
              {membersBusy && <div className="py-2 text-center text-xs text-slate-400"><Loader2 className="ml-1 inline h-3.5 w-3.5 animate-spin" /> جاري التنفيذ…</div>}
              {membersList.length === 0 ? (
                <p className="py-4 text-center text-sm text-slate-400">مفيش أعضاء.</p>
              ) : (
                <ul className="space-y-1.5">
                  {membersList.map((mm) => {
                    const isOwner = mm.role === "owner";
                    const isAdmin = mm.role === "admin";
                    const isMe = mm.user_id === me;
                    const myRole = membersList.find((x) => x.user_id === me)?.role ?? "member";
                    // الصلاحيات: المالك يدير الكل، الأدمن يدير الأعضاء العاديين
                    const canChangeRole = myRole === "owner" && !isOwner && !isMe;
                    const canRemove = !isOwner && !isMe && (myRole === "owner" || (myRole === "admin" && mm.role === "member"));
                    return (
                      <li key={mm.user_id} className="flex items-center gap-3 rounded-xl border border-rule/40 p-2.5">
                        {avatar(mm.avatar_url, mm.display_name, "h-9 w-9 text-xs")}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-ink">
                            {mm.display_name ?? "طالب"}{isMe ? " (أنت)" : ""}
                          </p>
                          <p className={`text-[11px] font-semibold ${isOwner ? "text-amber-600" : isAdmin ? "text-marker" : "text-slate-400"}`}>
                            {isOwner ? "👑 المالك" : isAdmin ? "🛡️ مسؤول" : "عضو"}
                          </p>
                        </div>
                        {canChangeRole && (
                          <button
                            onClick={() => void changeMemberRole(mm.user_id, isAdmin ? "member" : "admin")}
                            className="shrink-0 rounded-lg bg-paper px-2.5 py-1.5 text-[11px] font-bold text-ink-soft transition hover:text-marker"
                            title={isAdmin ? "تنزيل من الأدمنية" : "تعيين مسؤول"}
                          >
                            {isAdmin ? <><Shield className="ml-0.5 inline h-3 w-3" /> تنزيل</> : <><Crown className="ml-0.5 inline h-3 w-3" /> أدمن</>}
                          </button>
                        )}
                        {canRemove && (
                          <button
                            onClick={() => void removeMember(mm.user_id)}
                            className="shrink-0 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-600 transition hover:bg-rose-100"
                            title="إزالة من الجروب"
                          >
                            إزالة
                          </button>
                        )}
                        {isMe && !isOwner && (
                          <button
                            onClick={() => void removeMember(me ?? "")}
                            className="shrink-0 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-600 transition hover:bg-rose-100"
                            title="الخروج من الجروب"
                          >
                            <LogOut className="ml-0.5 inline h-3 w-3" /> خروج
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* C23 — إضافة أعضاء (المالك/الأدمن) */}
              {membersList.some((x) => x.user_id === me && (x.role === "owner" || x.role === "admin")) && (
                <div className="mt-3 rounded-xl border border-rule/40 p-3">
                  <button
                    onClick={() => setAddMembersOpen((v) => !v)}
                    className="flex w-full items-center justify-between text-sm font-bold text-marker"
                  >
                    <span className="flex items-center gap-1.5"><UserPlus className="h-4 w-4" /> إضافة أعضاء للجروب</span>
                    <span className="text-xs">{addMembersOpen ? "▲" : "▼"}</span>
                  </button>
                  {addMembersOpen && (
                    <div className="mt-2">
                      {groupFriendsLoading ? (
                        <p className="py-2 text-center text-xs text-slate-400"><Loader2 className="ml-1 inline h-3.5 w-3.5 animate-spin" /> جاري تحميل أصحابك…</p>
                      ) : groupFriends.length === 0 ? (
                        <p className="py-2 text-center text-xs text-slate-400">مفيش أصحاب تقدر تضيفهم — ضيف أصحاب من المجتمع الأول.</p>
                      ) : (
                        <>
                          <ul className="max-h-52 space-y-1 overflow-y-auto">
                            {groupFriends
                              .filter((f) => !membersList.some((mm) => mm.user_id === f.friend_id))
                              .map((f) => (
                                <li key={f.friend_id}>
                                  <button
                                    onClick={() => setAddPicked((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(f.friend_id)) next.delete(f.friend_id); else next.add(f.friend_id);
                                      return next;
                                    })}
                                    className={`flex w-full items-center gap-2.5 rounded-lg border p-2 text-right transition ${addPicked.has(f.friend_id) ? "border-marker bg-marker/5" : "border-rule/30 hover:bg-paper-2/70"}`}
                                  >
                                    {avatar(f.avatar_url, f.display_name, "h-8 w-8 text-[10px]")}
                                    <span className="min-w-0 flex-1 truncate text-xs font-bold text-ink">{f.display_name ?? "طالب"}</span>
                                    {addPicked.has(f.friend_id) && <Check className="h-3.5 w-3.5 shrink-0 text-marker" />}
                                  </button>
                                </li>
                              ))}
                          </ul>
                          <button
                            onClick={() => void addMembersToGroup()}
                            disabled={addPicked.size === 0 || addingBusy}
                            className="mt-2 w-full rounded-xl bg-marker py-2 text-xs font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-40"
                          >
                            {addingBusy ? <Loader2 className="ml-1 inline h-3.5 w-3.5 animate-spin" /> : null}
                            إضافة ({addPicked.size})
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------ عارض الحالات (C23) */}
      {storyViewer && (() => {
        const g = storyViewer.groups[storyViewer.gi];
        const s = g?.stories[storyViewer.si];
        if (!g || !s) return null;
        return (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4" role="dialog" aria-modal="true">
            <div className="relative flex h-[85vh] w-full max-w-sm flex-col overflow-hidden rounded-2xl bg-black shadow-2xl">
              <div className="flex gap-1 p-2">
                {g.stories.map((st, k) => (
                  <span key={st.id} className={`h-0.5 flex-1 rounded-full ${k <= storyViewer.si ? "bg-white" : "bg-white/30"}`} />
                ))}
              </div>
              <div className="flex items-center gap-2 px-3 pb-2">
                {avatar(g.avatar_url, g.display_name, "h-8 w-8 text-[10px]")}
                <span className="text-sm font-bold text-white">{g.display_name ?? "طالب"}</span>
                <span className="text-[10px] text-white/60">{listTime(s.created_at)}</span>
                <button onClick={() => setStoryViewer(null)} className="mr-auto rounded-full p-1 text-white/80 transition hover:text-white" aria-label="إغلاق">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="relative flex-1 overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.media_url} alt="حالة" className="h-full w-full object-contain" />
                {/* تنقّل RTL: اليمين رجوع، الشمال تقدّم */}
                <button
                  onClick={() => setStoryViewer((v) => {
                    if (!v) return v;
                    if (v.si > 0) return { ...v, si: v.si - 1 };
                    if (v.gi > 0) return { groups: v.groups, gi: v.gi - 1, si: Math.max((v.groups[v.gi - 1]?.stories.length ?? 1) - 1, 0) };
                    return v;
                  })}
                  className="absolute inset-y-0 right-0 w-1/3"
                  aria-label="الحالة السابقة"
                />
                <button
                  onClick={() => setStoryViewer((v) => {
                    if (!v) return v;
                    const cg = v.groups[v.gi];
                    if (v.si < cg.stories.length - 1) return { ...v, si: v.si + 1 };
                    if (v.gi < v.groups.length - 1) return { groups: v.groups, gi: v.gi + 1, si: 0 };
                    return null;
                  })}
                  className="absolute inset-y-0 left-0 w-1/3"
                  aria-label="الحالة التالية"
                />
              </div>
              {s.caption ? <p className="bg-black/60 px-3 py-2.5 text-center text-sm text-white">{s.caption}</p> : null}
            </div>
          </div>
        );
      })()}

      {/* ------------------------------------------------ نشر حالة (C23) */}
      {storyUploadOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-paper p-6 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-ink">حالة جديدة</h2>
              <button onClick={() => { setStoryUploadOpen(false); setStoryFile(null); setStoryCaption(""); }} className="rounded-lg p-1.5 hover:bg-paper-2" aria-label="إغلاق">
                <X className="h-5 w-5 text-ink-soft" />
              </button>
            </div>
            <p className="mb-3 text-sm text-ink-soft">حالتك بتظهر لأصدقائك 24 ساعة فوق قايمة الدردشات.</p>
            <input
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              className="hidden"
              id="story-file-input"
              onChange={(e) => { setStoryFile(e.target.files?.[0] ?? null); e.target.value = ""; }}
            />
            <button
              onClick={() => document.getElementById("story-file-input")?.click()}
              className="mb-3 flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-rule/60 py-6 transition hover:border-marker"
            >
              {storyFile ? (
                <span className="flex h-20 w-20 overflow-hidden rounded-xl">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={URL.createObjectURL(storyFile)} alt="معاينة" className="h-full w-full object-cover" />
                </span>
              ) : (
                <span className="text-3xl">📸</span>
              )}
              <span className="text-xs font-bold text-ink-soft">{storyFile ? storyFile.name : "اختار صورة (حتى 5 ميجا)"}</span>
            </button>
            <input
              value={storyCaption}
              onChange={(e) => setStoryCaption(e.target.value)}
              placeholder="كابشن (اختياري)…"
              maxLength={120}
              className="mb-3 w-full rounded-xl border border-rule/50 bg-paper-2/50 px-3 py-2.5 text-sm text-ink outline-none focus:border-marker"
            />
            <button
              onClick={() => void publishStory()}
              disabled={!storyFile || storyUploading}
              className="w-full rounded-xl bg-marker py-2.5 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-40"
            >
              {storyUploading ? <Loader2 className="ml-1 inline h-4 w-4 animate-spin" /> : null}
              نشر الحالة
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------ انضمام بکود (C21) */}
      {joinOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-paper p-6 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-ink">انضمام لجروب</h2>
              <button onClick={() => setJoinOpen(false)} className="rounded-lg p-1.5 hover:bg-paper-2" aria-label="إغلاق">
                <X className="h-5 w-5 text-ink-soft" />
              </button>
            </div>
            <p className="mb-3 text-sm text-ink-soft">اكتب كود الدعوة اللي صاحب الجروب بعتهولك (6 حروف/أرقام):</p>
            <input
              autoFocus
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => { if (e.key === "Enter") void joinGroup(); }}
              placeholder="مثال: X7K2P9"
              maxLength={8}
              dir="ltr"
              className="mb-3 w-full rounded-xl border border-rule/50 bg-paper-2/50 px-3 py-3 text-center font-mono text-xl tracking-[0.3em] text-ink outline-none focus:border-marker"
            />
            <button
              onClick={() => void joinGroup()}
              disabled={joinBusy || joinCode.trim().length < 4}
              className="w-full rounded-xl bg-marker py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-40"
            >
              {joinBusy ? <Loader2 className="ml-1 inline h-4 w-4 animate-spin" /> : null}
              انضم للجروب
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------ بوابة الجروبات (C20) */}
      {groupGate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-paper p-6 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-ink">إنشاء جروب مذاكرة</h2>
              <button onClick={() => setGroupGate(null)} className="rounded-lg p-1.5 hover:bg-paper-2" aria-label="إغلاق">
                <X className="h-5 w-5 text-ink-soft" />
              </button>
            </div>
            <p className="mb-4 text-sm leading-relaxed text-ink-soft">
              عشان نحافظ على مجتمع آمن ومنظّم، إنشاء الجروبات بيكون بعد <b className="text-ink">موافقة المشرفين</b> — ابعت طلبك وهتوصلهم إشعار فورًا، والنتيجة توصلك في إشعاراتك.
            </p>
            {groupGate.requestStatus === "pending" ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                ⏳ طلبك قيد المراجعة من المشرفين — هتوصلك النتيجة في الإشعارات.
              </div>
            ) : groupGate.requestStatus === "rejected" ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                طلبك السابق اترفض — تقدر تبعت طلب جديد لو ظروفك اتغيرت.
                <button onClick={() => void sendGroupRequest()} className="mt-2 block w-full rounded-lg bg-marker py-2 text-xs font-bold text-[var(--on-accent)] hover:opacity-90">
                  إعادة إرسال الطلب
                </button>
              </div>
            ) : (
              <button
                onClick={() => void sendGroupRequest()}
                className="w-full rounded-xl bg-marker py-2.5 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90"
              >
                ابعت طلب الموافقة 🚀
              </button>
            )}
          </div>
        </div>
      )}

      {/* ------------------------------------------------ نافذة جروب جديد */}
      {groupOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-paper shadow-2xl">
            <div className="flex items-center justify-between border-b border-rule/40 p-4">
              <h2 className="text-lg font-extrabold text-ink">جروب مذاكرة جديد</h2>
              <button onClick={() => setGroupOpen(false)} className="rounded-lg p-1.5 hover:bg-paper-2" aria-label="إغلاق">
                <X className="h-5 w-5 text-ink-soft" />
              </button>
            </div>
            <div className="space-y-3 p-4">
              <input
                autoFocus
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="اسم الجروب (مثال: مذاكرة فيزيا — ثانية ثانوي)…"
                maxLength={60}
                className="w-full rounded-xl border border-rule/50 bg-paper-2/50 px-3 py-2.5 text-sm text-ink outline-none focus:border-marker"
              />
              {friendsLoading ? (
                <div className="py-3 text-center text-xs text-slate-400"><Loader2 className="ml-1 inline h-3.5 w-3.5 animate-spin" /> جاري تحميل أصحابك…</div>
              ) : friends.length === 0 ? (
                <div className="rounded-xl bg-paper-2/50 p-4 text-center text-xs text-slate-400">
                  مفيش أصدقاء لسه — ضيف أصحاب من صفحة المجتمع الأول، وبعدها تقدر تعمل جروب.
                </div>
              ) : (
                <>
                  <p className="text-xs text-slate-400">اختار الأعضاء ({groupPicked.size} مختار):</p>
                  <ul className="space-y-1.5">
                    {friends.map((f) => (
                      <li key={f.friend_id}>
                        <button
                          onClick={() => toggleGroupPick(f.friend_id)}
                          className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-right transition ${
                            groupPicked.has(f.friend_id) ? "border-marker bg-marker/5" : "border-rule/40 hover:bg-paper-2/70"
                          }`}
                        >
                          {avatar(f.avatar_url, f.display_name, "h-9 w-9 text-xs")}
                          <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{f.display_name ?? "طالب"}</span>
                          {groupPicked.has(f.friend_id) && <Check className="h-4 w-4 shrink-0 text-marker" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <button
                onClick={() => void createGroup()}
                disabled={!groupName.trim() || groupPicked.size === 0 || groupCreating}
                className="w-full rounded-xl bg-marker py-2.5 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-40"
              >
                {groupCreating ? <Loader2 className="ml-1 inline h-4 w-4 animate-spin" /> : null}
                إنشاء الجروب
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------ نافذة محادثة جديدة */}
      {newConvOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-paper shadow-2xl">
            <div className="flex items-center justify-between border-b border-rule/40 p-4">
              <h2 className="text-lg font-extrabold text-ink">محادثة جديدة</h2>
              <button onClick={() => setNewConvOpen(false)} className="rounded-lg p-1.5 hover:bg-paper-2" aria-label="إغلاق">
                <X className="h-5 w-5 text-ink-soft" />
              </button>
            </div>
            <div className="space-y-3 p-4">
              <div className="relative">
                <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  autoFocus
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="اسم الطالب، @معرّفه، أو كود MAG…"
                  className="w-full rounded-xl border border-rule/50 bg-paper-2/50 py-2.5 pl-3 pr-9 text-sm text-ink outline-none focus:border-marker"
                />
              </div>
              <p className="text-[11px] text-slate-400">
                لو أنتم أصدقاء هتتنفتح المحادثة فورًا، وغير كده هيتبعت طلب مراسلة يستنى موافقته.
              </p>

              {searchLoading ? (
                <div className="py-3 text-center text-xs text-slate-400"><Loader2 className="ml-1 inline h-3.5 w-3.5 animate-spin" /> جاري البحث…</div>
              ) : searchInput.trim().length >= 2 ? (
                results.length === 0 ? (
                  <div className="rounded-xl bg-paper-2/50 p-4 text-center text-xs text-slate-400">
                    مفيش نتائج — جرّب اسم تاني أو @المعرف أو كود MAG كامل.
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {results.slice(0, 8).map((u) => (
                      <li key={u.profile_id}>
                        <button
                          onClick={() => void sendRequest(u)}
                          className="flex w-full items-center gap-3 rounded-xl border border-rule/40 p-2.5 text-right transition hover:border-marker/50 hover:bg-marker/5"
                        >
                          {avatar(u.avatar_url, u.display_name, "h-9 w-9 text-xs")}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-ink">{u.display_name ?? "طالب"}</p>
                            <p className="truncate text-[11px] text-slate-400" dir="ltr">
                              {u.handle ? `@${u.handle}` : (u.university ?? "")}
                            </p>
                          </div>
                          <UserPlus className="h-4 w-4 shrink-0 text-marker" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}

              {requestNote && (
                <div className={`rounded-xl border p-3 text-sm ${
                  requestNote.state === "error"
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : requestNote.state === "incoming"
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-emerald-200 bg-emerald-50 text-emerald-700"
                }`}>
                  {requestNote.state === "sent" && <Check className="ml-1 inline h-4 w-4" />}
                  {requestNote.text}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
