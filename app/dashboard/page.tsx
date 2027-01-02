"use client";
/* eslint-disable react-hooks/exhaustive-deps -- TODO: stable deps */
/* eslint-disable react-hooks/set-state-in-effect -- Syncing with external system is intentional */
/* eslint-disable @typescript-eslint/no-explicit-any -- TODO: proper typing requires architecture change, tracked separately */

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowLeft } from "lucide-react";
import MagicWheelDashboard, { type WheelBranchId } from "@/components/MagicWheelDashboard";
import { WelcomeCard } from "./components/WelcomeCard";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { User } from "@supabase/supabase-js";
import { PERSONA_NAME } from "@/lib/persona";
import { MagicAvatar } from "@/components/MagicAvatar";
import { MagicWelcome } from "@/components/magic/MagicWelcome";
import { MagicWeeklyReport } from "@/components/magic/MagicWeeklyReport";
import { MagicLeague } from "@/components/magic/MagicLeague";
import { awardCoins } from "@/lib/shop/shop-data";
import { levelFromXp, XP_PER_LEVEL, STUDY_DAY_XP_REWARD } from "@/lib/shop/economy";
import { isWorkspaceLibraryCategory } from "@/lib/workspace-library";

import type {
  ActivityLog,
  CategoryType,
  Flashcard,
  LeaderboardEntry,
  LearningStyle,
  StudyConfig,
  StudyDay,
  ThemeColor,
} from "./components/types";

import { StudySections } from "./components/StudySections";

/* ⚡ الأداء — تقسيم الحزمة (bundle):
   المودالات الأربعة والبوس كانت بتتصدّر مع أول
   حزمة للداشبورد رغم إنها تحتاج تفاعل المستخدم عشان تظهر:
     • Leaderboard/Shop/ParentReport/WeeklySummary — كلهم `if (!isOpen) return null`
       فمفيش فقدان أنيميشن عند التحميل الكسول؛ بنركّبهم عند أول فتح ونسيبهم
       مركّبين بعد كده عشان الفتح/الغلق التاني يبقى فوري.
     • BossFight — بيتفتح بعد تحدي فصل كامل.
   كلهم `ssr: false` لأنهم واجهات تفاعلية بحتة (مفيش محتوى للـ SEO جوّاهم).
   (AnalyticsSection انتقل لصفحة التقدم — /dashboard/progress.) */
const LeaderboardModal = dynamic(() => import("./components/Models/LeaderboardModal").then((m) => m.LeaderboardModal), { ssr: false, loading: () => null });
const ShopModal = dynamic(() => import("./components/Models/ShopModal").then((m) => m.ShopModal), { ssr: false, loading: () => null });
const ParentReportModal = dynamic(() => import("./components/Models/ParentReportModal").then((m) => m.ParentReportModal), { ssr: false, loading: () => null });
const WeeklySummaryModal = dynamic(() => import("./components/Models/WeeklySummaryModal").then((m) => m.WeeklySummaryModal), { ssr: false, loading: () => null });
const BossFight = dynamic(() => import("@/components/BossFight").then((m) => m.BossFight), { ssr: false, loading: () => null });
import { useAudio } from "@/components/audio/AudioProvider";
import { QuranSection } from "./components/QuranSection";
import { NavRail } from "./components/NavRail";
import { CommandPalette } from "./components/CommandPalette";
import { DashboardModeToggle } from "@/components/DashboardModeToggle";
import { railAccountFromUser, takeNavIntent, type NavSignal } from "./components/nav-config";
import { WeeklyProgress } from "./components/WeeklyProgress";
import { AchievementsStrip } from "./components/AchievementsStrip";
import { THEME_STYLES } from "./components/theme-helpers";
import { fetchUnlockedDayIds } from "@/lib/pages-data";
import { unlockStudyDay } from "./actions/unlock-day";
// ًںژ´ إعادة تصميم الداشبورد (نظام موحّد): هيرو + كروت أرقام + الخطوة الحالية.
// نفس حالة الصفحة الحقيقية (profiles / study_days / activity_log) بدون أي مصدر بيانات جديد.
import { CurrentStepCard } from "./components/CurrentStepCard";
import { ExamCountdownCard } from "./components/ExamCountdownCard";
import { FinalSurvivalCard } from "./components/FinalSurvivalCard";
import { NewFeaturesBanner } from "@/components/announcements/NewFeaturesBanner";
import { AssistantGreetingBanner } from "./components/AssistantGreetingBanner";
import { HubCard } from "./components/HubCard";
import WorkspaceQuickCard from "@/components/workspace/WorkspaceQuickCard";
import { FocusJourney, FocusJourneyButton } from "./components/FocusJourney";
import { NextBestAction, type NextBestActionItem } from "./components/NextBestAction";
import { DashboardSection } from "./components/DashboardSection";
import { EconomyMiniStrip } from "./components/EconomyVisibility";
import {
  buildWeeklyChartData,
  buildMonthlyChartData,
  buildWeeklyFocusHoursLabel,
} from "@/lib/analytics/derive";
import { DailyMicroChallenge } from "@/components/DailyMicroChallenge";
import { DailyAIChallenge } from "@/components/DailyAIChallenge";
import { ContextualNotification } from "@/components/ContextualNotification";
import SmartNotesDiscoveryCard from "@/components/engagement/SmartNotesDiscoveryCard";
import { LightSocialComparison } from "@/components/LightSocialComparison";
import { TodayMissionsCard } from "./components/TodayMissionsCard";
import { MotivationNudge } from "@/components/MotivationNudge";
// ًں§© سياق المساعد الشخصي (Phase 2A) — بيفرّغ حالة الداشبورد الحقيقية في سياق واحد.
import { buildPersonalContext, type PendingGoalRow } from "@/lib/personal-assistant/context";
// Preview branch: conservative control center extension (stats + navigation + focus)
import { DashboardStats } from "./components/DashboardStats";
// ًںژ¯ First Session — "ماذا تريد أن تفعل اليوم؟" (Control Center entry point)
// ًں“‌ قاموس نصوص الواجهة بقى في مكان واحد: lib/user-persona.ts
// الإيموجي متشال من النصوص دي: sectionTitle بقى لافتة مونوسبيس فوق
// اسم المادة، و aiDiscussBtn بقى زرار هادي جنب زرار الدرس.
import { DEFAULT_PERSONA, getUiText, isPersona } from "@/lib/user-persona";
import type { Persona } from "@/lib/user-persona";
// ًںڑ¨ خطة الطوارئ + الرأي + الجروب — كومبوننتات عامة بره مجلد الداشبورد
import { ExamPlanCard } from "@/components/ExamPlanCard";
import { FeedbackWidget } from "@/components/FeedbackWidget";
// ًںگ£ الرفيق: الكمبوننت موجود من الأول، والمتجر بيغيّر إيموجيه بس
import { StudyPet } from "@/components/StudyPet";

import { useEquippedCompanion } from "@/lib/shop/use-companion";
import { fetchCourses } from "@/lib/pages-data";
import { getAvailableSubjects, getEducationContext } from "@/lib/education/context";
import { PrimaryDashboard } from "@/components/dashboard/primary/PrimaryDashboard";
import { PrimaryErrorBoundary } from "@/components/dashboard/primary/PrimaryErrorBoundary";
import { PreparatoryDashboard } from "@/components/dashboard/preparatory/PreparatoryDashboard";
import { SecondaryDashboard } from "@/components/dashboard/secondary/SecondaryDashboard";
import { BaccalaureateDashboard } from "@/components/dashboard/baccalaureate/BaccalaureateDashboard";
import { UniversityDashboard } from "@/components/dashboard/university/UniversityDashboard";
import ReferralInviteCard from "@/app/dashboard/components/ReferralInviteCard";

// âڑ”ï¸ڈ تقسيم الأيام لفصول (Chapters) كل 5 أيام - يشغّل زرار Boss Fight بعد كل فصل مكتمل
// ✅ ملحوظة: نفس القيمة دي متعرّفة جوه StudySections.tsx كمان (بيستخدمها في عرض زرار البوس) -
// لو غيّرت الرقم هنا لازم تغيّره هناك كمان عشان الاتنين يفضلوا متزامنين.
const CHAPTER_SIZE = 5;

/* 🎯 وضع التركيز — نفس مفتاح «وضع الطوارئ» القديم بس باسم أوضح: لما يكون
   شغّال الداشبورد بتوريك المهم بس (الخطوة الحالية + خطة الامتحان + مهام
   اليوم + المواد) وتخفي الجيميفيكيشن والأقسام الجانبية. بيفضل شغّال بعد
   تحديث الصفحة — أيام الامتحانات مالهمش استكشاف. */
const FOCUS_MODE_KEY = "magicly_focus_mode";

