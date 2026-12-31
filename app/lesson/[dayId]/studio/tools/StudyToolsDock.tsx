"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { ReadAloud } from "@/components/ReadAloud";
import { SpecializationTools } from "@/components/lesson/SpecializationTools";
import type { SpecializationContext } from "@/lib/education/specialization";
import FlashcardsPractice from "../practice/FlashcardsPractice";
import SrsReview from "../practice/SrsReview";
import CompareCard from "./CompareCard";
import MindMapView from "./MindMap";
import MatchingCards from "./MatchingCards";
import AddToNotebookMenu from "./AddToNotebookMenu";
import AskSelection from "./AskSelection";
import { renderMarkdownLite } from "../tabs/LearnTab";
import { SUMMARY_KINDS, SUMMARY_KIND_LABELS, type SummaryKind } from "@/lib/lesson/summaries";
import { readBookmarks, type LessonBookmark } from "@/lib/lesson/bookmarks";
import { detectTeachingProfile } from "@/lib/lesson/teaching-profile";
import { isMethodSuitable, type TeachingMethodId } from "@/lib/lesson/teaching-methods";
import { useLessonStudio } from "../LessonStudioProvider";
import DockPanel from "../DockPanel";

/* ==========================================================================
   StudyToolsDock — زر «أدوات المذاكرة» (جولة Lesson Experience Redesign):
   كل الأدوات الإضافية في مكان واحد — وقت الحاجة بس. مفيش كروت مبعثرة في
   خطوة «افهم» — والأداة بتفتح داخليًا في نفس اللوحة (ممنوع نافذة عائمة).
   القائمة: النوتة · الملخصات · كروت المراجعة · خريطة المفاهيم · جلسة مذاكرة ·
   المحفوظات · الشرح الصوتي · قارن بين مفهومين · التدريب العملي · مراجعة ذكية
   + موارد الدرس (إدارة الروابط — كانت في خطوة افهم).
   ========================================================================== */

type ToolId =
  | "notebook"
  | "whiteboard"
  | "summaries"
  | "flashcards"
  | "matching"
  | "mindmap"
  | "draw-explain"
  | "study-session"
  | "bookmarks"
  | "voice"
  | "compare"
  | "labs"
  | "srs"
  | "resources"
  | "sources";

const TOOLS: { id: ToolId; label: string; icon: string; hint: string; /** الظهور الذكي (المرحلة 3) — الطريقة اللي suitableFor بتستبعد من المادة المش مناسبة. */ method?: TeachingMethodId }[] = [
  { id: "notebook", label: "النوتة", icon: "📝", hint: "افتح نوتتك الجنب الشرح" },
  { id: "whiteboard", label: "السبورة التعليمية", icon: "🎨", hint: "سبورة Magic ترسم وتشرح بالصوت — والنوتة تفضل جنبها" },
  { id: "sources", label: "مصادري", icon: "📚", hint: "ملفاتك وتسجيلاتك لمادة الدرس — في مركز المصادر" },
  { id: "summaries", label: "الملخصات", icon: "📋", hint: "ملخص الدرس بأشكاله — جاهز للمراجعة" },
  { id: "flashcards", label: "كروت المراجعة", icon: "🃏", hint: "كروت سؤال وجواب من الشرح" },
  { id: "srs", label: "مراجعة ذكية", icon: "🔁", hint: "الكروت اللي محتاجاها النهاردة" },
  { id: "matching", label: "اربط المصطلح", icon: "🔗", hint: "Matching — اربط كل مصطلح بتعريفه" },
  { id: "mindmap", label: "خريطة المفاهيم", icon: "🗺️", hint: "الدرس كخريطة من الشرح" },
  {
    id: "draw-explain",
    label: "اشرح بالرسم",
    icon: "📐",
    hint: "خريطة + مخطط نصي من Magic لما المحتوى يناسب",
    method: "draw-explain",
  },
  { id: "study-session", label: "جلسة مذاكرة", icon: "⏱️", hint: "بومودورو مع هدف للجلسة" },
  { id: "bookmarks", label: "المحفوظات", icon: "🔖", hint: "الأقسام اللي علّمتها" },
  { id: "voice", label: "الشرح الصوتي", icon: "🔊", hint: "اسمع الشرح مقروء بصوت عالي" },
  { id: "compare", label: "قارن بين مفهومين", icon: "⚖️", hint: "جدول تشابه واختلاف" },
  { id: "labs", label: "التدريب العملي", icon: "🧰", hint: "مختبرات حسب تخصصك" },
  { id: "resources", label: "موارد الدرس", icon: "📚", hint: "روابط بتاعك ومقترحة" },
];