export default function DashboardPage() {
  const [supabase] = useState(() => createClient());
  const router = useRouter();
  /* الزائر بيدخل يستكشف من غير تسجيل: مفيش تحويل إجباري على /login.
     loadData تحت بيعملله جلسة زائر مجهولة (signInAnonymously) وبيجهزه
     تراك استكشاف افتراضي — والتسجيل بيبقى دعوة في بانر مش حاجز. */
  const [eduSubjects, setEduSubjects] = useState<any[]>([]);
  const [eduLoading, setEduLoading] = useState(false);
  const [eduError, setEduError] = useState<string|null>(null);
  const [eduContext, setEduContext] = useState<any>(null);
  const [, setPrimaryStageCode] = useState<string | null>(null);
  const [primaryGradeName, setPrimaryGradeName] = useState<string | null>(null);
  const [trackName, setTrackName] = useState<string | null>(null);
  const [facultyName, setFacultyName] = useState<string | null>(null);
  const [departmentName, setDepartmentName] = useState<string | null>(null);

  // EPIC 1 — Multi-profile integration (max 3/account; 1 Active profile)

  // Fetch stage code + grade/track names for experience resolver
  useEffect(() => {
    if (!supabase) return;
    if (!eduContext?.stageId && !eduContext?.universityId) { setPrimaryStageCode(null); setPrimaryGradeName(null); setTrackName(null); setFacultyName(null); setDepartmentName(null); return; }
    void (async () => {
      try {
        if (eduContext.stageId) {
          const { data: stageRow } = await supabase.from("education_stages").select("code").eq("id", eduContext.stageId).maybeSingle();
          setPrimaryStageCode(stageRow?.code ?? null);
        } else if (eduContext.universityId) {
          setPrimaryStageCode("UNIVERSITY");
        }
        if (eduContext.gradeId) {
          const { data: gradeRow } = await supabase.from("education_grades").select("name").eq("id", eduContext.gradeId).maybeSingle();
          setPrimaryGradeName(gradeRow?.name ?? null);
        } else setPrimaryGradeName(null);
        if (eduContext.trackId) {
          const { data: trackRow } = await supabase.from("education_tracks").select("name").eq("id", eduContext.trackId).maybeSingle();
          setTrackName(trackRow?.name ?? null);
        } else setTrackName(null);
        if (eduContext.universityId) {
          if (eduContext.facultyId) {
            const { data: fac } = await supabase.from("university_faculties").select("name").eq("id", eduContext.facultyId).maybeSingle();
            setFacultyName(fac?.name ?? null);
          } else setFacultyName(null);
          if (eduContext.departmentId) {
            const { data: dep } = await supabase.from("university_departments").select("name").eq("id", eduContext.departmentId).maybeSingle();
            setDepartmentName(dep?.name ?? null);
          } else setDepartmentName(null);
        } else {
          setFacultyName(null);
          setDepartmentName(null);
        }
      } catch { setPrimaryStageCode(null); }
    })();
  }, [supabase, eduContext?.stageId, eduContext?.gradeId, eduContext?.trackId, eduContext?.universityId, eduContext?.facultyId, eduContext?.departmentId]);

  /* 📓 طالب نظام النوت بوك بيعيش في مساحة العمل — أي محاولة تفتح
     الداشبورد الرئيسي بتحوّله لمساحة العمل. نظام الدروس بيفضل الداشبورد
     القديم متاح للطالب من زرار الداشبورد. */
  useEffect(() => {
    if (!supabase) return;
    void (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { data: prof } = await supabase.from("profiles").select("learning_path").eq("id", user.id).maybeSingle();
        if (prof?.learning_path === "notebook") {
          router.replace("/dashboard/workspace?system=notebook");
        }
      } catch { /* فشل الفحص ⇒ الداشبورد يفضل شغال عادي */ }
    })();
  }, [supabase, router]);

  useEffect(() => {
    if (!supabase) return;
    void (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { data: prof, error: educationProfileError } = await supabase.from("profiles").select("*").eq("id",user.id).maybeSingle();
        if (educationProfileError) throw educationProfileError;
        const ctx = getEducationContext(prof || {});
        setEduContext(ctx);
        if (ctx.stageId || (ctx.universityId && (ctx.facultyId || ctx.departmentId))) {
          setEduLoading(true); setEduError(null);
          const list = await getAvailableSubjects(supabase, ctx);
          setEduSubjects(list);
          setEduLoading(false);
        } else {
          setEduSubjects([]); setEduLoading(false);
        }
      } catch { setEduError("تعذر تحميل المواد"); setEduLoading(false); }
    })();
  }, [supabase]);


  // 1. البيانات الأساسية والمستخدم
  const [config, setConfig] = useState<StudyConfig | null>(null);
  const [configId, setConfigId] = useState<string | null>(null);
  const [days, setDays] = useState<StudyDay[]>([]);
  const [currentDayNumber, setCurrentDayNumber] = useState(1);
  const [authUser, setAuthUser] = useState<User | null>(null);
  /** جلسة زائر مجهولة (signInAnonymously) — بتحدد بانر «بتستكشف كزائر». */
  const [isGuestUser, setIsGuestUser] = useState(false);
  const [guestBannerDismissed, setGuestBannerDismissed] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** مستخدم onboarded من غير خطة مذاكرة — بنعرضه بطاقة بدل ما نطّرده على /assessment. */
  const [needsPlan, setNeedsPlan] = useState(false);
  const hasLoadedRef = useRef(false);
  /** منع double-click على «افتح اللي بعده بدري» أثناء نداء السيرفر. */
  const unlockingDayRef = useRef(false);
  /** بيزيد لما خطة امتحان تتحفظ من الشات — بيعيد تركيب كارت الخطة. */
  const [examPlanKey] = useState(0);

  // 2. الـ Gamification والثيم
  const [xp, setXp] = useState(0);
  const [streak, setStreak] = useState(1);
  const [theme, setTheme] = useState<ThemeColor>("amber");

  /* 📓 دفاتري على الداشبورد — نفس دفاتر مساحة العمل (workspace_subjects).
     كل دفتر بيفتح المساحة مفلترة عليه بـ?subject=<الاسم>.
     best-effort: فشل الجدول (migration ناقص/RLS) ⇒ القسم مش بيظهر خالص. */
  const [workspaceNotebooks, setWorkspaceNotebooks] = useState<Array<{ id: string; name: string; count: number }>>([]);

  /* ًںگ£ الرفيق الملبوس — استعلام واحد، وأي فشل معناه الرفيق الأصلي.
     مش داخل في `isInitialized` عن قصد: الصفحة مالهاش تستنى إيموجي. */
  const companion = useEquippedCompanion(supabase, authUser?.id ?? null);

  /* 📓 جلب الدفاتر (best-effort) — عداد المصادر من materials.subject_id. */
  useEffect(() => {
    if (!supabase || !authUser) return;
    let cancelled = false;
    void (async () => {
      try {
        const [subjectsRes, materialsRes] = await Promise.all([
          supabase.from("workspace_subjects").select("id, name").eq("user_id", authUser.id).limit(200),
          supabase.from("materials").select("id, subject_id").eq("user_id", authUser.id),
        ]);
        if (cancelled) return;
        if (subjectsRes.error || !subjectsRes.data) return;
        const counts = new Map<string, number>();
        for (const m of (materialsRes.data ?? []) as Array<{ subject_id: string | null }>) {
          if (m.subject_id) counts.set(m.subject_id, (counts.get(m.subject_id) ?? 0) + 1);
        }
        setWorkspaceNotebooks(
          subjectsRes.data
            .filter((s): s is { id: string; name: string } => Boolean(s.name))
            .map((s) => ({ id: s.id, name: s.name, count: counts.get(s.id) ?? 0 }))
        );
      } catch {
        /* الداشبورد مايستناش الدفاتر — فشلهم صامت */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authUser, supabase]);

  const level = levelFromXp(xp);
  const xpForCurrentLevelStart = (level - 1) * XP_PER_LEVEL;
  const xpForNextLevel = level * XP_PER_LEVEL;
  const xpInCurrentLevel = xp - xpForCurrentLevelStart;
  const currentLevelProgress = Math.round((xpInCurrentLevel / XP_PER_LEVEL) * 100);
  const xpRemaining = xpForNextLevel - xp;
  // Phase 4: xpRemaining kept for level calculation (previously displayed in removed Kpi/StatsSection, preserved for future use)
  void xpRemaining;

  // 3. الصوت — الحالة كلها في `AudioProvider` على مستوى الموقع.
  //
  // âڑ ï¸ڈ كانت هنا (activeTrack/isPlayingAudio/audioVolume/audioError +
  // عنصر <audio>). المشكلة إن التنقّل بـ router.push بيشيل الصفحة دي من
  // الشجرة ومعاها عنصر الصوت، فالصوت كان بيفصل أول ما تروح آ«الكورساتآ».
  // الصفحة بتقرا الحالة دلوقتي بس — التشغيل مش شغلها.
  const { activeTrack, isPlaying: isPlayingAudio } = useAudio();

  // 4. المودالات والقوائم
  /* 🗓️ درج الإعدادات اتشال — بقى صفحة كاملة /dashboard/settings.
     التعديل اللي فاضل من الدرج هو مودال اسم المادة، وبيفتح من زرار
     جنب عنوان المادة في StudySections. */
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [newSubjectInput, setNewSubjectInput] = useState("");
  const [showManualLessonModal, setShowManualLessonModal] = useState(false);
  const [manualLessonInput, setManualLessonInput] = useState("");
  const [isAddingManualLesson, setIsAddingManualLesson] = useState(false);
  const [showShopModal, setShowShopModal] = useState(false);
  const [showParentReport, setShowParentReport] = useState(false);
  const [isEmergencyMode, setIsEmergencyMode] = useState(false);
  /* تحدي واحد بس كل يوم — بالتبادل بين تحدي الـ AI والتحدي السريع.
     نبدأ null ونحدد بعد الماونت عشان الـ SSR والكلاينت يتفقوا (التاريخ محلي). */
  const [challengeVariant, setChallengeVariant] = useState<"ai" | "micro" | null>(null);
  useEffect(() => {
    setChallengeVariant(new Date().getDate() % 2 === 0 ? "ai" : "micro");
  }, []);
  /* وضع التركيز بيتقرأ بعد الماونت (مش أثناء الـrender) عشان الـSSR
     والكلاينت يتفقوا على أول رسمة — نفس أسلوب DashboardSection. */
  useEffect(() => {
    try {
      if (localStorage.getItem(FOCUS_MODE_KEY) === "1") setIsEmergencyMode(true);
    } catch {}
  }, []);

  // 5. البومودورو والـ Flashcards
  const [showPomodoro, setShowPomodoro] = useState(false);
  const [pomoTime, setPomoTime] = useState(25 * 60);
  const [isPomoRunning, setIsPomoRunning] = useState(false);
  const [userNote, setUserNote] = useState("");
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);

  // 7. رسالة التهنئة عند إنجاز يوم
  const [celebration, setCelebration] = useState<{ topic: string; xp: number } | null>(null);

  // 8. سجل النشاط اليومي (للرسوم البيانية)
  const [activityLog, setActivityLog] = useState<ActivityLog>({});
  const [analyticsRange, setAnalyticsRange] = useState<"weekly" | "monthly">("weekly");

  /* ًںژ، عجلة ماجيك — عدّاد الكورسات + توزيع المواد (بيانات حقيقية).
     fetchCourses بتجيب study_configs + عدّاد study_days لكل تراك، فبنشتق
     الرقم والـ donut من نفس الرد — ولا جدول جديد ولا endpoint إضافي.
     null = لسه بيتحمّل أو فشل صامت، والواجهة بتعرض آ«—آ» بدل أي رقم وهمي. */
  const [coursesCount, setCoursesCount] = useState<number | null>(null);
  const [subjectBreakdown, setSubjectBreakdown] = useState<
    { name: string; value: number; completed: number }[]
  >([]);
  useEffect(() => {
    if (!authUser) return;
    let cancelled = false;
    void (async () => {
      const res = await fetchCourses(supabase, authUser.id);
      if (cancelled) return;
      if (res.error || !res.data) {
        setCoursesCount(null);
        return;
      }
      const courses = res.data;
      setCoursesCount(courses.length);
      const bySubject = new Map<string, { total: number; done: number }>();
      for (const c of courses) {
        const k = c.subject || "بدون اسم";
        const e = bySubject.get(k) ?? { total: 0, done: 0 };
        e.total += c.totalDays || c.daysCount;
        e.done += c.completedDays;
        bySubject.set(k, e);
      }
      setSubjectBreakdown(
        Array.from(bySubject.entries())
          .map(([name, v]) => ({ name, value: v.total, completed: v.done }))
          .sort((a, b) => b.value - a.value)
          .slice(0, 9),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [authUser, supabase]);

  // 9. تنبيهات تذكير الستريك
  // 🗓️ التفعيل والـ Web Push بقوا في صفحة الإعدادات (/dashboard/settings)
  // — الصفحة دي بتقرا نفس مفاتيح localStorage وبنطبّق هنا في تذكير بسي
  // الحاجات بس (العداد + التنبيه الحقيقي عند الموعد).
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [reminderTime, setReminderTime] = useState("20:00");

  // 10. لوحة المتصدرين
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [leaderboardEntries, setLeaderboardEntries] = useState<LeaderboardEntry[]>([]);
  const [isLoadingLeaderboard, setIsLoadingLeaderboard] = useState(false);

  // 11. ًں‘¤ قايمة التنقل هي مصدر كل الأدوات دلوقتي — الشريط العلوي اتشال
  // في ٨ أغسطس، فمافيش منيوهات منسدلة في الترويسة تحتاج حالة أو refs.

  // 12. فتح الأيام بدري بواسطة XP
  const [earlyUnlockedDays, setEarlyUnlockedDays] = useState<number[]>([]);

  // âڑ”ï¸ڈ تحدي البوس النشط حاليًا
  const [activeBossChapter, setActiveBossChapter] = useState<number | null>(null);

  // ًںڈ… عدد أوسمة تحدي الفصل — بيستخدمه شريط الإنجازات في معلَم "أول تحدي فصل".
  // بنجيب العدد بس (head: true) مش الصفوف، لأن القايمة الكاملة في
  // /dashboard/achievements وهي اللي بتقرا الصفوف بـ fetchBadges.
  const [badgeCount, setBadgeCount] = useState(0);

  // 13. الملخص الأسبوعي التلقائي
  const [showWeeklySummary, setShowWeeklySummary] = useState(false);
  const [weeklySummaryData, setWeeklySummaryData] = useState<{ days: number; minutes: number } | null>(null);

  const [isChangingSubject, setIsChangingSubject] = useState(false);
  const [isAddingPlanStep, setIsAddingPlanStep] = useState(false);

  // 14. ًں‘¤ الشخصية — بتتقرا من profiles.persona وبتغيّر نصوص الواجهة كلها
    const [persona, setPersona] = useState<Persona>(DEFAULT_PERSONA);

    // ًںژ¯ للمساعد الشخصي (Phase 2A): الأهداف المعلقة والمستوى الدراسي — خام،
    // والتحويل لسياق مسؤولية buildPersonalContext تحت.
    const [pendingGoals, setPendingGoals] = useState<PendingGoalRow[]>([]);
    const [studentLevel, setStudentLevel] = useState<string | null>(null);

  // ًں”´ دالة توليد الأيام
  // âڑ ï¸ڈ الشخصية بتتمرّر صريح مش بتتقرا من الحالة: أول نداء بيحصل جوه نفس دالة
  // التحميل اللي بتعمل setPersona، و setState مش فورية — فلو قرينا من الحالة
  // هنا، خريج أو فري لانسر كان هياخد أيام باسم آ«الدرس ١آ» بدل آ«المشروع ١آ».
  const generateDays = (parsedConfig: StudyConfig, forPersona: Persona): StudyDay[] => {
    const uiText = getUiText(parsedConfig.category, forPersona);
    const generatedDays: StudyDay[] = Array.from({ length: parsedConfig.daysCount || 7 }, (_, i) => ({
      day: i + 1,
      title: `${uiText.stepPrefix} ${i + 1}`,
      topic: `${uiText.stepPrefix} ${i + 1}: في ${parsedConfig.subject}`,
      description: `${uiText.taskDescPrefix} ${parsedConfig.subject}.`,
      isCompleted: false,
      xpReward: STUDY_DAY_XP_REWARD,
      learningStyle: "practical",
    }));
    setDays(generatedDays);
    return generatedDays;
  };

  // ًں”´ إدراج أيام الخطة في قاعدة البيانات (Supabase)
  async function insertDaysToDb({
    userId,
    cfgId,
    generatedDays,
  }: {
    userId: string;
    cfgId: string;
    generatedDays: StudyDay[];
  }): Promise<StudyDay[]> {
    const rows = generatedDays.map((d) => ({
      config_id: cfgId,
      user_id: userId,
      day_number: d.day,
      title: d.title,
      topic: d.topic,
      description: d.description,
      is_completed: d.isCompleted,
      xp_reward: d.xpReward,
      learning_style: d.learningStyle,
    }));
    const { data, error } = await supabase.from("study_days").insert(rows).select();
    if (error || !data) {
      console.error("insertDaysToDb failed:", error);
      return generatedDays;
    }
    return data
      .sort((a: { day_number: number }, b: { day_number: number }) => a.day_number - b.day_number)
      .map((row: any) => ({
        id: row.id,
        day: row.day_number,
        title: row.title,
        topic: row.topic,
        description: row.description,
        isCompleted: row.is_completed,
        xpReward: row.xp_reward,
        learningStyle: row.learning_style as LearningStyle,
      }));
  }

  // ًں”´ تحميل بيانات المستخدم من Supabase عند بداية التشغيل
  useEffect(() => {
    if (hasLoadedRef.current) return;
    hasLoadedRef.current = true;

    async function loadData(): Promise<void> {
      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();
        if (authError) throw authError;

        let currentUser = user;

        if (!currentUser) {
          const {
            data: { session },
            error: sessionError,
          } = await supabase.auth.getSession();
          if (sessionError) throw sessionError;

          if (session?.user) {
            currentUser = session.user;
          } else {
            const { data: anonData, error: anonError } = await supabase.auth.signInAnonymously();
            if (anonError || !anonData.user) {
              console.error("Failed to create guest session:", anonError);
              setLoadError("تعذر إنشاء جلسة زائر. حاول تحدّث الصفحة.");
              return;
            }
            currentUser = anonData.user;
          }
        }
        setAuthUser(currentUser);
        setIsGuestUser(!!currentUser.is_anonymous);

        const { data: profileData, error: profileError } = await supabase.from("profiles").select("*").eq("id", currentUser.id).maybeSingle();
        if (profileError) throw profileError;

        let profile = profileData;

        if (!profile) {
          const { data: newProfile, error: newProfileError } = await supabase
            .from("profiles")
            .insert({ id: currentUser.id, xp: 0, streak: 1, theme: "amber" })
            .select()
            .maybeSingle();
          if (newProfileError) throw newProfileError;
          if (!newProfile) throw new Error("Profile could not be initialized");
          profile = newProfile;
          // ًںھ™ Phase 4.0 — مكافأة التسجيل +20 (مرة/عمر عبر trigger + fallback idempotent).
          // الـ trigger trg_signup_bonus يمنحها server-side عند insert، وهذا fallback يغطي
          // حسابات قديمة قبل الـ trigger أو لو الـ trigger لم يُشغل بعد.
          if (profile) {
            void awardCoins(supabase, "signup_bonus").catch(() => {});
          }
        }

        // ًں‘¤ الشخصية بتحدد نصوص الواجهة (وحدة التقدم، اسم النقاط، نبرة الزراير).
        // بتتختار في اللاندينج وبتتحفظ في /assessment.
        // المتغير المحلي ده هو اللي بيتمرّر لـ generateDays تحت — الحالة نفسها
        // مش بتبقى جاهزة قبل نهاية الدالة دي.
        const loadedPersona: Persona = isPersona(profile?.persona) ? profile.persona : DEFAULT_PERSONA;
                setPersona(loadedPersona);
                // المستوى الدراسي (للطالب عليه) — بيفضل null لغيرهم، والمساعد بيلفه بسهولة.
                setStudentLevel((profile?.student_level as string) ?? null);

        if (profile) {
          setXp(profile.xp || 0);
          setTheme((profile.theme as ThemeColor) || "amber");

          /* 🔥 السلسلة بقت سيرفر-أوثوريتاتيف: بتزيد من `_streak_apply` جوه
             `complete_study_day` لما مرحلة مذاكرة تخلص فعلاً — مش لما الصفحة
             تفتح. الكلاينت ممنوع يكتب `streak`/`last_study_day` (trigger
             `protect_profiles_streak`)، وبنقرا الرقم زي ما هو من البروفايل.

             كوينز `daily_login` بقت من `FoundationRewardsBootstrap`،
             و`streak_day`/`perfect_week` بقوا من السيرفر جوه نفس الـ RPC. */
          setStreak(profile.streak || 1);
        }

        // ًں“ڑ التراك المفتوح: صفحة الكورسات بتكتب اختيارك في
        // profiles.active_config_id، وإحنا بنقراه من البروفايل اللي محمّل فوق
        // خلاص (select *) — فمافيش استعلام زيادة.
        //
        // الاختيار في الحساب مش على الجهاز: تختار من اللابتوب تلاقيه مفتوح
        // على الموبايل. ولو العمود لسه مش موجود (الـ SQL ما اتشغّلش)، القيمة
        // بتطلع undefined والداشبورد تفتح أحدث تراك — نفس السلوك الأصلي.
        const savedConfigId: string | null = profile?.active_config_id ?? null;

        let existingConfig: Record<string, any> | null = null;

        if (savedConfigId) {
          const { data: chosen, error: chosenError } = await supabase
            .from("study_configs")
            .select("*")
            .eq("user_id", currentUser.id)
            .eq("id", savedConfigId)
            .maybeSingle();
          if (chosenError) throw chosenError;

          // لو مش موجود مابنصفّرش العمود هنا: الـ FK (on delete set null)
          // بيعمل ده لوحده وقت الحذف. الحالة الوحيدة اللي نوصل لها هنا هي
          // سباق بين تابين، وأحدث تراك حل مقبول لها.
          if (chosen) existingConfig = chosen;
        }

        if (!existingConfig) {
          // 🗄️ مكتبة مساحة العمل (درس الظل) مش خطة — نجمّع نтийن ونفلتر محليًا
          //    (فلترة JS مش SQL: العمود/القيمة ثابتة في الكود ومفيش استعلام بيفشل).
          const { data: newestBatch, error: newestBatchError } = await supabase
            .from("study_configs")
            .select("*")
            .eq("user_id", currentUser.id)
            .order("created_at", { ascending: false })
            .limit(20);
          if (newestBatchError) throw newestBatchError;

          existingConfig =
            (newestBatch ?? []).find(
              (row: Record<string, any>) => !isWorkspaceLibraryCategory(row?.category),
            ) ?? null;
        }

        let activeConfig: StudyConfig;
        let activeConfigId: string;

        if (existingConfig) {
          activeConfig = {
            subject: existingConfig.subject,
            category: existingConfig.category as CategoryType,
            subCategory: existingConfig.sub_category || undefined,
            daysCount: existingConfig.days_count,
          };
          activeConfigId = existingConfig.id;

          const { data: existingDays, error: existingDaysError } = await supabase
            .from("study_days")
            .select("*")
            .eq("config_id", existingConfig.id)
            .order("day_number", { ascending: true });
          if (existingDaysError) throw existingDaysError;

          if (existingDays && existingDays.length > 0) {
            setDays(
              existingDays.map((row: any) => ({
                id: row.id,
                day: row.day_number,
                title: row.title,
                topic: row.topic,
                description: row.description,
                isCompleted: row.is_completed,
                xpReward: row.xp_reward,
                learningStyle: row.learning_style as LearningStyle,
              }))
            );
          } else {
            const generated = generateDays(activeConfig, loadedPersona);
            const savedDays = await insertDaysToDb({ userId: currentUser.id, cfgId: activeConfigId, generatedDays: generated });
            setDays(savedDays);
          }
        } else {
          /* الزائر (جلسة مجهولة) بياخد تراك استكشاف افتراضي عشان يشوف
             الداشبورد كامل ويجرب بحرية — بدل ما نقفله على كارت «اعمل خطة».
             الحساب الحقيقي من غير خطة بيفضل يشوف الكارت الاختياري. */
          if (currentUser.is_anonymous) {
            const { data: guestCfg, error: guestCfgErr } = await supabase
              .from("study_configs")
              .insert({
                user_id: currentUser.id,
                subject: "استكشاف المنصة",
                category: "تعلم مهارة",
                days_count: 7,
                focus_topics: [],
                curriculum_version: 1,
              })
              .select()
              .single();
            if (guestCfgErr || !guestCfg) {
              console.error("guest exploration config failed:", guestCfgErr);
              setNeedsPlan(true);
              return;
            }
            existingConfig = guestCfg;
            activeConfig = {
              subject: guestCfg.subject,
              category: guestCfg.category as CategoryType,
              subCategory: guestCfg.sub_category || undefined,
              daysCount: guestCfg.days_count,
            };
            activeConfigId = guestCfg.id;
            const generated = generateDays(activeConfig, loadedPersona);
            const savedDays = await insertDaysToDb({ userId: currentUser.id, cfgId: activeConfigId, generatedDays: generated });
            setDays(savedDays);
          } else {
            setNeedsPlan(true);
            return;
          }
        }

        setConfig(activeConfig);
        setConfigId(activeConfigId);
        setNewSubjectInput(activeConfig.subject);

        const { data: activityRows } = await supabase.from("activity_log").select("*").eq("user_id", currentUser.id);
                if (activityRows) {
                          const logMap: ActivityLog = {};
                          activityRows.forEach((row: any) => {
                            logMap[row.activity_date] = { focusMinutes: row.focus_minutes, tasksCompleted: row.tasks_completed };
                          });
                          setActivityLog(logMap);
                        }

                        // ًںژ¯ الأهداف غير المكتملة بتروح للمساعد الشخصي (تعداد + استعجال).
                        // نفس أعمدة fetchGoals في lib/pages-data.ts — والصفوف خام عشان
                        // buildPersonalContext هي اللي بتحسب الـ urgency بموعدها النهائي.
                        const { data: goalRows, error: goalsError } = await supabase
                          .from("planner_goals")
                          .select("title, due_date, priority, is_done")
                          .eq("user_id", currentUser.id)
                          .eq("is_done", false);
                        if (goalsError) {
                          // جدول planner_goals مش متشغّل (db/pages.sql) → كارت الأهداف يختفي بهدوء.
                          console.warn("تعذر جلب أهداف المخطط (شغّل db/pages.sql):", goalsError.message);
                        } else if (goalRows) {
                          setPendingGoals(goalRows as PendingGoalRow[]);
                        }

        // ًںڈ… عدد الأوسمة. بيفشل بهدوء عن قصد: جدول badges جاي من
        // db/pages.sql، ولو الملف ده لسه ما اتشغّلش في Supabase الداشبورد
        // كلها ما تقعش — الشريط بيعرض معلَم "أول تحدي فصل" مقفول وخلاص.
        const { count: badgeRows, error: badgeError } = await supabase
          .from("badges")
          .select("*", { count: "exact", head: true })
          .eq("user_id", currentUser.id);
        if (badgeError) console.warn("تعذّر جلب عدد الأوسمة (شغّل db/pages.sql):", badgeError.message);
        else setBadgeCount(badgeRows ?? 0);

        const savedProgress = localStorage.getItem("study_progress");
        if (savedProgress) {
          try {
            const { flashcards: savedCards } = JSON.parse(savedProgress);
            if (savedCards) setFlashcards(savedCards);
          } catch {
            /* ignore */
          }
        }

        const savedNotifPref = localStorage.getItem("study_notif_prefs");
        if (savedNotifPref) {
          try {
            const { enabled, time } = JSON.parse(savedNotifPref);
            setReminderTime(time || "20:00");
            if (enabled && typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
              setNotificationsEnabled(true);
            }
          } catch {
            /* ignore */
          }
        }
      } catch (err) {
        console.error("loadData failed:", err);
        setLoadError("حصل خطأ غير متوقع أثناء تحميل بياناتك. افتح Console (F12) لمزيد من التفاصيل.");
      } finally {
        setIsInitialized(true);
      }
    }

    loadData();
  }, []);

  // Phase B: XP محمي — لا تحديث مباشر لـ profiles.xp (يمر عبر increment_xp RPC فقط)
  // Phase P0: السلسلة كمان بقت سيرفر-أوثوريتاتيف — الكلاينت بيحفظ theme بس.
  // أي محاولة لكتابة streak/last_study_day بترفض من trigger protect_profiles_streak.
  useEffect(() => {
    if (isInitialized && authUser) {
      supabase.from("profiles").update({ theme }).eq("id", authUser.id).then();
    }
  }, [theme, isInitialized, authUser]);

  // ًں”´ حفظ الفلاش كاردز محلياً
  useEffect(() => {
    if (isInitialized) {
      localStorage.setItem("study_progress", JSON.stringify({ flashcards }));
    }
  }, [flashcards, isInitialized]);

  // ًں”´ حفظ تفضيلات التنبيهات
  useEffect(() => {
    if (isInitialized) {
      localStorage.setItem("study_notif_prefs", JSON.stringify({ enabled: notificationsEnabled, time: reminderTime }));
    }
  }, [notificationsEnabled, reminderTime, isInitialized]);

  // ✅ الأيام المفتوحة بدري بقت من study_day_unlocks — مفيش localStorage.
  useEffect(() => {
    if (!authUser || !configId || days.length === 0) return;

    const dayIds = days
      .map((day) => day.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    if (dayIds.length === 0) return;

    let alive = true;

    (async () => {
      const result = await fetchUnlockedDayIds(supabase, authUser.id, dayIds);
      if (!alive || result.error) return;

      const unlockedIds = new Set(result.data);
      setEarlyUnlockedDays(
        days
          .filter((day) => day.id && unlockedIds.has(day.id))
          .map((day) => day.day)
      );
    })();

    return () => {
      alive = false;
    };
  }, [authUser, configId, days, supabase]);

  // ✅ ملخص أسبوعي تلقائي
  useEffect(() => {
    if (!isInitialized) return;
    const now = new Date();
    const dayOfWeek = now.getDay();
    const sunday = new Date(now);
    sunday.setDate(now.getDate() - dayOfWeek);
    const weekKey = sunday.toISOString().slice(0, 10);
    const lastShown = localStorage.getItem("last_weekly_summary_shown");
    if (lastShown === weekKey) return;

    let totalMinutes = 0;
    let activeDaysCount = 0;
    for (let i = 0; i < 7; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const entry = activityLog[key];
      if (entry) {
        totalMinutes += entry.focusMinutes;
        if (entry.focusMinutes > 0 || entry.tasksCompleted > 0) activeDaysCount++;
      }
    }
    if (totalMinutes > 0 || activeDaysCount > 0) {
      setWeeklySummaryData({ days: activeDaysCount, minutes: totalMinutes });
      setShowWeeklySummary(true);
    }
    localStorage.setItem("last_weekly_summary_shown", weekKey);
  }, [isInitialized, activityLog]);

  // ✅ جلب لوحة متصدرين حقيقية من قاعدة البيانات
  // ⚠️ P0: لازم `public_profiles` مش `profiles`. من `db/2026-11-security-rls-hardening.sql`
  //    سياسة profiles بقت «صاحب الصف بس»، فالقراءة المباشرة كانت بترجّع صفّك
  //    لوحده واللوحة تبان فاضية. الـview بياخد نفس الأعمدة العامة (بدون email)
  //    ونفس اللي `/community` بتستخدمه.
  useEffect(() => {
    if (!showLeaderboard) return;
    setIsLoadingLeaderboard(true);
    supabase
      .from("public_profiles")
      .select("id, xp, streak, display_name")
      .order("xp", { ascending: false })
      .limit(10)
      .then(({ data, error }) => {
        if (!error && data) {
          const entries: LeaderboardEntry[] = data.map((row: {
            id: string;
            xp: number | null;
            streak: number | null;
            display_name: string | null;
          }) => ({
            id: row.id,
            name:
              row.id === authUser?.id
                ? "أنت"
                : row.display_name?.trim() || `لاعب #${String(row.id).slice(0, 4)}`,
            xp: row.xp || 0,
            streak: row.streak || 0,
            isYou: row.id === authUser?.id,
          }));
          if (authUser && !entries.some((e) => e.isYou)) {
            entries.push({ id: authUser.id, name: "أنت", xp, streak, isYou: true });
          }
          entries.sort((a, b) => b.xp - a.xp);
          setLeaderboardEntries(entries);
        }
        setIsLoadingLeaderboard(false);
      });
  }, [showLeaderboard]);

  // ًں”” مراقبة موعد التذكير كل دقيقة
  useEffect(() => {
    if (!notificationsEnabled) return;
    const checkReminder = () => {
      if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return;
      const now = new Date();
      const currentHM = `${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;
      const todayKey = now.toISOString().slice(0, 10);
      const lastNotified = localStorage.getItem("last_reminder_date");
      const todayEntry = activityLog[todayKey];
      const hasActivityToday = !!todayEntry && (todayEntry.tasksCompleted > 0 || todayEntry.focusMinutes > 0);

      if (currentHM === reminderTime && lastNotified !== todayKey && !hasActivityToday) {
        new Notification("ًں”¥ حافظ على سلسلتك!", {
          body: `لسه ما ذاكرتش النهارده... خلي سلسلة الـ ${streak} يوم ماتنكسرش!`,
          icon: "/favicon.ico",
        });
        localStorage.setItem("last_reminder_date", todayKey);
      }
    };
    checkReminder();
    const interval = setInterval(checkReminder, 60 * 1000);
    return () => clearInterval(interval);
  }, [notificationsEnabled, reminderTime, activityLog, streak]);

  /** المساعد الموحد الوحيد — الداشبورد يفتح /chat مع سياق الدرس (user decision). */
  const openUnifiedChat = (day?: StudyDay | null, subject?: string) => {
    const params = new URLSearchParams();
    if (configId) params.set("configId", configId);
    if (day && Number.isInteger(day.day)) params.set("lessonDay", String(day.day));
    const subjectName = subject || config?.subject || "";
    if (subjectName) params.set("subject", subjectName);
    if (day?.topic) params.set("lesson", day.topic);
    if (day?.title) params.set("title", day.title);
    const desc = (day as (StudyDay & { description?: unknown }) | null | undefined)?.description;
    if (typeof desc === "string" && desc.trim()) params.set("content", desc.slice(0, 4000));
    const qs = params.toString();
    router.push(qs ? `/chat?${qs}` : "/chat");
  };

  const handleOpenAiAssistant = () => {
    const current = days.find((d) => d.day === currentDayNumber) || days[0];
    openUnifiedChat(current ?? null);
  };

  /* ⏯️ «كمل من حيث وقفت» — أقصر طريق للدرس الحالي في الخطة:
     درس كامل لو متاح، وإلا الشات الموحد بسياق الخطوة، ولو مفيش خطة
     أصلاً يروح للمواد يبدأ منها. */
  const handleContinueWhereLeft = () => {
    const current = days.find((d) => d.day === currentDayNumber) || days[0];
    if (current?.id && !String(current.id).startsWith("primary-")) {
      router.push(`/lesson/${current.id}`);
    } else if (current) {
      openUnifiedChat(current);
    } else {
      router.push("/dashboard/hub?g=learning&t=courses");
    }
  };

  /* ًں“‘ كل بند آ«مودالآ» في القايمة الجانبية بيوصل هنا.
     âڑ ï¸ڈ الطوارئ مفتاح مش مودال: من القايمة بيتقلب، وبييجي إجباري `true` لما
     المستخدم يدوس عليه وهو في صفحة فرعية (شوف استهلاك النية تحت) — عشان
     آ«شغّل الطوارئآ» ماتتحولش لـ آ«اقفلهآ» بسبب تنقّل بينهم. */
  const handleNavSignal = (signal: NavSignal, opts?: { force?: boolean }) => {
    switch (signal) {
      case "emergency": {
        /* وضع التركيز — بنحفظ الاختيار عشان يفضل شغّال بعد التحديث. */
        const nextFocus = opts?.force ? true : !isEmergencyMode;
        setIsEmergencyMode(nextFocus);
        try {
          localStorage.setItem(FOCUS_MODE_KEY, nextFocus ? "1" : "0");
        } catch {}
        break;
      }
      case "parentReport":
        setShowParentReport(true);
        break;
      case "leaderboard":
        setShowLeaderboard(true);
        break;
      case "xpShop":
        setShowShopModal(true);
        break;
      case "ai":
        /* توحيد مداخل المساعد: الإشارة دي بتفتح الشات الموحد بسياق الخطة
           الحالية — نفس اللي الزر العايم بيعمله بالظبط. */
        handleOpenAiAssistant();
        break;
      case "tour":
        // 🧭 الجولة التعريفية عايشة في الـ root layout — الحدث بس هو اللي بيشغّلها
        window.dispatchEvent(new CustomEvent("magic-tour:start"));
        break;
      case "palette":
        // 🔍 بحث سريع — من صفحة فرعية: النية بتتنفذ هنا بعد الوصول للداشبورد
        window.dispatchEvent(new CustomEvent("magic-palette:open"));
        break;
    }
  };

  /* ًں“‘ النية المحفوظة: بند القايمة اللي مالوش صفحة (مودال أو قسم) بيتضغط
     من صفحة فرعية، فبيكتب نيته في sessionStorage وينقل هنا. الإفكت ده هو
     اللي بينفّذها — من غيره الضغط كان بينقل للداشبورد وبس.
     بيستنى `authUser` لأن مودالات زي التقرير والمتصدرين مالهاش معنى قبل
     ما البيانات تحمّل. */
  const intentDoneRef = useRef(false);
  useEffect(() => {
    if (!authUser || intentDoneRef.current) return;
    intentDoneRef.current = true;

    const intent = takeNavIntent();
    if (!intent) return;

    if (intent.kind === "modal") {
      handleNavSignal(intent.target, { force: true });
      return;
    }
    // القسم لازم يكون اتركّب قبل ما نسكرول له
    // Phase 4: Analytics is now inside <details id="analytics"> collapsed by default
    // — if intent targets analytics, open the disclosure first so content is visible.
    requestAnimationFrame(() => {
      if (intent.target === "analytics") {
        const details = document.getElementById("analytics") as HTMLDetailsElement | null;
        if (details && details.tagName.toLowerCase() === "details") details.open = true;
      }
      document.getElementById(intent.target)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [authUser]);

  const logActivity = (delta: { focusMinutes?: number; tasksCompleted?: number }) => {
    const todayKey = new Date().toISOString().slice(0, 10);
    setActivityLog((prev) => {
      const existing = prev[todayKey] || { focusMinutes: 0, tasksCompleted: 0 };
      const updated = {
        focusMinutes: Math.max(0, existing.focusMinutes + (delta.focusMinutes || 0)),
        tasksCompleted: Math.max(0, existing.tasksCompleted + (delta.tasksCompleted || 0)),
      };
      return { ...prev, [todayKey]: updated };
    });
  };

  // ًں”´ تحديث الخطوة الحالية
  useEffect(() => {
    if (days.length > 0) {
      const lastCompletedIndex = days.filter((d) => d.isCompleted).length;
      setCurrentDayNumber(Math.min(lastCompletedIndex + 1, days.length));
    }
  }, [days]);

  // ًں”´ منطق مؤقت البومودورو
  useEffect(() => {
    let timer: ReturnType<typeof setInterval>;
    if (isPomoRunning && pomoTime > 0) {
      timer = setInterval(() => setPomoTime((prev) => prev - 1), 1000);
    } else if (pomoTime === 0) {
      setIsPomoRunning(false);
      logActivity({ focusMinutes: 25 });
      alert("ًںژ‰ انتهت الجلسة! خذ استراحة لمدة 5 دقائق.");
    }
    return () => clearInterval(timer);
  }, [isPomoRunning, pomoTime]);

  const handleSubjectChange = async () => {
    if (!newSubjectInput.trim() || !config || !configId || !authUser || isChangingSubject) return;
    setIsChangingSubject(true);

    const newConfig: StudyConfig = { ...config, subject: newSubjectInput.trim() };

    const { error: updateError } = await supabase.from("study_configs").update({ subject: newConfig.subject }).eq("id", configId);

    if (updateError) {
      alert("âڑ ï¸ڈ حصل خطأ أثناء حفظ اسم المادة، حاول تاني.");
      setIsChangingSubject(false);
      return;
    }

    const { error: deleteError } = await supabase.from("study_days").delete().eq("config_id", configId);
    if (deleteError) {
      console.error("Failed to delete old days:", deleteError);
      alert("âڑ ï¸ڈ حصل خطأ أثناء مسح أيام المادة القديمة، حاول تاني.");
      setIsChangingSubject(false);
      return;
    }

    const generated = generateDays(newConfig, persona);
    const savedDays = await insertDaysToDb({ userId: authUser.id, cfgId: configId, generatedDays: generated });

    if (savedDays.length > 0 && !savedDays[0].id) {
      alert("âڑ ï¸ڈ اتغيّر اسم المادة، لكن حصل خطأ أثناء حفظ أيامها الجديدة. افتح Console (F12) وابعت الخطأ اللي فيه.");
    }

    setConfig(newConfig);
    setDays(savedDays);
    localStorage.setItem("study_config", JSON.stringify(newConfig));
    setShowSubjectModal(false);
    setIsChangingSubject(false);
  };

  const changeLessonStyle = (dayNum: number, newStyle: LearningStyle) => {
    setDays((prev) => prev.map((d) => (d.day === dayNum ? { ...d, learningStyle: newStyle } : d)));
  };

  const addPlanStep = async () => {
    if (!authUser || !configId || !config || isAddingPlanStep) return;
    setIsAddingPlanStep(true);
    try {
      const nextDay = Math.max(0, ...days.map((day) => day.day)) + 1;
      const response = await fetch("/api/generate-plan/add-day", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: config.subject,
          learningStyle: days.at(-1)?.learningStyle || "practical",
          previousTopics: days.slice(-12).map((day) => day.topic).join(" | "),
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success || !payload.data) throw new Error(payload?.error || "تعذر إضافة الخطوة.");

      const newDay: StudyDay = {
        day: nextDay,
        title: payload.data.title,
        topic: payload.data.topic,
        description: payload.data.description,
        isCompleted: false,
        xpReward: STUDY_DAY_XP_REWARD,
        learningStyle: days.at(-1)?.learningStyle || "practical",
      };
      const { data, error } = await supabase.from("study_days").insert({
        config_id: configId, user_id: authUser.id, day_number: newDay.day, title: newDay.title,
        topic: newDay.topic, description: newDay.description, is_completed: false,
        xp_reward: newDay.xpReward, learning_style: newDay.learningStyle,
      }).select().single();
      if (error || !data) throw error || new Error("تعذر حفظ الخطوة.");

      const savedDay = { ...newDay, id: data.id };
      const newDays = [...days, savedDay];
      setDays(newDays);
      const nextConfig = { ...config, daysCount: newDays.length };
      setConfig(nextConfig);
      await supabase.from("study_configs").update({ days_count: newDays.length }).eq("id", configId);
    } catch (error) {
      console.error("addPlanStep failed:", error);
      alert(error instanceof Error ? error.message : "تعذر إضافة الخطوة. حاول مرة أخرى.");
    } finally {
      setIsAddingPlanStep(false);
    }
  };

  const addManualPlanStep = async () => {
    const topic = manualLessonInput.trim().slice(0, 220);
    if (!authUser || !configId || !config || !topic || isAddingManualLesson) return;
    setIsAddingManualLesson(true);
    try {
      const nextDay = Math.max(0, ...days.map((day) => day.day)) + 1;
      const newDay: StudyDay = {
        day: nextDay,
        title: topic,
        topic,
        description: "درس أضفته بنفسك من منهجك.",
        isCompleted: false,
        xpReward: STUDY_DAY_XP_REWARD,
        learningStyle: "practical",
      };
      const { data, error } = await supabase
        .from("study_days")
        .insert({
          config_id: configId,
          user_id: authUser.id,
          day_number: newDay.day,
          title: newDay.title,
          topic: newDay.topic,
          description: newDay.description,
          is_completed: false,
          xp_reward: newDay.xpReward,
          learning_style: newDay.learningStyle,
        })
        .select()
        .single();
      if (error || !data) throw error || new Error("تعذر حفظ الدرس.");

      const savedDay = { ...newDay, id: data.id };
      const newDays = [...days, savedDay];
      setDays(newDays);
      setConfig({ ...config, daysCount: newDays.length });
      await supabase.from("study_configs").update({ days_count: newDays.length }).eq("id", configId);
      setManualLessonInput("");
      setShowManualLessonModal(false);
    } catch (error) {
      console.error("addManualPlanStep failed:", error);
      alert(error instanceof Error ? error.message : "تعذر إضافة الدرس. حاول مرة أخرى.");
    } finally {
      setIsAddingManualLesson(false);
    }
  };

  const toggleDayCompletion = (dayNumber: number) => {
    if (dayNumber > currentDayNumber && !earlyUnlockedDays.includes(dayNumber)) return;

    const target = days.find((d) => d.day === dayNumber);
    if (!target) return;
    const nextState = !target.isCompleted;

    // Phase C: لا رجوع للـ XP عند إلغاء الإكمال — XP غير قابل للسحب بعد المنح
    // الإكمال فقط يمر عبر complete_study_day (server-validated + idempotent)
    if (!nextState) {
      setDays((prev) => prev.map((d) => (d.day === dayNumber ? { ...d, isCompleted: false } : d)));
      logActivity({ tasksCompleted: -1 });
      return;
    }

    // تفاؤلي: حدّث الواجهة فوراً ثم أكد عبر السيرفر
    setDays((prev) => prev.map((d) => (d.day === dayNumber ? { ...d, isCompleted: true } : d)));
    setCelebration({ topic: target.topic, xp: target.xpReward });
    logActivity({ tasksCompleted: 1 });

    if (!target.id) {
      // يوم محلي لم يُحفظ بعد في DB — fallback محلي فقط
      setXp((prev) => prev + target.xpReward);
      return;
    }

    supabase
      .rpc("complete_study_day", { p_day_id: target.id })
      .then(({ data, error }) => {
        if (error) {
          console.warn("complete_study_day failed:", error.message);
          // تراجع تفاؤلي
          setDays((prev) => prev.map((d) => (d.day === dayNumber ? { ...d, isCompleted: false } : d)));
          return;
        }
        const row = Array.isArray(data) ? data[0] : data;
        if (row) {
          if (row.xp_awarded > 0) setXp((prev) => prev + row.xp_awarded);
          // الكوينز تُقرأ من coin_balance عبر الهوك الحالي — لا حاجة لتحديث يدوي
        }
        /* 🔥 السلسلة بتتحدّث على السيرفر جوه نفس الاستدعاء. النداء ده
           بيقرا الرقم الجديد بس (idempotent) — عشان العدّاد يتحرك في نفس
           اللحظة بدل ما يستنى refresh. لو الـRPC لسه مش متطبّقة، بنسيب
           الحالة كما هي من غير أي كسر. */
        void supabase
          .rpc("touch_streak")
          .then(({ data: streakData, error: streakError }) => {
            if (streakError) return;
            const streakRow = Array.isArray(streakData) ? streakData[0] : streakData;
            if (streakRow && typeof streakRow.streak === "number") setStreak(streakRow.streak);
          });
      });
  };

  useEffect(() => {
    if (celebration) {
      const timer = setTimeout(() => setCelebration(null), 3800);
      return () => clearTimeout(timer);
    }
  }, [celebration]);

  const handleShareReport = async () => {
    const text = `ًں“ٹ تقريري في ${config?.subject || "خطتي"}\nالمستوى: L${level}\nالنقاط: ${xp} XP\nالمهام المنجزة: ${completedCount} من ${days.length}\nالسلسلة: ًں”¥ ${streak} يوم`;
    if (typeof navigator !== "undefined" && (navigator as any).share) {
      try {
        await (navigator as any).share({ text });
      } catch {
        /* المستخدم لغى المشاركة - تجاهل */
      }
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(text);
        alert("تم نسخ التقرير! الصقه في أي مكان للمشاركة ًں“‹");
      } catch {
        alert(text);
      }
    } else {
      alert(text);
    }
  };

  const handleGenerateFlashcards = () => {
    if (!userNote.trim()) return;
    const newCards: Flashcard[] = userNote
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => ({ id: crypto.randomUUID(), text: line, status: "new" }));
    setFlashcards([...newCards, ...flashcards]);
    setUserNote("");
  };

  const updateCardStatus = (id: string, status: "known" | "review") => {
    setFlashcards((prev) => prev.map((card) => (card.id === id ? { ...card, status } : card)));
  };

  // ًں–چï¸ڈ ألوان الثيم بقت في theme-helpers.ts كمصدر واحد. كانت متعرّفة هنا
  // بقيم مختلفة شوية عن اللي في الملف، فكانت باليتّين بيفرقوا عن بعض.
  const themeStyles = THEME_STYLES[theme];

  // ✅ حالة "لسه بيحمّل"
  if (!isInitialized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-paper" dir="rtl">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-2 border-rule border-t-redpen rounded-full animate-spin mx-auto" />
          <p className="tag justify-center">بيحمّل بياناتك</p>
        </div>
      </div>
    );
  }

  // ✅ حالة "البروفايل جاهز من غير خطة" — اختيارية، مش تحويل إجباري
  if (needsPlan) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-paper px-4" dir="rtl">
        <div className="sheet-card sheet-card-live p-6 max-w-sm w-full space-y-3 text-center">
          <p className="eyebrow eyebrow-flush">خطتك</p>
          <h1 className="h3">مفيش خطة مذاكرة لسه</h1>
          <p className="text-xs text-ink-soft leading-relaxed">
            بروفايلك محفوظ وجاهز — ابنِ خطتك في أي وقت يناسبك.
          </p>
          <Link href="/onboarding?step=assess" className="btn btn-marker btn-block text-sm">
            ابنِ خطتك دلوقتي
          </Link>
          {/* 🔓 بدل شاشة زرار واحد — الطالب يقدر يستكشف من غير خطة */}
          <Link href="/dashboard/hub" className="btn btn-quiet btn-block text-sm">
            استكشف المركز التعليمي الموحد الأول
          </Link>
          <Link href="/dashboard/workspace" className="btn btn-quiet btn-block text-sm">
            أو ارفع مصادرك في مركز المصادر
          </Link>
        </div>
      </div>
    );
  }

  // ✅ حالة الخطأ
  if (loadError || !config) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-paper px-4" dir="rtl">
        <div className="sheet-card sheet-card-live p-6 max-w-sm w-full space-y-3">
          <p className="eyebrow eyebrow-flush">خطأ</p>
          <h1 className="h3">ما قدرناش نحمّل بياناتك</h1>
          <p className="text-xs text-ink-soft leading-relaxed">
            {loadError || "افتح Console (F12) وابعتلي رسالة الخطأ."}
          </p>
          <button onClick={() => window.location.reload()} className="btn btn-marker btn-block text-sm">
            حمّل الصفحة تاني
          </button>
        </div>
      </div>
    );
  }

  // ًں‘¤ بيانات العرض. كارت الحساب في القايمة الجانبية بيشتقّها بنفسه من نفس
  // الدالة، فالاسم اللي في الترحيب هو نفس الاسم اللي في الكارت — مصدر واحد.
  const displayName = railAccountFromUser(authUser)?.displayName ?? "مستخدم";

  // �گ�گ�گ سياق المساعد الشخصي الحقيقي — نفس حالة هذه الصفحة بالضبط (Phase 2A) �گ�گ�گ
  // أي رقم بيوصل للمساعد مصدره حالة الداشبورد دي: profile/study_days/activity/
  // planner_goals — ومفيش أي رقم ملفَّق. لو مفيش خطة أو نشاط، السياق بيسقط
  // الأقسام الفاضية مش بيعرض أرقام وهمية.
  const personalAssistantContext = buildPersonalContext({
    userName: displayName,
    role: persona,
    studentLevel,
    subject: config?.subject ?? null,
    streak,
    xp,
    days,
    pendingGoals,
    activityLog,
  });

  const uiText = getUiText(config.category, persona);
  const completedCount = days.filter((d) => d.isCompleted).length;
  const overallProgress = days.length > 0 ? Math.round((completedCount / days.length) * 100) : 0;

  // سطر تحت الاسم في الترويسة: مكانك في الخطة.
  // âڑ ï¸ڈ الفاصل كلمة "من" مش شرطة مايلة، والأرقام عربية-هندية —
  // شظية زي "3 / 14" جوه RTL المتصفح بيقلبها فتطلع "14 / 3". الحل
  // المعتاد كلاس .ltr-num، بس ده prop نصي مش JSX فمافيش مكان لـ span،
  // فالكلمات العربية هي اللي بتعزل الأرقام هنا.
  const headerSubtitle =
    days.length > 0
      ? `${uiText.stepPrefix} ${currentDayNumber.toLocaleString("ar-EG")} من ${days.length.toLocaleString("ar-EG")} في ${config.subject}`
      : `خطتك في ${config.subject} جاهزة تبدأ`;

  const chapters = Array.from({ length: Math.ceil(days.length / CHAPTER_SIZE) }, (_, i) => {
    const chapterDays = days.slice(i * CHAPTER_SIZE, i * CHAPTER_SIZE + CHAPTER_SIZE);
    return {
      chapterNumber: i + 1,
      isComplete: chapterDays.length > 0 && chapterDays.every((d) => d.isCompleted),
      topics: chapterDays.map((d) => d.topic),
    };
  });

  // ✅ بناء قائمة مهام اليوم لكارت "ماجيك" (AI Study Coach)
  const currentTaskForCoach = days.find((d) => d.day === currentDayNumber);
  const reviewFlashcardsCount = flashcards.filter((c) => c.status === "review").length;

  const nextLockedDay = currentDayNumber + 1;
  const canUnlockNextDayEarly = nextLockedDay <= days.length && !earlyUnlockedDays.includes(nextLockedDay);

  const handleUnlockNextDayEarly = async () => {
    if (!canUnlockNextDayEarly) return;
    if (xp < 150) {
      alert("عذراً، محتاج 150 XP على الأقل عشان تفتح اليوم ده بدري! 😅");
      return;
    }

    const targetDay = days.find((day) => day.day === nextLockedDay);
    if (!targetDay?.id) {
      alert("اليوم ده لسه ما اتحفظش في الخطة. افتح الداشبورد تاني وحاول.");
      return;
    }
    if (unlockingDayRef.current) return;

    unlockingDayRef.current = true;
    try {
      const result = await unlockStudyDay(targetDay.id);
      if (!result.ok) {
        alert(result.error);
        return;
      }

      setXp(result.xpRemaining);
      setEarlyUnlockedDays((prev) =>
        prev.includes(nextLockedDay) ? prev : [...prev, nextLockedDay]
      );
      alert(`تم فتح ${uiText.stepPrefix} ${nextLockedDay} بدري! 🎉 تقدر دلوقتي تشوفه وتفتحه.`);
      setShowShopModal(false);
    } catch (error) {
      console.error("unlockStudyDay failed:", error);
      alert("مقدرناش نفتح الدرس دلوقتي. حاول تاني.");
    } finally {
      unlockingDayRef.current = false;
    }
  };

  const nextBestAction: NextBestActionItem | null = (() => {
    if (isEmergencyMode && currentTaskForCoach && !currentTaskForCoach.isCompleted) {
      return {
        key: "emergency",
        eyebrow: "وضع التركيز",
        title: `كمّل ${uiText.stepPrefix} ${currentDayNumber.toLocaleString("ar-EG")}: ${currentTaskForCoach.topic}`,
        description: "الخطة شغّالة — خطوة النهارده أهم من أي إحصائية.",
        cta: "كمّل الخطوة",
      };
    }
    if (currentTaskForCoach && !currentTaskForCoach.isCompleted) {
      return {
        key: "lesson",
        eyebrow: "درس غير مكتمل",
        title: `كمّل ${uiText.stepPrefix} ${currentDayNumber.toLocaleString("ar-EG")}: ${currentTaskForCoach.topic}`,
        description: "خطوتك الجاية في خطة المذاكرة.",
        cta: "كمّل الدرس",
      };
    }
    if (reviewFlashcardsCount > 0) {
      return {
        key: "review",
        eyebrow: "مراجعة",
        title: `راجع ${reviewFlashcardsCount.toLocaleString("ar-EG")} بطاقة محتاجة تركيز`,
        description: "المراجعة المتباعدة أهم من درس جديد دلوقتي.",
        cta: "ابدأ المراجعة",
      };
    }
    if (days.length === 0) {
      return {
        key: "new-student",
        eyebrow: "خطوة أولى",
        title: "أنشئ خطتك الأولى",
        description: "اختار المادة والمستوى، وإحنا نرتبلك الأيام.",
        cta: "ابدأ الإعداد",
      };
    }
    if (authUser) {
      return {
        key: "diagnostic",
        eyebrow: "اقتراح",
        title: "اعمل تشخيص سريع",
        description: "أسئلة قليلة — خطتك تتظبط على أساس النتيجة.",
        cta: "افتح التشخيص",
      };
    }
    return null;
  })();

  const handleNextBestAction = (key: string) => {
    if (key === "new-student") {
      router.push("/ai-studio");
      return;
    }
    if (key === "diagnostic") {
      router.push("/diagnostic");
      return;
    }
    if (key === "review") {
      handleOpenAiAssistant();
      return;
    }
    const el = document.getElementById(`day-${currentDayNumber}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const details = document.querySelector("details") as HTMLDetailsElement | null;
    if (details && !details.open) details.open = true;
  };

  const wheelActiveBranch: WheelBranchId | undefined = (() => {
    if (!nextBestAction) return undefined;
    if (nextBestAction.key === "review") return "ai";
    if (nextBestAction.key === "diagnostic") return "analytics";
    return "lesson";
  })();

  const sortedActivityDates = Object.keys(activityLog).sort();
  const lastActiveDateKey = sortedActivityDates.length > 0 ? sortedActivityDates[sortedActivityDates.length - 1] : null;
  const daysSinceLastActivity = lastActiveDateKey
    ? Math.floor((new Date(new Date().toISOString().slice(0, 10)).getTime() - new Date(lastActiveDateKey).getTime()) / (1000 * 60 * 60 * 24))
    : null;
  const showLagWarning = daysSinceLastActivity !== null && daysSinceLastActivity >= 2 && overallProgress < 100;


  const weeklyChartData = buildWeeklyChartData(activityLog);

  const monthlyChartData = buildMonthlyChartData(activityLog);

  const activeChartData = analyticsRange === "weekly" ? weeklyChartData : monthlyChartData;
  const weeklyFocusHoursLabel = buildWeeklyFocusHoursLabel(weeklyChartData);



  // Primary experience check — DISABLED: unified design for all stages
  const isPrimary = false;

  // Primary: handlers to link subject/lesson + AI assistant (real study)
  const handlePrimarySubjectAi = (subjectName: string) => {
    const matched = days.find((d) => d.topic.includes(subjectName) || d.title.includes(subjectName) || config?.subject === subjectName);
    openUnifiedChat(matched ?? null, subjectName);
  };

  const handlePrimaryOpenLesson = (subjectName?: string) => {
    let target: StudyDay | undefined;
    if (subjectName) {
      target = days.find((d) => d.topic.includes(subjectName) || d.title.includes(subjectName));
    }
    if (!target) target = days.find((d) => d.day === currentDayNumber) || days[0];
    if (target?.id && !String(target.id).startsWith("primary-")) {
      router.push(`/lesson/${target.id}`);
    } else if (target) {
      openUnifiedChat(target);
    } else if (subjectName) {
      handlePrimarySubjectAi(subjectName);
    } else if (config?.subject) {
      handlePrimarySubjectAi(config.subject);
    }
  };

  // Safe boundary for primary — never crash generic dashboard
  // Note: JSX errors are caught by React error boundaries, not try/catch.
  // We keep a simple null guard here; full boundary is PrimaryDashboard's own internal guards.
  const primaryDashboardSafe = !isPrimary ? null : (
    <PrimaryErrorBoundary>
      <PrimaryDashboard
      displayName={displayName}
      personalContext={personalAssistantContext}
      subjects={eduSubjects}
      subjectsLoading={eduLoading}
      subjectsError={eduError}
      gradeName={primaryGradeName}
      completed={completedCount}
      total={days.length}
      progressPct={overallProgress}
      currentDay={currentDayNumber}
      days={days}
      config={config}
      onOpenAi={handlePrimarySubjectAi}
      onOpenLesson={handlePrimaryOpenLesson}
      />
    </PrimaryErrorBoundary>
  );

  const isPreparatory = false; // DISABLED: unified design for all stages

  const preparatoryDashboardSafe = !isPreparatory ? null : (
    <PrimaryErrorBoundary>
      <PreparatoryDashboard
        displayName={displayName}
        personalContext={personalAssistantContext}
        subjects={eduSubjects}
        subjectsLoading={eduLoading}
        subjectsError={eduError}
        gradeName={primaryGradeName}
        completed={completedCount}
        total={days.length}
        progressPct={overallProgress}
        currentDay={currentDayNumber}
        days={days}
        config={config}
        onOpenAi={handlePrimarySubjectAi}
        onOpenLesson={handlePrimaryOpenLesson}
      />
    </PrimaryErrorBoundary>
  );

  const isSecondary = false; // تم تعطيله عمدًا: الثانوي فأعلى يستخدم التصميم الكامل (العجلة)

  const secondaryDashboardSafe = !isSecondary ? null : (
    <PrimaryErrorBoundary>
      <SecondaryDashboard
        displayName={displayName}
        personalContext={personalAssistantContext}
        subjects={eduSubjects}
        subjectsLoading={eduLoading}
        subjectsError={eduError}
        gradeName={primaryGradeName}
        trackName={trackName}
        completed={completedCount}
        total={days.length}
        progressPct={overallProgress}
        currentDay={currentDayNumber}
        days={days}
        config={config}
        onOpenAi={handlePrimarySubjectAi}
        onOpenLesson={handlePrimaryOpenLesson}
      />
    </PrimaryErrorBoundary>
  );

  const isBaccalaureate = false; // نفس السبب: البكالوريا فأعلى يستخدم التصميم الكامل (العجلة)

  const baccalaureateDashboardSafe = !isBaccalaureate ? null : (
    <PrimaryErrorBoundary>
      <BaccalaureateDashboard
        displayName={displayName}
        personalContext={personalAssistantContext}
        subjects={eduSubjects}
        subjectsLoading={eduLoading}
        subjectsError={eduError}
        gradeName={primaryGradeName}
        trackName={trackName}
        completed={completedCount}
        total={days.length}
        progressPct={overallProgress}
        currentDay={currentDayNumber}
        days={days}
        config={config}
        onOpenAi={handlePrimarySubjectAi}
        onOpenLesson={handlePrimaryOpenLesson}
      />
    </PrimaryErrorBoundary>
  );

  const isUniversity = false; // نفس السبب: الجامعة والخريجين يستخدمون التصميم الكامل (العجلة)

  const universityDashboardSafe = !isUniversity ? null : (
    <PrimaryErrorBoundary>
      <UniversityDashboard
        displayName={displayName}
        personalContext={personalAssistantContext}
        subjects={eduSubjects}
        subjectsLoading={eduLoading}
        subjectsError={eduError}
        facultyName={facultyName}
        departmentName={departmentName}
        completed={completedCount}
        total={days.length}
        progressPct={overallProgress}
        currentDay={currentDayNumber}
        days={days}
        config={config}
        onOpenAi={handlePrimarySubjectAi}
        onOpenLesson={handlePrimaryOpenLesson}
      />
    </PrimaryErrorBoundary>
  );

  return (
    <div
      className="min-h-screen w-full min-w-0 p-4 sm:p-6 md:p-10 lg:pe-[16.5rem] xl:pe-[18.5rem] font-sans relative pb-24"
      style={{
        backgroundColor: "var(--app-bg)",
        backgroundImage: "var(--app-bg-image)",
        color: "var(--text)",
      }}
      dir="rtl"
    >
      {/* 🌗 زرار تبديل المود (فاتح/غامق) — مثبت أعلى الصفحة ويفضل ظاهر مع السكرول */}
      <DashboardModeToggle />

      {/* 🎁 الزائر بيتصدّق بدعوة مش بحاجز: بيدخل الداشبورد كامل بتراك استكشاف،
          والبانر ده الدعوة الوحيدة للتسجيل — بيتقفل لو مش محتاجه. */}
      {isGuestUser && !guestBannerDismissed && (
        <div
          className="mb-4 flex min-w-0 flex-wrap items-center gap-3 rounded-[var(--r-md)] border border-rule-strong bg-paper-3 px-4 py-3 text-sm"
          role="status"
        >
          <span className="min-w-0 flex-1">
            🎁 أنت بتستكشف كزائر — جرّب كل حاجة براحتك.{" "}
            <span className="text-ink-soft">اعمل حساب عشان خطتك وتقدمك يتحفظوا.</span>
          </span>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("magic-tour:start"))}
            className="btn btn-secondary"
            style={{ padding: "6px 14px", fontSize: ".85rem", flex: "none" }}
          >
            🧭 جولة مع ماجيك
          </button>
          <Link href="/register" className="btn btn-marker" style={{ padding: "6px 14px", fontSize: ".85rem", flex: "none" }}>
            اعمل حسابك
          </Link>
          <button
            type="button"
            onClick={() => setGuestBannerDismissed(true)}
            aria-label="إخفاء"
            className="text-ink-soft hover:text-ink"
            style={{ background: "none", border: 0, cursor: "pointer", font: "inherit", fontSize: "1.1rem", lineHeight: 1 }}
          >
            ×
          </button>
        </div>
      )}

      {/* ًںژ§ عنصر الـ <audio> والمشغّل العائم بقوا في `AudioProvider` جوه
          app/layout.tsx — عشان الصوت يفضل شغّال لما تنتقل لأي صفحة. */}

      {/* ًں“‘ فهرس الأقسام: شريط ثابت يمين على الشاشات الكبيرة، وشريط أفقي
          بيتسكرول فوق المحتوى في الموبايل. الحشو الإضافي فوق (lg:pe) هو
          اللي بيمنع المحتوى من إنه يدخل تحت الشريط الثابت. */}
      <NavRail
        themeStyles={themeStyles}
        // ًں—“ï¸ڈ ٨ أغسطس: الشريط العلوي اتشال، فكل أدواته بتوصل من هنا.
        // أي إشارة جديدة تتزوّد في nav-config.ts والـ switch ده يتوسّع.
        onSignal={handleNavSignal}
        motivation={{ level, streak }}
        account={railAccountFromUser(authUser)}
        emergencyOn={isEmergencyMode}
        audioOn={isPlayingAudio}
      />

      {/* 🔍 بحث سريع (Ctrl+K) — بيقرأ نفس قايمة التنقل وبينفّذ بنفس سلوكها */}
      <CommandPalette onSignal={handleNavSignal} />

      {/* 🎯 رحلة التركيز — أوفرلاي كامل الشاشة، مستقلة عن وضع التركيز القديم */}
      <FocusJourney />

      
      {/* 🎯 وضع التركيز شغّال — بانر الحالة + زر الإيقاف السريع */}
      {isEmergencyMode && (
        <div
          className="mb-4 flex min-w-0 flex-wrap items-center gap-3 rounded-[var(--r-md)] border border-rule-strong bg-paper-3 px-4 py-3 text-sm"
          role="status"
        >
          <span aria-hidden>🎯</span>
          <span className="min-w-0 flex-1">
            وضع التركيز شغّال — بنوريك المهم بس: خطتك، مهام اليوم، وموادك.{" "}
            <span className="text-ink-soft">الألعاب والإنجازات والإحصائيات متخفية لحد ما تقفله.</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setIsEmergencyMode(false);
              try {
                localStorage.setItem(FOCUS_MODE_KEY, "0");
              } catch {}
            }}
            className="btn btn-secondary"
            style={{ padding: "6px 14px", fontSize: ".85rem", flex: "none" }}
          >
            اقفل وضع التركيز
          </button>
        </div>
      )}

        <div className="mx-auto w-full min-w-0 max-w-6xl space-y-6">
        <WelcomeCard
          initial={railAccountFromUser(authUser)?.avatarInitial ?? "؟"}
          name={displayName}
          streak={streak}
          completedCount={completedCount}
          totalSteps={days.length}
          isNew={days.length === 0}
          isLagging={showLagWarning}
          avatarUrl={railAccountFromUser(authUser)?.avatarUrl}
        />

        {/* المزايا الجانبية محفوظة، لكن مقفولة افتراضيًا عشان البداية تفضل هادية */}
        <DashboardSection id="magic-and-referrals" title="ماجيك والإحالات" hint="ترحيب المساعد ودعوة الأصدقاء" defaultOpen={false}>
          {!isGuestUser && <ReferralInviteCard />}
          <MagicWelcome />
        </DashboardSection>
        </div>

      <div className="mx-auto w-full min-w-0 max-w-6xl space-y-6 sm:space-y-10">
          {/* أهم إجراء للطالب قبل أي قسم جانبي */}
          <div className="dashboard-entrance" style={{ animationDelay: "0ms" }}>
            <NextBestAction
              action={nextBestAction}
              onAction={handleNextBestAction}
              onOpenAi={handleOpenAiAssistant}
            />
          </div>

          {/* ⏳ عداد الامتحان — الهدف قدام الطالب (بيختفي لو مفيش موعد) */}
          <ExamCountdownCard />

          {/* 🎮 رحلة زنقة الفاينل — متاحة دائمًا داخل قسم قابل للطي */}
          <DashboardSection id="final-survival" title="زنقة الفاينل" hint="رحلتك نحو الامتحان" defaultOpen={false}>
            <NewFeaturesBanner dismissible />
            <FinalSurvivalCard />
          </DashboardSection>

          {/* 👋 بانر المساعد الشخصي — يظهر مرة واحدة ثم يختفي (البديل المدمج في /chat) */}
          <AssistantGreetingBanner
            context={personalAssistantContext}
            onStart={handleOpenAiAssistant}
          />
          {/* 🏛️ كرت المركز التعليمي الموحد — ثابت في الداشبورد، شريط بيتحرك بكل الصفحات، وقابل للإخفاء */}
          <div className="flex flex-col gap-4">
            <HubCard />
            {/* 📚 كرت مساحة العمل السريع — شات ومصادر وأدوات، نمط NotebookLM */}
            <WorkspaceQuickCard />
            {/* ⏯️ كمل من حيث وقفت + 🎯 رحلة التركيز — أسرع إجراءين للطالب */}
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleContinueWhereLeft}
                className="btn btn-primary"
              >
                ▶️ كمل من حيث وقفت
              </button>
              <FocusJourneyButton className="btn btn-secondary" />
            </div>
          </div>

          {/* 🎯 في وضع التركيز العجلة متخفية — الخطوة الحالية أهدى للطالب */}
          {!isEmergencyMode && (
          <DashboardSection id="wheel" title="عجلة ماجيك" hint="نظرة الخطة الكاملة" defaultOpen={false}>
              <div className="motion-safe:group-open:animate-[mw-spin-in_700ms_cubic-bezier(0.22,1,0.36,1)]">
              <MagicWheelDashboard
            currentDay={currentDayNumber}
            currentDayId={currentTaskForCoach?.id}
            totalDays={days.length}
            subject={config?.subject ?? ""}
            completedSteps={completedCount}
            progressPct={overallProgress}
            currentChapter={chapters.find((c) => c.isComplete === false)?.chapterNumber ?? chapters.at(-1)?.chapterNumber ?? 1}
            activeBranch={wheelActiveBranch}
            streak={streak}
            coursesCount={coursesCount}
            subjectBreakdown={subjectBreakdown}
            activeChartData={activeChartData}
            analyticsRange={analyticsRange}
            onChangeRange={setAnalyticsRange}
            weeklyFocusHoursLabel={weeklyFocusHoursLabel}
            notificationsEnabled={notificationsEnabled}
            onOpenSettings={() => router.push("/dashboard/settings")}
          />
            </div>
          </DashboardSection>
          )}

        {isPrimary && primaryDashboardSafe ? (
          <div className="space-y-6">
            {primaryDashboardSafe}
            {/* Keep NavRail functional but hide heavy generic sections for primary */}
            <details className="group rounded-[var(--r-sm)] border border-rule bg-paper">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink hover:bg-paper-3 transition [&::-webkit-details-marker]:hidden">
                <span>المزيد من أدواتك</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full border border-rule bg-paper-3 text-ink-soft transition group-open:rotate-180" aria-hidden>â–¾</span>
              </summary>
              <div className="border-t border-rule p-4">
                <p className="text-xs text-ink-soft">هنا هتلاقي أدوات إضافية لما تكبر شوية — دلوقتي ركز على موادك وخطوتك اليوم ًںŒں</p>
              </div>
            </details>
          </div>
        ) : isPreparatory && preparatoryDashboardSafe ? (
          <div className="space-y-6">
            {preparatoryDashboardSafe}
            <details className="group rounded-[var(--r-sm)] border border-rule bg-paper">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink hover:bg-paper-3 transition [&::-webkit-details-marker]:hidden">
                <span>المزيد من أدواتك</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full border border-rule bg-paper-3 text-ink-soft transition group-open:rotate-180" aria-hidden>â–¾</span>
              </summary>
              <div className="border-t border-rule p-4">
                <p className="text-xs text-ink-soft">أدوات إضافية ستظهر هنا حسب تقدمك — ركز الآن على خطة اليوم والمراجعة</p>
              </div>
            </details>
          </div>
        ) : isSecondary && secondaryDashboardSafe ? (
          <div className="space-y-6">
            {secondaryDashboardSafe}
            <details className="group rounded-[var(--r-sm)] border border-rule bg-paper">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink hover:bg-paper-3 transition [&::-webkit-details-marker]:hidden">
                <span>المزيد من أدواتك</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full border border-rule bg-paper-3 text-ink-soft transition group-open:rotate-180" aria-hidden>â–¾</span>
              </summary>
              <div className="border-t border-rule p-4">
                <p className="text-xs text-ink-soft">أدوات إضافية — ركز على خطة الثانوي ومراجعة المسار</p>
              </div>
            </details>
          </div>
        ) : isBaccalaureate && baccalaureateDashboardSafe ? (
          <div className="space-y-6">
            {baccalaureateDashboardSafe}
            <details className="group rounded-[var(--r-sm)] border border-rule bg-paper">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink hover:bg-paper-3 transition [&::-webkit-details-marker]:hidden">
                <span>المزيد من أدواتك</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full border border-rule bg-paper-3 text-ink-soft transition group-open:rotate-180" aria-hidden>â–¾</span>
              </summary>
              <div className="border-t border-rule p-4">
                <p className="text-xs text-ink-soft">أدوات البكالوريا الإضافية — ركز على مسارك وخطة الجامعة</p>
              </div>
            </details>
          </div>
        ) : isUniversity && universityDashboardSafe ? (
          <div className="space-y-6">
            {universityDashboardSafe}
            <details className="group rounded-[var(--r-sm)] border border-rule bg-paper">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink hover:bg-paper-3 transition [&::-webkit-details-marker]:hidden">
                <span>المزيد من أدواتك الجامعية</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full border border-rule bg-paper-3 text-ink-soft transition group-open:rotate-180" aria-hidden>â–¾</span>
              </summary>
              <div className="border-t border-rule p-4">
                <p className="text-xs text-ink-soft">أدوات جامعية إضافية — مشاريع، مراجع، وتخصصك</p>
              </div>
            </details>
          </div>
        ) : (
          <>
        <div className="space-y-6 dashboard-entrance" style={{ animationDelay: "0ms" }}>
          <CurrentStepCard
            currentDay={currentTaskForCoach ?? null}
            completedSteps={completedCount}
            totalSteps={days.length}
            isCurrent={
              currentTaskForCoach ? currentTaskForCoach.day === currentDayNumber : false
            }
            subjectName={config.subject}
            onContinue={() => {
              const el = document.getElementById(`day-${currentDayNumber}`);
              el?.scrollIntoView({ behavior: "smooth", block: "center" });
            }}
          />

          {authUser && (
            <ExamPlanCard
              key={examPlanKey}
              userId={authUser.id}
              themeStyles={themeStyles}
            />
          )}

          {authUser && !isEmergencyMode && (
            <Link
              href="/diagnostic"
              className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--rule)] bg-[var(--card)] px-4 py-3 transition hover:opacity-90"
            >
              <span className="flex items-center gap-2">
                <span aria-hidden>🎯</span>
                <span className="font-semibold">اعمل تشخيص سريع</span>
              </span>
              <span className="min-w-0 truncate text-sm text-[var(--muted-foreground)]">
                ١٠ أسئلة · خطتك تتظبط على أساس النتيجة
              </span>
            </Link>
          )}
        </div>

        <div className="space-y-6 sm:space-y-10 dashboard-entrance" style={{ animationDelay: "40ms" }}>
          <DashboardSection id="missions" title="مهام اليوم" hint="مهامك وتحدي واحد كل يوم" defaultOpen>
            <TodayMissionsCard streak={streak} />
            {/* تحدي واحد بس في اليوم (بالتبادل) — الاتنين مع بعض كانوا أكبر مصدر زحمة في القسم.
                🎯 في وضع التركيز بنكتفي بكارت المهام نفسه. */}
            {!isEmergencyMode && challengeVariant === "ai" && <DailyAIChallenge />}
            {!isEmergencyMode && challengeVariant === "micro" && <DailyMicroChallenge />}
            {!isEmergencyMode && <ContextualNotification />}
            {!isEmergencyMode && <MotivationNudge streak={streak} />}
            {/* P1-B2.2 — Smart Notes Feature Discovery (تعريف سياقي، مش إجباري) */}
            {!isEmergencyMode && <SmartNotesDiscoveryCard />}
          </DashboardSection>

          {/* 📓 دفاتري — دفاتر مساحة العمل (نظام النوت بوك) على الداشبورد.
              بيظهر بس للي عنده دفاتر — طالب الخطة الدراسية مش بيتزحم. */}
          {workspaceNotebooks.length > 0 && (
            <DashboardSection
              id="notebooks"
              title="📓 دفاتري"
              hint="مساحة عمل النوت بوك — اضغط دفتر يفتحلك مصادره وأدواته"
            >
              <div className="flex flex-wrap items-center gap-2">
                {workspaceNotebooks.map((nb) => (
                  <button
                    key={nb.id}
                    type="button"
                    onClick={() => router.push(`/dashboard/workspace?subject=${encodeURIComponent(nb.name)}`)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                      nb.count
                        ? "border-rule bg-paper text-ink hover:bg-paper-3"
                        : "border-dashed border-rule bg-paper text-ink-soft hover:bg-paper-3"
                    }`}
                    title={`افتح دفتر «${nb.name}» في مساحة العمل`}
                  >
                    📓 {nb.name}
                    {nb.count ? <span className="ms-1 text-[10px] text-ink-soft">· {nb.count} مصدر</span> : null}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => router.push("/dashboard/workspace")}
                  className="rounded-full border border-rule-strong bg-paper-3 px-3 py-1.5 text-xs font-bold text-ink transition hover:bg-paper"
                  title="افتح مساحة العمل واعمل دفتر جديد"
                >
                  ＋ دفتر جديد
                </button>
              </div>
            </DashboardSection>
          )}

          <DashboardSection id="materials" title="المواد الدراسية" hint={headerSubtitle} defaultOpen>
            <StudySections
          config={config}
          uiText={uiText}
          themeStyles={themeStyles}
          isEmergencyMode={isEmergencyMode}
          showPomodoro={showPomodoro}
          onTogglePomodoro={() => setShowPomodoro(!showPomodoro)}
          onEditSubject={() => {
            setNewSubjectInput(config?.subject ?? "");
            setShowSubjectModal(true);
          }}
          pomoTime={pomoTime}
          isPomoRunning={isPomoRunning}
          onTogglePomoRunning={() => setIsPomoRunning(!isPomoRunning)}
          onResetPomo={() => {
            setIsPomoRunning(false);
            setPomoTime(25 * 60);
          }}
          completedCount={completedCount}
          overallProgress={overallProgress}
          showLagWarning={showLagWarning}
          daysSinceLastActivity={daysSinceLastActivity}
          currentDayNumber={currentDayNumber}
          days={days}
          earlyUnlockedDays={earlyUnlockedDays}
          onToggleDayCompletion={toggleDayCompletion}
          onChangeLessonStyle={changeLessonStyle}
          onOpenFullLesson={(id) => router.push(`/lesson/${id}`)}
          onOpenAiLesson={(day) => openUnifiedChat(day)}
          onAddPlanStep={addPlanStep}
          isAddingPlanStep={isAddingPlanStep}
          onAddManualPlanStep={() => setShowManualLessonModal(true)}
          isAddingManualPlanStep={isAddingManualLesson}
          chapters={chapters}
          onOpenBossFight={(chapterNumber) => setActiveBossChapter(chapterNumber)}
          userNote={userNote}
          onChangeUserNote={setUserNote}
          onAddNote={handleGenerateFlashcards}
          flashcards={flashcards}
          onUpdateCardStatus={updateCardStatus}
        />
          </DashboardSection>

          {/* 🎯 الأقسام دي كلها بتتخفي في وضع التركيز — الطالب محتاج خطته
              ومهامه ومواده بس، مش إحصائيات ولا متجر ولا جيميفيكيشن */}
          {!isEmergencyMode && (
          <>
          <DashboardSection id="progress" title="تقدمي وإنجازاتي" hint="الإحصائيات والرفيق والدوري" defaultOpen={false}>
            <DashboardStats
              streak={streak}
              progressPct={days.length > 0 ? overallProgress : null}
              coursesCount={coursesCount}
            />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <WeeklyProgress data={weeklyChartData} themeStyles={themeStyles} />
            {/* ًںگ£ الرفيق تحت الإنجازات في نفس العمود مش خانة تالتة في
                الشبكة: الشبكة عمودين، والتالت كان هيسيب فراغ جنبه على
                الشاشة الكبيرة. والعمود ده أقصر من الرسم البياني أصلاً. */}
            <div className="flex flex-col gap-6">
              <AchievementsStrip
                streak={streak}
                completedCount={completedCount}
                level={level}
                badgeCount={badgeCount}
                themeStyles={themeStyles}
              />

              {companion.hidden ? (
                <button
                  type="button"
                  onClick={companion.show}
                  className="mono text-ink-soft hover:text-ink border border-dashed border-rule rounded-[var(--r-sm)] py-2.5 hover:bg-paper-3 transition"
                >
                  رجّع رفيقك
                </button>
              ) : (
                <StudyPet
                  level={level}
                  xp={xp}
                  levelProgressPct={currentLevelProgress}
                  streak={streak}
                  daysSinceLastActivity={daysSinceLastActivity}
                  theme={theme}
                  stages={companion.stages}
                  companionName={companion.name}
                  onDismiss={companion.hide}
                />
              )}
            </div>
          </div>
            {/* الدوري والتقرير الأسبوعي والمقارنة الاجتماعية — انتقلوا هنا من
                «مهام اليوم» عشان قسم المهام يفضل مركز على المطلوب النهارده */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <MagicWeeklyReport />
              <MagicLeague />
              <LightSocialComparison />
            </div>
          </DashboardSection>

          {/* 📊 التحليلات انتقلت لصفحة التقدم (/dashboard/progress) — تخفيف الزحمة */}

          {/* 💰 شريط رفيع بدل قسم «الخط والرصيد» الكبير — التفاصيل في /dashboard/balance */}
          <EconomyMiniStrip />

          <DashboardSection id="worship" title="عباداتي" defaultOpen={false}>
            <Link href="/worship" className="block">
            <button
              type="button"
              aria-label="عباداتي — Worship Center"
              className="w-full flex items-center gap-3 px-5 py-4 rounded-2xl bg-gradient-to-l from-[var(--info)]/10 to-[var(--interactive)]/10 border border-[var(--info)]/20 hover:border-[var(--interactive)]/40 transition-colors text-right"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--info)]/15 text-[var(--info)] text-xl">ًں•Œ</span>
              <div className="min-w-0">
                <h3 className="font-bold text-[var(--white)] leading-snug">عباداتي — Worship Center</h3>
                <p className="text-sm text-[var(--interactive-ink)]">مواقيت الصلاة آ· الأذكار آ· القرآن آ· التسبيح</p>
              </div>
              <ArrowLeft size={18} className="mr-auto text-[var(--text-muted)] shrink-0" aria-hidden />
            </button>
          </Link>

            <QuranSection
              themeStyles={themeStyles}
              onOpenLibrary={() => router.push("/worship/quran")}
            />
          </DashboardSection>
          </>
          )}
        </div>
          </>
        )}
      </div>

      {/* زرار ماجيك العايم: نفس أخضر المونوجرام اللي في كارت المدرّب
          وترويسة المحادثة، عشان يتقرا كإنه نفس الشخصية مش زرار تاني */}
      {days.length > 0 && (
        <button
          onClick={handleOpenAiAssistant}
          className={`fixed left-6 z-40 bg-emerald-500 hover:opacity-90 text-onmarker text-sm font-bold px-4 py-3 rounded-[var(--r-sm)] shadow-[0_18px_44px_-18px_var(--shade-lift)] flex items-center gap-2.5 transition active:scale-95 ${
            activeTrack ? "bottom-40 lg:bottom-24" : "bottom-24 lg:bottom-6"
          }`}
        >
          <MagicAvatar size="sm" />
          <span>اسأل {PERSONA_NAME}</span>
        </button>
      )}

      {/* لحظة الإنجاز = ختم المدرّس على الورقة. الختم هو الحاجة الصفرا
          الوحيدة هنا، والنقاط مكتوبة جوّاه زي درجة، فبدل ٣ عناصر بقى واحد. */}
      {celebration && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/45 backdrop-blur-sm p-4"
          onClick={() => setCelebration(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="sheet-card sheet-card-live card-lift p-8 w-full max-w-sm text-center space-y-4"
          >
            <div className="stamp w-20 h-20 mx-auto bg-marker text-onmarker" aria-hidden>
              <span className="font-display font-extrabold text-2xl leading-none">تم</span>
              <span className="mono ltr-num text-[9px] opacity-75">+{celebration.xp} XP</span>
            </div>

            <div>
              <p className="eyebrow eyebrow-flush mb-1.5 justify-center">إنجاز</p>
              <h3 className="h3">خلّصت {celebration.topic}</h3>
            </div>

            <p className="text-xs text-ink-soft leading-relaxed">
              كل خطوة زي دي بتقرّبك من هدفك. كمّل بنفس الإيقاع.
            </p>

            <button onClick={() => setCelebration(null)} className="btn btn-quiet btn-block text-sm">
              متابعة
            </button>
          </div>
        </div>
      )}

      {/* 🗓️ مودال اسم المادة — كان جوه درج الإعدادات، والدرج اتشال
          لصالح صفحة /dashboard/settings. المودال عايش هنا لأنه بيعدّل
          بيانات الخطة نفسها اللي الصفحة دي مالكها. */}
      {showSubjectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 backdrop-blur-sm p-4">
          <div className="sheet-card card-lift p-6 w-full max-w-md space-y-4">
            <div>
              <p className="eyebrow eyebrow-flush mb-1.5">تعديل</p>
              <h3 className="h3">اسم المادة أو الهدف</h3>
            </div>
            <input
              type="text"
              value={newSubjectInput}
              onChange={(e) => setNewSubjectInput(e.target.value)}
              className="field"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowSubjectModal(false)}
                disabled={isChangingSubject}
                className="btn btn-quiet text-sm"
              >
                إلغاء
              </button>
              <button
                onClick={handleSubjectChange}
                disabled={isChangingSubject}
                className="btn btn-marker text-sm"
              >
                {isChangingSubject ? "بيحفظ" : "حفظ"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showManualLessonModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 backdrop-blur-sm p-4">
          <div className="sheet-card card-lift p-6 w-full max-w-md space-y-4">
            <div>
              <p className="eyebrow eyebrow-flush mb-1.5">منهجك</p>
              <h3 className="h3">أضف درس باسمك</h3>
            </div>
            <p className="text-xs text-ink-soft m-0">
              اكتب اسم الدرس زي ما هو في كتاب مدرستك — مش هنغيره.
            </p>
            <input
              type="text"
              value={manualLessonInput}
              onChange={(e) => setManualLessonInput(e.target.value)}
              maxLength={220}
              placeholder="مثال: العوامل المؤثرة على المناخ"
              className="field"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowManualLessonModal(false)}
                disabled={isAddingManualLesson}
                className="btn btn-quiet text-sm"
              >
                إلغاء
              </button>
              <button
                onClick={() => void addManualPlanStep()}
                disabled={isAddingManualLesson || !manualLessonInput.trim()}
                className="btn btn-marker text-sm disabled:opacity-50"
              >
                {isAddingManualLesson ? "بيحفظ" : "إضافة الدرس"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ✂️ المودالات بتتركّب بس لما تتفتح — كودها في chunks منفصلة. */}
      {showLeaderboard && (
        <LeaderboardModal
          isOpen={showLeaderboard}
          onClose={() => setShowLeaderboard(false)}
          isLoadingLeaderboard={isLoadingLeaderboard}
          leaderboardEntries={leaderboardEntries}
          themeStyles={themeStyles}
        />
      )}

      {showShopModal && (
        <ShopModal
          isOpen={showShopModal}
          onClose={() => setShowShopModal(false)}
          xp={xp}
          canUnlockNextDayEarly={canUnlockNextDayEarly}
          nextLockedDay={nextLockedDay}
          uiText={uiText}
          onUnlockNextDayEarly={handleUnlockNextDayEarly}
        />
      )}

      {showParentReport && (
        <ParentReportModal
          isOpen={showParentReport}
          onClose={() => setShowParentReport(false)}
          config={config}
          level={level}
          xp={xp}
          days={days}
          themeStyles={themeStyles}
          onShareReport={handleShareReport}
        />
      )}

      {showWeeklySummary && weeklySummaryData && (
        <WeeklySummaryModal
          isOpen={showWeeklySummary}
          onClose={() => setShowWeeklySummary(false)}
          weeklySummaryData={weeklySummaryData}
          themeStyles={themeStyles}
        />
      )}

      {activeBossChapter !== null && (
        <BossFight
          subject={config.subject}
          topics={chapters.find((c) => c.chapterNumber === activeBossChapter)!.topics}
          chapterNumber={activeBossChapter}
          configId={configId!}
          theme={theme}
          onClose={() => setActiveBossChapter(null)}
          onWin={(xpEarned) => {
            setXp((prev) => prev + xpEarned);
            // Phase C: ثبّت XP الفوز عبر RPC (مع idempotency عبر badge لاحقاً)
            supabase.rpc("increment_xp", { p_delta: xpEarned }).then(({ error }) => {
              if (error) console.warn("increment_xp boss failed:", error.message);
            });
            logActivity({ tasksCompleted: 1 });
            // BossFight هو اللي بيعمل insert في جدول badges، فبنزوّد العدد
            // محلياً بدل ما نستعلم تاني — الشريط يتحرك في نفس اللحظة.
            setBadgeCount((prev) => prev + 1);
          }}
        />
      )}

      {/* ًںکٹ سؤال الرأي.
          âڑ ï¸ڈ enabled بيتقفل لما يكون فيه مودال مفتوح — الودجت fixed
          فكانت هتقعد فوق طبقة المودال المعتمة وتبان زي إنها بتقاطعه.
          وكمان: زرار آ«اسأل ماجيكآ» العايم على يسار تحت، والودجت على
          نفس الناحية — فمقفولة كمان وقت ما الزرار ظاهر ومفيش مودال؟
          لأ: الودجت start (يمين في RTL) والزرار left، فمافيش تصادم. */}
      <FeedbackWidget
        page="dashboard"
        featureLabel="الداشبورد"
        enabled={
          !celebration &&
          activeBossChapter === null &&
          !showLeaderboard &&
          !showShopModal &&
          !showParentReport &&
          !showWeeklySummary
        }
      />

          <div className="mx-auto w-full min-w-0 max-w-6xl mt-6">
            <DashboardSection id="education-subjects" title="مواد المنهج" hint="المواد المرتبطة بملفك التعليمي" defaultOpen={false}>
              {eduContext && eduContext.stageId && (
                <div className="w-full">
                  <h3 className="font-display text-lg mb-3">{eduContext.stageId === "BACCALAUREATE" ? (eduContext.trackId ? "البكالوريا — " : "البكالوريا") : "موادك"}</h3>
                  {eduLoading ? <div className="mono text-xs text-ink-soft">جارٍ التحميل…</div> : eduError ? <div className="text-sm text-red-600">{eduError}</div> : eduSubjects.length === 0 ? <div className="text-sm text-ink-soft">لا توجد مواد مرتبطة بهذا السياق حالياً.</div> : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {eduSubjects.map((s: any) => (
                        <div key={s.id} className="p-3 rounded-lg border border-rule bg-paper-2 hover:border-ink-soft transition">
                          <div className="font-semibold text-sm">{s.name}</div>
                          <div className="text-xs text-ink-soft">من المنهج</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {(!eduContext || !eduContext.stageId) && (
                <div className="w-full text-sm text-ink-soft">أكمل إعداد ملفك التعليمي لعرض المواد المخصصة.</div>
              )}
            </DashboardSection>
          </div>
    </div>
  );
}