/** 📋 الملخصات — مولّدة من الـ provider (مشتركة مع الطباعة) + تحويل للنوتة. */
function SummariesCard() {
  const studio = useLessonStudio();
  const { lessonSummaries, summariesLoading, summariesError, loadLessonSummaries } = studio;
  const [activeKind, setActiveKind] = useState<SummaryKind>("quick");
  const active = lessonSummaries?.[activeKind] ?? null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {SUMMARY_KINDS.map((kind) => (
          <button
            key={kind}
            onClick={() => setActiveKind(kind)}
            aria-pressed={activeKind === kind}
            disabled={!lessonSummaries?.[kind]}
            className={`text-[11.5px] font-bold px-3 py-1.5 min-h-[36px] rounded-[6px] border transition disabled:opacity-40 disabled:cursor-not-allowed ${
              activeKind === kind && lessonSummaries?.[kind]
                ? "bg-ink text-paper-2 border-ink"
                : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
            }`}
          >
            {SUMMARY_KIND_LABELS[kind]}
          </button>
        ))}
        <button
          onClick={() => (lessonSummaries ? void loadLessonSummaries(true) : void loadLessonSummaries())}
          disabled={summariesLoading}
          className="btn btn-quiet text-[11px] px-2.5 py-1.5 ms-auto"
          title={lessonSummaries ? "توليد صياغات جديدة — القديمة بتتفوق لحد التوليد الجديد" : "جهّز ملخصات الدرس"}
        >
          {summariesLoading ? "بيجهّز…" : lessonSummaries ? "♻️ أعد التوليد" : "جهّز الملخصات"}
        </button>
      </div>
      {summariesError && <p className="text-[11.5px] text-ink-soft">{summariesError}</p>}
      {!lessonSummaries && !summariesLoading && !summariesError && (
        <p className="text-[11.5px] text-ink-soft leading-relaxed">
          الملخصات بتتولد من شرح الدرس — اضغط «جهّز الملخصات».
        </p>
      )}
      {active && (
        <div className="rounded-[var(--r-sm)] border border-rule bg-paper-2 p-3.5">
          <span className="tag tag-quiet mb-2 inline-block">الملخص المخزّن — متولّد مرة وخزّن</span>
          <AskSelection>
            <div className="text-[12.5px] text-ink leading-relaxed">{renderMarkdownLite(active)}</div>
          </AskSelection>
          <div className="mt-3">
            <AddToNotebookMenu
              dayId={studio.lesson.dayId}
              label="حوّل الملخص"
              convertSource={() => active}
              buildDraft={() =>
                active.trim()
                  ? { title: studio.lesson.topic, body: active, source: `الملخص (${SUMMARY_KIND_LABELS[activeKind]})` }
                  : null
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** 🔖 المحفوظات — نفس قراءة الماركرات في الـ Navigator (نفس الـ actions). */
function BookmarksList() {
  const { lesson, setCurrentSectionId, setActiveTab } = useLessonStudio();
  const [bookmarks, setBookmarks] = useState<LessonBookmark[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const supabase = createClient();
        const { data } = await supabase
          .from("lesson_content")
          .select("bookmarks")
          .eq("user_id", (await supabase.auth.getUser()).data.user?.id ?? "")
          .eq("day_id", lesson.dayId)
          .maybeSingle();
        if (!cancelled) setBookmarks(readBookmarks(data?.bookmarks));
      } catch {
        /* فشل القراءة — قائمة فاضية بصدق */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lesson.dayId]);

  const jumpTo = (sectionId: string) => {
    setCurrentSectionId(sectionId);
    setActiveTab("learn");
    setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 350);
  };

  const removeBookmark = (id: string) => {
    setBookmarks((prev) => prev.filter((bookmark) => bookmark.id !== id));
    void fetch("/api/lesson-content", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dayId: lesson.dayId, action: "remove_bookmark", bookmarkId: id }),
    }).catch(() => {
      /* best-effort */
    });
  };

  if (loading) return <p className="text-[11.5px] text-ink-soft">بيجهّز المحفوظات…</p>;
  if (bookmarks.length === 0) {
    return (
      <p className="text-[11.5px] text-ink-soft leading-relaxed">
        مفيش أقسام محفوظة لسه — علّم أي قسم بزر 🔖 من عمود التنقّل 🧭 وهيلاقي مكانك هنا.
      </p>
    );
  }
  return (
    <ul className="space-y-0.5">
      {bookmarks.map((bookmark) => (
        <li key={bookmark.id} className="flex items-center gap-1.5 rounded-lg px-2 py-1 hover:bg-[var(--card-secondary)] transition">
          <button
            onClick={() => jumpTo(bookmark.sectionId)}
            className="flex-1 min-w-0 text-right text-[12px] text-ink truncate"
            title="روح للقسم"
          >
            § {bookmark.heading}
          </button>
          <button
            onClick={() => removeBookmark(bookmark.id)}
            aria-label={`شيل ماركر ${bookmark.heading}`}
            className="shrink-0 text-[10px] text-ink-soft hover:text-redpen px-1.5 py-0.5 rounded-[5px] transition"
          >
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}

/** 🔊 الشرح الصوتي — قراءة الشرح الحالي (useVoice الموجود عبر ReadAloud). */
function VoiceStudyCard() {
  const { explanationSnapshot } = useLessonStudio();
  const text = explanationSnapshot?.trim() ?? "";
  if (!text) {
    return (
      <p className="text-[11.5px] text-ink-soft leading-relaxed">
        الشرح الصوتي بيشتغل بعد ما الشرح يتجهّز في خطوة «افهم» — افتحها الأول.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-[11.5px] text-ink-soft leading-relaxed">اسمع الشرح الحالي مقروء بصوت عالي:</p>
      <ReadAloud text={text} resetKey="study-tools-voice" />
    </div>
  );
}

/** 📚 موارد الدرس — نفس إدارة الروابط (كانت في خطوة افهم). */
function ResourcesCard() {
  const { lesson } = useLessonStudio();
  const [newTitle, setNewTitle] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [links, setLinks] = useState<{ title: string; url: string }[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supabase = useMemo(() => createClient(), []);

  // تحميل الروابط الحالية — من study_days (نفس مصدر خطوة افهم القديمة).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { data } = await supabase
          .from("study_days")
          .select("resource_links")
          .eq("id", lesson.dayId)
          .maybeSingle();
        if (!cancelled) setLinks(Array.isArray(data?.resource_links) ? data.resource_links : []);
      } catch {
        /* الفشل صامت — قائمة فاضية */
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lesson.dayId, supabase]);

  const persist = async (updated: { title: string; url: string }[]) => {
    setLinks(updated);
    const { error: updateError } = await supabase.from("study_days").update({ resource_links: updated }).eq("id", lesson.dayId);
    if (updateError) setError("الحفظ فشل — الروابط ظاهرة للجلسة دي بس.");
    else setError(null);
  };

  const addLink = async () => {
    if (!newTitle.trim() || !newUrl.trim() || saving) return;
    setSaving(true);
    let url = newUrl.trim();
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    await persist([...links, { title: newTitle.trim(), url }]);
    setNewTitle("");
    setNewUrl("");
    setSaving(false);
  };

  return (
    <div className="space-y-2.5">
      {loaded && links.length === 0 && (
        <p className="text-[11.5px] text-ink-soft leading-relaxed">مفيش روابط محفوظة للدرس ده — ضيف أول رابط.</p>
      )}
      <ul className="space-y-1">
        {links.map((link, i) => (
          <li key={`${link.url}-${i}`} className="flex items-center gap-2 rounded-[var(--r-sm)] border border-rule bg-paper px-3 py-2">
            <a href={link.url} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-0 text-[12px] font-bold text-ink truncate hover:underline">
              {link.title}
            </a>
            <button
              onClick={() => void persist(links.filter((_, idx) => idx !== i))}
              aria-label={`شيل ${link.title}`}
              className="shrink-0 text-[10px] text-ink-soft hover:text-redpen px-1.5 py-0.5 rounded-[5px] transition"
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="اسم الرابط"
          className="field flex-1 py-2 text-xs"
        />
        <input
          type="text"
          value={newUrl}
          onChange={(e) => setNewUrl(e.target.value)}
          placeholder="الرابط"
          className="field flex-1 py-2 text-xs"
        />
        <button
          onClick={() => void addLink()}
          disabled={saving || !newTitle.trim() || !newUrl.trim()}
          className="btn btn-quiet text-xs px-3.5 py-2 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? "بيضيف" : "إضافة"}
        </button>
      </div>
      {error && <p className="text-[11px] text-ink-soft">{error}</p>}
    </div>
  );
}

export default function StudyToolsDock({
  specToolsCtx,
}: {
  /** سياق أدوات التخصص (Labs) — نفس ctx خطوة افهم. */
  specToolsCtx: SpecializationContext;
}) {
  const studio = useLessonStudio();
  const router = useRouter();
  const { dockId, closeDock, openNotebook, requestStudySession, sendTutorPrompt } = studio;
  const [activeTool, setActiveTool] = useState<ToolId | null>(null);

  // الظهور الذكي (المرحلة 3): البروفايل من المادة + الموضوع + عينة الشرح،
  // والطريقة المش مناسبة للمادة متتعرضش أصلًا.
  const visibleTools = useMemo(() => {
    const profile = detectTeachingProfile(studio.lesson.subject, studio.lesson.topic, studio.explanationSnapshot ?? studio.lesson.description);
    return TOOLS.filter((tool) => !tool.method || isMethodSuitable(tool.method, profile));
  }, [studio.lesson.subject, studio.lesson.topic, studio.lesson.description, studio.explanationSnapshot]);

  const runTool = (id: ToolId) => {
    // أدوات بتفتح أسطح تانية بدل ما تعيش جوه اللوحة.
    if (id === "notebook") {
      setActiveTool(null);
      openNotebook();
      return;
    }
    /* 🎨 السبورة التعليمية — تاب السبورة الكامل (نفس نظام السبورة الحالي). */
    if (id === "whiteboard") {
      setActiveTool(null);
      closeDock();
      studio.setActiveTab("whiteboard");
      return;
    }
    if (id === "study-session") {
      setActiveTool(null);
      closeDock();
      requestStudySession();
      return;
    }
    /* 🔗 مصادري — مركز المصادر في مساحة العمل، مفلتًر على مادة الدرس. */
    if (id === "sources") {
      setActiveTool(null);
      closeDock();
      router.push(`/dashboard/workspace?subject=${encodeURIComponent(studio.lesson.subject || "")}`);
      return;
    }
    setActiveTool((prev) => (prev === id ? null : id));
  };

  const activeToolMeta = TOOLS.find((tool) => tool.id === activeTool) ?? null;
  return (
    <DockPanel
      id="tools"
      title={activeToolMeta ? `أدوات المذاكرة — ${activeToolMeta.label}` : "أدوات المذاكرة"}
      icon="🧰"
      open={dockId === "tools"}
      onClose={closeDock}
      ariaLabel="أدوات المذاكرة"
      headerExtra={
        activeTool ? (
          <button
            type="button"
            onClick={() => setActiveTool(null)}
            className="btn btn-quiet text-[11px] px-2.5 py-1.5"
            title="رجوع لقائمة الأدوات"
          >
            ← كل الأدوات
          </button>
        ) : undefined
      }
    >
      <div className="h-full overflow-y-auto p-4 space-y-3" dir="rtl">
        {!activeTool && (
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {visibleTools.map((tool) => (
              <li key={tool.id}>
                <button
                  onClick={() => runTool(tool.id)}
                  className="w-full text-right rounded-[var(--r-sm)] border border-rule bg-paper px-3.5 py-2.5 min-h-[48px] flex items-start gap-2.5 transition hover:border-[var(--accent)] hover:bg-paper-3"
                >
                  <span aria-hidden className="shrink-0 text-base leading-none mt-0.5">{tool.icon}</span>
                  <span className="min-w-0">
                    <span className="block text-[12.5px] font-bold text-ink">{tool.label}</span>
                    <span className="block text-[11px] text-ink-soft leading-relaxed">{tool.hint}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {activeTool === "flashcards" && <FlashcardsPractice dayId={studio.lesson.dayId} topic={studio.lesson.topic} />}
        {activeTool === "matching" && <MatchingCards dayId={studio.lesson.dayId} />}
        {activeTool === "summaries" && <SummariesCard />}
        {activeTool === "srs" && <SrsReview dayId={studio.lesson.dayId} />}
        {activeTool === "mindmap" && (
          <MindMapView topic={studio.lesson.topic} markdown={studio.explanationSnapshot ?? studio.lesson.description} />
        )}
        {activeTool === "draw-explain" && (
          <div className="space-y-3">
            <p className="text-[11.5px] text-ink-soft leading-relaxed">
              خريطة المفاهيم من شرحك + اطلب من Magic مخططًا نصيًا (Flow / خطوات / علاقات) يرسم لك فكرة الدرس.
            </p>
            <button
              type="button"
              onClick={() =>
                sendTutorPrompt(
                  "ارسم لي مخططًا نصيًا (بـ Markdown وبأسهم ← أو قوائم متدرجة) يوضح بنية هذا الدرس وأهم العلاقات بين مفاهيمه — من محاضرتي بس."
                )
              }
              className="btn btn-primary w-full text-[12px] py-2"
            >
              📐 اطلب مخططًا نصيًا من Magic
            </button>
            <MindMapView topic={studio.lesson.topic} markdown={studio.explanationSnapshot ?? studio.lesson.description} />
          </div>
        )}
        {activeTool === "bookmarks" && <BookmarksList />}
        {activeTool === "voice" && <VoiceStudyCard />}
        {activeTool === "compare" && (
          <CompareCard dayId={studio.lesson.dayId} topic={studio.lesson.topic} subject={studio.lesson.subject} />
        )}
        {activeTool === "labs" && <SpecializationTools ctx={specToolsCtx} />}
        {activeTool === "resources" && <ResourcesCard />}
      </div>
    </DockPanel>
  );
}
