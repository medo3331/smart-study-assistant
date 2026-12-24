"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { TopControls } from "@/components/TopControls";
import { BrandLock } from "@/components/BrandLogo";
import AssessmentFlow from "@/components/assessment/AssessmentFlow";
import UniversitySelect from "@/components/UniversitySelect";
import { resolveUniversitySelection } from "@/lib/education/university-search";
import {
  landingHome,
  parseLearningPath,
  personaToRole,
  roleHome,
  safeNext,
} from "@/lib/auth-roles";
import { getUniversitySubjectNames } from "@/lib/education/university-subjects";
import {
  educationGradeLabel,
  educationStageLabel,
  educationTrackLabel,
  isSchoolStageCode,
  isTrackStageCode,
  trackRequiredForGrade,
  tracksForGrade,
} from "@/lib/education/taxonomy";

type Role = "student" | "graduate" | "freelancer";
type LearningPath = "notebook" | "lessons" | "social";
type StepKey = "role" | "path" | "stage" | "grade" | "track" | "subjects" | "assess";

/* Canonical taxonomy records read from DB — not hardcoded names */
interface StageRow { id: string; name: string; code: string; order_index: number };
interface GradeRow { id: string; stage_id: string; name: string; code: string; order_index: number };
interface TrackRow { id: string; stage_id: string; grade_id: string | null; name: string; code: string };
/** صف taxonomy جامعي (universities/faculties/departments/levels/semesters) — الحقول المشتركة المستخدمة. */
interface UniTaxonomyRow { id: string; name: string; code?: string | null; university_id?: string | null; faculty_id?: string | null };

function currentNext(): string {
  if (typeof window === "undefined") return "";
  return safeNext(new URLSearchParams(window.location.search).get("next"), "");
}

export default function OnboardingPage() {
  const router = useRouter();
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);
  const { t, locale } = useLanguage();

  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [role, setRole] = useState<Role>("student");
  const [step, setStep] = useState<StepKey>("role");

  /* 🎯 مسار التعلّم — الخطوة التوجيهية بعد الهوية (هجرة 183) */
  const [learningPath, setLearningPath] = useState<LearningPath | null>(null);
  /* 🔁 وضع تغيير النظام (?edit=1) — مستخدم مكتمل بيرجع من الإعدادات يختار مسار ومواد من جديد */
  const [editMode, setEditMode] = useState(false);

  /* Taxonomy state */
  const [stages, setStages] = useState<StageRow[]>([]);
  const [grades, setGrades] = useState<GradeRow[]>([]);
  const [tracks, setTracks] = useState<TrackRow[]>([]);
  const [stageId, setStageId] = useState<string | null>(null);
  const [gradeId, setGradeId] = useState<string | null>(null);
  const [trackId, setTrackId] = useState<string | null>(null);

  const [loadingTax, setLoadingTax] = useState(false);
  const [uniLoading, setUniLoading] = useState(false);
  const [taxError, setTaxError] = useState<string | null>(null);
  const [uniError, setUniError] = useState<string | null>(null);
  const [taxRetry, setTaxRetry] = useState(0);
  const [uniRetry, setUniRetry] = useState(0);

  /* University student sub-type (from PersonaPicker) */
  /* ابدأ بدون افتراض: pendingStudentType بيحدد المدرسة/الجامعة بعد mount.
     القيمة school الافتراضية كانت ممكن تلغي اختيار الجامعة المحفوظ. */
  const [studentType, setStudentType] = useState<"school" | "university" | null>(null);
  const [universityId, setUniversityId] = useState<string | null>(null);
  const [facultyId, setFacultyId] = useState<string | null>(null);
  const [departmentId, setDepartmentId] = useState<string | null>(null);
  const [academicLevelId, setAcademicLevelId] = useState<string | null>(null);
  const [semesterId, setSemesterId] = useState<string | null>(null);
  const [uniData, setUniData] = useState<{ universities: UniTaxonomyRow[]; faculties: UniTaxonomyRow[]; departments: UniTaxonomyRow[]; levels: UniTaxonomyRow[]; semesters: UniTaxonomyRow[] }>({ universities: [], faculties: [], departments: [], levels: [], semesters: [] });
  /* إدخال حر: لو الجامعة/الكلية/التخصص مش موجودين في الـtaxonomy — المستخدم يكتبهم بنفسه */
  const [customUniversity, setCustomUniversity] = useState("");
  const [customFaculty, setCustomFaculty] = useState("");
  const [customDepartment, setCustomDepartment] = useState("");

  /* خطوة «موادك» — المواد من قاعدة البيانات (school: curricula→subjects / university: university_subjects) */
  const [subOptions, setSubOptions] = useState<string[]>([]);
  const [subSelected, setSubSelected] = useState<string[]>([]);
  const [openSubject, setOpenSubject] = useState("");
  const [subCustom, setSubCustom] = useState("");
  const [loadingSubs, setLoadingSubs] = useState(false);

  /* نفس قواعد الثانوية/البكالوريا في كل خطوات التسجيل والتعديل. */
  const schoolStages = stages.filter((stage) => isSchoolStageCode(stage.code));
  const selectedStage = stages.find((stage) => stage.id === stageId);
  const selectedGrade = grades.find((grade) => grade.id === gradeId);
  const selectedStageCode = selectedStage?.code ?? null;
  const selectedGradeOrder = selectedGrade?.order_index ?? 0;
  const needsTrack = trackRequiredForGrade(selectedStageCode, selectedGradeOrder);

  /* حسابات قديمة ممكن يكون عندها Stage=UNIVERSITY في العمود المدرسي.
     بنحوّلها لفرع الجامعة بدل ما نرفض الحفظ أو نظهر مرحلة بلا صفوف. */
  useEffect(() => {
    if (selectedStageCode !== "UNIVERSITY" || studentType === "university") return;
    setStudentType("university");
    setStageId(null);
    setGrades([]);
    setGradeId(null);
    setTrackId(null);
    if (step !== "path") setStep("stage");
  }, [selectedStageCode, studentType, step]);

  /* ---- Read pending student type from PersonaPicker ---- */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = window.localStorage.getItem('pendingStudentType');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading pending student type from localStorage after mount — intentional external-store sync (SSR-safe)
    if (raw === 'university') setStudentType('university');
    else if (raw === 'school') setStudentType('school');
    if (raw === 'university') {
      setUniversityId(window.localStorage.getItem('pendingUniversityId') || null);
      setFacultyId(window.localStorage.getItem('pendingFacultyId') || null);
      setDepartmentId(window.localStorage.getItem('pendingDepartmentId') || null);
      setAcademicLevelId(window.localStorage.getItem('pendingAcademicLevelId') || null);
      setSemesterId(window.localStorage.getItem('pendingSemesterId') || null);
    }
  }, []);

  /* ---- Load university taxonomy (once, when university student) ---- */
  useEffect(() => {
    if (studentType !== 'university' || (uniData.universities.length > 0 && !uniError)) return;
    let cancelled = false;
    void (async () => {
      setUniLoading(true);
      setUniError(null);
      try {
        if (!supabaseRef.current) supabaseRef.current = createClient();
        const supabase = supabaseRef.current;
        const [univResult, facResult, deptResult, lvlResult, semResult] = await Promise.all([
          supabase.from('universities').select('id, name, code').order('name'),
          supabase.from('university_faculties').select('id, name, code, university_id').order('name'),
          supabase.from('university_departments').select('id, name, code, faculty_id').order('name'),
          supabase.from('university_levels').select('id, name, code, order_index').order('order_index'),
          supabase.from('university_semesters').select('id, name, code').order('name'),
        ]);
        /* Supabase returns query errors in `error`; they do not throw by default.
           لازم نقرأهم عشان خطأ RLS أو عمود ناقص ما يبانش كـ«قائمة فاضية». */
        const coreFailed = [univResult, facResult, deptResult].find((result) => result.error);
        if (coreFailed?.error) throw coreFailed.error;
        if (cancelled) return;
        const universities = (univResult.data ?? []) as UniTaxonomyRow[];
        const faculties = (facResult.data ?? []) as UniTaxonomyRow[];
        const optionalFailed = [lvlResult, semResult].find((result) => result.error);
        setUniData({
          universities,
          faculties,
          departments: (deptResult.data ?? []) as UniTaxonomyRow[],
          levels: lvlResult.error ? [] : ((lvlResult.data ?? []) as UniTaxonomyRow[]),
          semesters: semResult.error ? [] : ((semResult.data ?? []) as UniTaxonomyRow[]),
        });
        if (optionalFailed) {
          console.warn('onboarding optional university level/semester load failed:', optionalFailed.error);
          setUniError(locale === 'ar'
            ? 'الجامعات والكلية اتحمّلوا، لكن المستوى أو الترم مش متاح حاليًا.'
            : 'Universities and faculties loaded, but level or semester is unavailable.');
        }
        // Never silently choose the first university. A returning student can resume
        // their saved choice; stale pending IDs are discarded instead of producing
        // an empty faculty list.
        const preUni = typeof window !== 'undefined' ? window.localStorage.getItem('pendingUniversityId') || null : null;
        setUniversityId((prev) => {
          const candidate = prev ?? preUni;
          return resolveUniversitySelection(universities, candidate);
        });
      } catch (cause) {
        if (!cancelled) {
          console.error('onboarding university taxonomy load failed:', cause);
          setUniError(locale === 'ar'
            ? 'مش قادرين نحمّل بيانات الجامعة والكلية دلوقتي. حاول تاني.'
            : 'We could not load university and faculty data. Please try again.');
        }
      } finally {
        if (!cancelled) setUniLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentType, uniRetry]);

  /* ---- Auth guard + existing profile read ---- */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!supabaseRef.current) supabaseRef.current = createClient();
      const supabase = supabaseRef.current;

      let user: Awaited<ReturnType<typeof supabase.auth.getUser>>["data"]["user"] = null;
      try {
        const { data } = await supabase.auth.getUser();
        user = data.user;
      } catch {
        // فشل مؤقت (شبكة/مزامنة كوكي الجلسة لسه ما وصلتش) — منسيبش الصفحة
        // تكسر. بنعيد المحاولة مرة واحدة بعد لحظة بسيطة بدل ما نرمي المستخدم
        // على شاشة "حصل خطأ" من أول تسجيل.
        await new Promise((r) => setTimeout(r, 400));
        try {
          const retry = await supabase.auth.getUser();
          user = retry.data.user;
        } catch {
          user = null;
        }
      }

      if (!cancelled && (!user || user.is_anonymous)) {
        router.replace("/welcome");
        return;
      }
      if (!cancelled && user) {
        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", user.id)
          .maybeSingle();

        /* لا نفرض حساب مكتمل يعود لأسئلة التسجيل إذا كانت قراءة البروفايل فشلت.
           الداشبورد العام هو fallback آمن ويمنع حلقة onboarding ↔ dashboard. */
        if (profileError || (!profile && user.user_metadata?.onboarded_at)) {
          console.error("onboarding profile read failed:", profileError ?? "profile not found");
          if (!cancelled) router.replace("/dashboard");
          return;
        }

        /* Deep link ?step=assess — إعادة تحديد المستوى من الداشبورد: نفس الصفحة الموحدة، الكويز على طول */
        const deepAssess = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("step") === "assess";
        /* 🔁 ?edit=1 — تغيير النظام من الإعدادات: مستخدم مكتمل بيرجع يختار مساره ومواده من جديد */
        const editPath = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("edit") === "1";

        if (!cancelled && profile?.onboarded_at) {
          if (editPath) {
            const doneRole = personaToRole(profile.persona);
            if (doneRole) setRole(doneRole);
            setLearningPath(parseLearningPath(profile.learning_path ?? null));
            /* تعبئة بياناته المحفوظة — الخطوات الجاية جاهزة وهو بيراجع/يغيّر براحته */
            if (profile.education_stage_id) setStageId(profile.education_stage_id);
            if (profile.education_grade_id) setGradeId(profile.education_grade_id);
            if (profile.education_track_id) setTrackId(profile.education_track_id);
            if (profile.university_id) setUniversityId(profile.university_id);
            if (profile.faculty_id) setFacultyId(profile.faculty_id);
            if (profile.department_id) setDepartmentId(profile.department_id);
            if (profile.academic_level_id) setAcademicLevelId(profile.academic_level_id);
            if (profile.semester_id) setSemesterId(profile.semester_id);
            if (profile.custom_university) setCustomUniversity(profile.custom_university);
            if (profile.custom_faculty) setCustomFaculty(profile.custom_faculty);
            if (profile.custom_department) setCustomDepartment(profile.custom_department);
            if (Array.isArray(profile.subjects) && profile.subjects.length) setSubSelected(profile.subjects as string[]);
            if (profile.subject) setOpenSubject(profile.subject);
            if (profile.university_id || profile.custom_university) setStudentType("university");
            else if (profile.education_stage_id) setStudentType("school");
            setEditMode(true);
            setStep("path");
            setChecking(false);
            return;
          }
          if (deepAssess) {
            const doneRole = personaToRole(profile.persona);
            if (doneRole) setRole(doneRole);
            setStep("assess");
            setChecking(false);
            return;
          }
          const doneRole = personaToRole(profile.persona);
          router.replace(doneRole ? landingHome(doneRole, profile.learning_path) : "/dashboard");
          return;
        }
        if (!cancelled) {
          const existing = personaToRole(profile?.persona);
          if (existing) {
            setRole(existing);
            /* 🎯 مسار التعلّم — اللي اختاره قبل أي refresh بيرجع معاه */
            if (profile?.learning_path) setLearningPath(parseLearningPath(profile.learning_path));
            /* استكمال من وسط التدفّق: كل خطوة اتحفظت بياناتها الطالب مكمل من بعدها.
               الطالب اللي لسه ماوصلش لخطوة المسار بيرجع ليها (مش لخطوة المرحلة). */
            const needsPath = !profile?.learning_path;
            /* 📓 النوت بوك: رحلة مختلفة — بيانات المرحلة والكويز مش جزء منها */
            const isNotebook = profile?.learning_path === "notebook";
            const stageSet = !!profile?.education_stage_id;
            const gradeSet = !!profile?.education_grade_id;
            const uniIdentity = !!(profile?.university_id || profile?.custom_university);
            const uniMajor = !!(profile?.faculty_id || profile?.department_id || profile?.custom_faculty || profile?.custom_department);
            const uniComplete = uniIdentity && uniMajor;
            const uniPartial = uniIdentity || uniMajor;
            if (deepAssess) {
              /* إعادة اختبار لمستخدم كملّش الأونبوردنج — الكويز على طول
                 (وطالب النوت بوك هيتحول لمساحة العمل بضمانة الـ effect) */
              setStep("assess");
            } else if (existing === "student" && uniComplete) {
              /* الجامعة كاملة → خطوة المواد (أو الكويز لو المادة المفتوحة محفوظة) */
              setStudentType("university");
              setUniversityId(profile.university_id);
              if (profile.custom_university) setCustomUniversity(profile.custom_university);
              setFacultyId(profile.faculty_id || null);
              setDepartmentId(profile.department_id || null);
              setAcademicLevelId(profile.academic_level_id || null);
              setSemesterId(profile.semester_id || null);
              if (profile.custom_faculty) setCustomFaculty(profile.custom_faculty);
              if (profile.custom_department) setCustomDepartment(profile.custom_department);
              if (profile.subject && !isNotebook) {
                setStep("assess");
              } else {
                if (Array.isArray(profile.subjects)) setSubSelected(profile.subjects as string[]);
                setStep("subjects");
              }
            } else if (existing === "student" && uniPartial) {
              /* جامعي متوقف في نص التدفّق — النوت بوك بيكمل على المواد، الباقي على بيانات الجامعة */
              setStudentType("university");
              setUniversityId(profile.university_id || null);
              if (profile.custom_university) setCustomUniversity(profile.custom_university);
              if (profile.custom_faculty) setCustomFaculty(profile.custom_faculty);
              if (profile.custom_department) setCustomDepartment(profile.custom_department);
              setStep(needsPath ? "path" : (isNotebook ? "subjects" : "stage"));
            } else if (existing === "student" && stageSet && gradeSet) {
              setStudentType("school");
              setStageId(profile.education_stage_id || null);
              setGradeId(profile.education_grade_id || null);
              setStep(needsPath ? "path" : (isNotebook ? "subjects" : "track"));
            } else if (existing === "student" && stageSet) {
              setStudentType("school");
              setStageId(profile.education_stage_id || null);
              setStep(needsPath ? "path" : (isNotebook ? "subjects" : "grade"));
            } else {
              setStep(existing === "student" ? (needsPath ? "path" : (isNotebook ? "subjects" : "stage")) : "assess");
            }
          } else if (deepAssess) {
            setStep("assess");
          }
        }
      }
      if (!cancelled) setChecking(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* لما context الدراسي يتغير بعد تحميل البروفايل، المواد القديمة من السياق
     السابق لازم تتشال. أول سياق بعد checking بيتسجّل بس من غير مسح. */
  const subjectContextKey = JSON.stringify([
    studentType,
    universityId,
    facultyId,
    departmentId,
    academicLevelId,
    semesterId,
    stageId,
    gradeId,
    trackId,
  ]);
  const subjectContextRef = useRef<string | null>(null);
  useEffect(() => {
    if (checking) return;
    if (subjectContextRef.current === null) {
      subjectContextRef.current = subjectContextKey;
      return;
    }
    if (subjectContextRef.current === subjectContextKey) return;
    subjectContextRef.current = subjectContextKey;
    setSubSelected([]);
    setOpenSubject("");
  }, [checking, subjectContextKey]);

  /* ---- Load stages (once) ---- */
  useEffect(() => {
    if (stages.length > 0) return;
    let cancelled = false;
    void (async () => {
      setLoadingTax(true);
      setTaxError(null);
      try {
        if (!supabaseRef.current) supabaseRef.current = createClient();
        const supabase = supabaseRef.current;
        const { data, error: loadError } = await supabase
          .from("education_stages")
          .select("id, name, code, order_index")
          .order("order_index", { ascending: true });
        if (loadError) throw loadError;
        if (!cancelled) setStages((data ?? []) as StageRow[]);
      } catch (cause) {
        if (!cancelled) {
          console.error('onboarding education stages load failed:', cause);
          setTaxError(locale === 'ar'
            ? 'مش قادرين نحمّل المراحل الدراسية. حاول تاني.'
            : 'We could not load education stages. Please try again.');
        }
      } finally {
        if (!cancelled) setLoadingTax(false);
      }
    })();
    return () => { cancelled = true; };
  }, [stages.length, taxRetry, locale]);

  /* ---- Load grades when stage selected ---- */
  // ضبط أثناء الرندر عند تغيّر المرحلة (نمط React الموصى به بدل setState داخل الـeffect)
  const [prevStageId, setPrevStageId] = useState(stageId);
  if (prevStageId !== stageId) {
    setPrevStageId(stageId);
    if (!stageId) { setGrades([]); setGradeId(null); }
  }

  useEffect(() => {
    if (!stageId) return;
    let cancelled = false;
    void (async () => {
      setLoadingTax(true);
      setTaxError(null);
      try {
        if (!supabaseRef.current) supabaseRef.current = createClient();
        const supabase = supabaseRef.current;
        const { data, error: loadError } = await supabase
          .from("education_grades")
          .select("id, stage_id, name, code, order_index")
          .eq("stage_id", stageId)
          .order("order_index", { ascending: true });
        if (loadError) throw loadError;
        if (!cancelled) setGrades((data ?? []) as GradeRow[]);
      } catch (cause) {
        if (!cancelled) {
          console.error('onboarding education grades load failed:', cause);
          setGrades([]);
          setTaxError(locale === 'ar'
            ? 'مش قادرين نحمّل الصفوف الدراسية. حاول تاني.'
            : 'We could not load grades. Please try again.');
        }
      } finally {
        if (!cancelled) setLoadingTax(false);
      }
    })();
    return () => { cancelled = true; };
  }, [stageId, taxRetry, locale]);

  /* ---- Load tracks for Secondary and Baccalaureate (grades 2/3 only) ---- */
  useEffect(() => {
    if (step !== "track") return;
    if (!stageId || !gradeId || !needsTrack) {
      setTracks([]);
      if (!needsTrack && selectedGrade) setTrackId(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      setLoadingTax(true);
      setTaxError(null);
      try {
        if (!supabaseRef.current) supabaseRef.current = createClient();
        const supabase = supabaseRef.current;
        const { data, error: loadError } = await supabase
          .from("education_tracks")
          .select("id, stage_id, grade_id, name, code")
          .eq("stage_id", stageId)
          .order("name", { ascending: true });
        if (loadError) throw loadError;
        if (!cancelled) {
          setTracks(tracksForGrade((data ?? []) as TrackRow[], selectedStageCode, gradeId, selectedGradeOrder));
        }
      } catch (cause) {
        if (!cancelled) {
          console.error('onboarding education tracks load failed:', cause);
          setTracks([]);
          setTaxError(locale === 'ar'
            ? 'مش قادرين نحمّل الشعب الدراسية. حاول تاني.'
            : 'We could not load tracks. Please try again.');
        }
      } finally {
        if (!cancelled) setLoadingTax(false);
      }
    })();
    return () => { cancelled = true; };
  }, [step, stageId, gradeId, needsTrack, selectedStageCode, selectedGradeOrder, selectedGrade, taxRetry, locale]);

  /* ---- Load subjects when step === "subjects" (same sources AssessmentFlow uses) ---- */
  useEffect(() => {
    if (step !== "subjects" || role !== "student") return;
    void (async () => {
      setLoadingSubs(true);
      try {
        if (!supabaseRef.current) supabaseRef.current = createClient();
        const supabase = supabaseRef.current;
        if (studentType === 'university') {
          /* نفس سياق الأسيسمنت: الجامعة + الكلية أو القسم؛ المستوى والترم اختياريان. */
          setSubOptions(await getUniversitySubjectNames(supabase, {
            universityId,
            facultyId,
            departmentId,
            academicLevelId,
            semesterId,
          }));
        } else {
          if (!(stageId && gradeId)) { setSubOptions([]); return; }
          let ids: string[] = [];
          if (trackId) {
            const { data: curr } = await supabase.from("curricula").select("id").eq("stage_id", stageId).eq("grade_id", gradeId).eq("track_id", trackId);
            ids = ((curr ?? []) as { id: string }[]).map((c) => c.id);
          }
          if (ids.length === 0) {
            /* منهج الصف الأساسي — يغطي الصفوف من غير شعبة + fallback قبل زرع الشعب */
            const { data: base } = await supabase.from("curricula").select("id").eq("stage_id", stageId).eq("grade_id", gradeId).is("track_id", null);
            ids = ((base ?? []) as { id: string }[]).map((c) => c.id);
          }
          if (ids.length === 0) { setSubOptions([]); return; }
          const { data: subs } = await supabase.from("subjects").select("name").in("curriculum_id", ids);
          setSubOptions(((subs ?? []) as { name: string }[]).map((s) => s.name));
        }
      } catch { setSubOptions([]); }
      finally { setLoadingSubs(false); }
    })();
  }, [step, role, studentType, universityId, facultyId, departmentId, academicLevelId, semesterId, stageId, gradeId, trackId]);

  function toggleSub(name: string): void {
    setSubSelected((prev) => (prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name]));
  }

  function addSubCustom(): void {
    const name = subCustom.trim();
    if (!name) return;
    setSubSelected((prev) => (prev.includes(name) ? prev : [...prev, name]));
    setSubCustom("");
  }

  /** التبديل بين المدرسة والجامعة بيمسح البيانات القديمة من السياق الآخر. */
  function selectStudentType(next: "school" | "university"): void {
    if (studentType === next) return;
    setStudentType(next);
    setStageId(null);
    setGrades([]);
    setGradeId(null);
    setTrackId(null);
    setTracks([]);
    setUniversityId(null);
    setFacultyId(null);
    setDepartmentId(null);
    setAcademicLevelId(null);
    setSemesterId(null);
    setCustomUniversity("");
    setCustomFaculty("");
    setCustomDepartment("");
    setSubSelected([]);
    setOpenSubject("");
  }

  /** خطوة المواد: حفظ المواد + المادة المفتوحة + onboarded_at (آخر خطوة في التسجيل)
   *  📓 النوت بوك: المواد اختيارية — ممكن يدخل مساحة العمل فاضي ويبدأ من المصادر. */
  async function saveSubjectsAndContinue(): Promise<void> {
    if (role !== "student" || saving) return;
    const isNotebook = learningPath === "notebook";
    const selected = Array.from(new Set(subSelected.filter((s) => s.trim())));
    if (!isNotebook && selected.length === 0) { setError(locale === "ar" ? "اختر مادة واحدة على الأقل (أو اكتب مادتك)." : "Pick at least one subject (or type yours)."); return; }
    if (!isNotebook && (!openSubject || !selected.includes(openSubject))) { setError(locale === "ar" ? "اختار المادة اللي عايز تفتحها دلوقتي." : "Pick the subject you want to open."); return; }
    if (isNotebook && openSubject && !selected.includes(openSubject)) { setError(locale === "ar" ? "اختار المادة اللي عايز تفتحها دلوقتي." : "Pick the subject you want to open."); return; }
    setSaving(true); setError(null);
    try {
      if (!supabaseRef.current) supabaseRef.current = createClient();
      const supabase = supabaseRef.current;
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) { setError(locale === "ar" ? "غير مصرح." : "Not authorized."); setSaving(false); return; }

      /* 📚 مسار الدروس محتاج config فعلي قبل الداشبورد القديم:
         من غير كده بيعرض كارت «مفيش خطة مذاكرة» بدل الواجهة الرئيسية.
         بنعيد استخدام أي config موجود للمادة نفسها، أو نعمل واحد بسيط من غير AI أو كويز. */
      let lessonsConfigId: string | null = null;
      if (learningPath === "lessons") {
        const subjectName = openSubject.trim();
        const { data: existingConfigs, error: configLookupError } = await supabase
          .from("study_configs")
          .select("id")
          .eq("user_id", auth.user.id)
          .eq("subject", subjectName)
          .order("created_at", { ascending: false })
          .limit(1);
        if (configLookupError) throw configLookupError;
        lessonsConfigId = existingConfigs?.[0]?.id ?? null;
        if (!lessonsConfigId) {
          const { data: newConfig, error: configInsertError } = await supabase
            .from("study_configs")
            .insert({
              user_id: auth.user.id,
              subject: subjectName,
              category: "دراسة أكاديمية",
              days_count: 7,
              curriculum_level: "intermediate",
              focus_topics: selected.slice(0, 10),
              curriculum_version: 1,
            })
            .select("id")
            .single();
          if (configInsertError) throw configInsertError;
          lessonsConfigId = newConfig.id;
        }
      }

      const { error: upErr } = await supabase
        .from("profiles")
        .update({
          subjects: selected,
          subject: openSubject || null,
          onboarded_at: new Date().toISOString(),
          ...(lessonsConfigId ? { active_config_id: lessonsConfigId } : {}),
        })
        .eq("id", auth.user.id);
      if (upErr) {
        console.error("subjects upsert failed:", upErr.message);
        setError(locale === "ar" ? "حفظ فشل." : "Save failed.");
        setSaving(false); return;
      }
      const { error: metadataError } = await supabase.auth.updateUser({
        data: { role: "student", onboarded_at: new Date().toISOString() },
      });
      if (metadataError) console.error("metadata sync (non-blocking):", metadataError.message);
      setSaving(false);
      /* في وضع تعديل النظام: بعد مراجعة المواد نرجعه للصفحة بتاعه من غير كويز تاني. */
      if (editMode) {
        router.replace(learningPath === "notebook" ? "/dashboard/workspace" : "/dashboard");
        router.refresh();
        return;
      }
      if (learningPath === "notebook") {
        /* 🎯 مسار النوت بوك — المواد آخر خطوة: دخول مباشر على مساحة العمل
           بكل أدوات الشرح ونظام النوت بوك، من غير كويز تحديد المستوى. */
        router.push("/dashboard/workspace");
        router.refresh();
      } else if (learningPath === "lessons") {
        /* 📚 مسار الدروس: المواد بتتسجل مرة واحدة، وبعدها الداشبورد القديم
           بيفتح مباشرة من غير إعادة تحديد البيانات في AssessmentFlow. */
        router.replace("/dashboard");
        router.refresh();
      } else {
        setStep("assess");
      }
    } catch {
      setError(locale === "ar" ? "حصلت مشكلة." : "Something went wrong.");
      setSaving(false);
    }
  }

  /* ---- Persist (server-side) ---- */
  async function persist(data: {
    persona: "student" | "grad" | "freelancer";
    studentType?: "school" | "university" | null;
    stageId?: string | null;
    gradeId?: string | null;
    trackId?: string | null;
    universityId?: string | null;
    facultyId?: string | null;
    departmentId?: string | null;
    academicLevelId?: string | null;
    semesterId?: string | null;
    /** إدخال حر — لما الجامعة/الكلية/التخصص مش موجودين في الـtaxonomy */
    customUniversity?: string | null;
    customFaculty?: string | null;
    customDepartment?: string | null;
    onboardedAtIso: string;
    /** تخطي: حفظ persona + onboarded_at بس — بدون تحقق من التصنيفات وبدون بيانات دراسية. */
    minimal?: boolean;
    /** خطوة المواد بتكتب onboarded_at بعدين — الطالب في نص التدفّق من غيرها عشان
        الريفريش في النص يرجّعه لخطوة المواد مش ينقله للداشبورد وهو ناقص. */
    setOnboarded?: boolean;
    /** 🎯 مسار التعلّم — undefined = متلمسوش (مفيش تغيير)، null = «حددني بعدين». */
    learningPath?: LearningPath | null;
  }): Promise<{ ok: boolean; error?: string }> {
    if (!supabaseRef.current) supabaseRef.current = createClient();
    const supabase = supabaseRef.current;
    const { data: auth } = await supabase.auth.getUser();
    const user = auth.user;
    if (!user) return { ok: false, error: locale === "ar" ? "غير مصرح." : "Not authorized." };

    /* Server-side validation: role must match allowed set */
    const allowedPersona: string[] = ["student", "grad", "freelancer"];
    if (!allowedPersona.includes(data.persona)) return { ok: false, error: locale === "ar" ? "دور غير صالح." : "Invalid role." };

    if (data.minimal) {
      /* تخطي — مفيش بيانات دراسية خالص: الطالب يدخل الداشبورد على طول */
      const { error: upErr } = await supabase
        .from("profiles")
        .upsert(
          {
            id: user.id,
            persona: data.persona,
            onboarded_at: data.onboardedAtIso,
            ...(data.learningPath !== undefined ? { learning_path: data.learningPath } : {}),
          },
          { onConflict: "id" },
        );
      if (upErr) {
        console.error("onboarding minimal upsert failed:", upErr.message);
        return { ok: false, error: locale === "ar" ? "حفظ فشل." : "Save failed." };
      }
      const { error: metadataError } = await supabase.auth.updateUser({
        data: { role: data.persona === "grad" ? "graduate" : data.persona, onboarded_at: data.onboardedAtIso },
      });
      if (metadataError) console.error("metadata sync (non-blocking):", metadataError.message);
      return { ok: true };
    }

    /* If university student: verify university taxonomy IDs */
    if (data.persona === "student" && data.studentType === 'university') {
      if (data.universityId) {
        const { data: uRow } = await supabase.from("universities").select("id, code").eq("id", data.universityId).maybeSingle();
        if (!uRow) return { ok: false, error: locale === "ar" ? "جامعة غير صالحة." : "Invalid university." };
      }
      if (data.facultyId) {
        const { data: fRow } = await supabase.from("university_faculties").select("id, university_id").eq("id", data.facultyId).maybeSingle();
        if (!fRow || (data.universityId && fRow.university_id !== data.universityId)) return { ok: false, error: locale === "ar" ? "كلية لا تتوافق." : "Faculty does not match." };
      }
      if (data.departmentId) {
        const { data: dRow } = await supabase.from("university_departments").select("id, faculty_id").eq("id", data.departmentId).maybeSingle();
        if (!dRow || (data.facultyId && dRow.faculty_id !== data.facultyId)) return { ok: false, error: locale === "ar" ? "قسم لا يتوافق." : "Department does not match." };
      }
      if (data.academicLevelId) {
        const { data: lRow } = await supabase.from("university_levels").select("id, code").eq("id", data.academicLevelId).maybeSingle();
        if (!lRow) return { ok: false, error: locale === "ar" ? "مستوى غير صالح." : "Invalid level." };
      }
      if (data.semesterId) {
        const { data: sRow } = await supabase.from("university_semesters").select("id, code").eq("id", data.semesterId).maybeSingle();
        if (!sRow) return { ok: false, error: locale === "ar" ? "ترم غير صالح." : "Invalid semester." };
      }
    }

    /* If student and stage selected, verify IDs belong to valid taxonomy relations */
    if (data.persona === "student" && data.studentType !== 'university' && data.stageId) {
      const { data: sRow } = await supabase.from("education_stages").select("id, code").eq("id", data.stageId).maybeSingle();
      if (!sRow) return { ok: false, error: locale === "ar" ? "مرحلة غير صالحة." : "Invalid stage." };
      if (!isSchoolStageCode(sRow.code)) {
        return { ok: false, error: sRow.code === "UNIVERSITY"
          ? (locale === "ar" ? "الجامعة لها بياناتها الخاصة — اختار طالب جامعة." : "University students use the university details form.")
          : (locale === "ar" ? "مرحلة غير موجودة." : "Stage not found.") };
      }
      let gradeOrder: number | null = null;
      if (data.gradeId) {
        const { data: gRow } = await supabase.from("education_grades").select("id, stage_id, order_index").eq("id", data.gradeId).maybeSingle();
        if (!gRow || gRow.stage_id !== data.stageId) return { ok: false, error: locale === "ar" ? "صف لا يتوافق مع المرحلة." : "Grade does not match stage." };
        gradeOrder = gRow.order_index;
      }
      if (data.trackId) {
        if (!data.gradeId || !isTrackStageCode(sRow.code)) return { ok: false, error: locale === "ar" ? "الشعبة أو المسار غير مناسب للمرحلة." : "Track does not match stage." };
        const { data: tRow } = await supabase.from("education_tracks").select("id, stage_id, grade_id").eq("id", data.trackId).maybeSingle();
        if (!tRow || tRow.stage_id !== data.stageId) return { ok: false, error: locale === "ar" ? "مسار لا يتوافق." : "Track does not match stage." };
        if (tRow.grade_id && tRow.grade_id !== data.gradeId) return { ok: false, error: locale === "ar" ? "المسار لا يتوافق مع الصف المختار." : "Track does not match grade." };
        if (!trackRequiredForGrade(sRow.code, gradeOrder)) return { ok: false, error: locale === "ar" ? "الصف الأول عام — لا يحتاج شعبة." : "The first year does not require a track." };
      }
    }

    const fields: Record<string, unknown> = {
      persona: data.persona,
    };
    if (data.setOnboarded !== false) fields.onboarded_at = data.onboardedAtIso;
    /* 🎯 مسار التعلّم — بيتكتب مع أي حفظ لما يكون متحدد (حتى «حددني بعدين» = null صريح) */
    if (data.learningPath !== undefined) fields.learning_path = data.learningPath;
    // School student: existing taxonomy
    if (data.persona === "student" && data.studentType !== 'university') {
      fields.education_stage_id = data.stageId ?? null;
      fields.education_grade_id = data.gradeId ?? null;
      fields.education_track_id = data.trackId ?? null;
      fields.university_id = null;
      fields.faculty_id = null;
      fields.department_id = null;
      fields.academic_level_id = null;
      fields.semester_id = null;
      fields.custom_university = null;
      fields.custom_faculty = null;
      fields.custom_department = null;
    }
    // University student: university taxonomy (new in 2.6B) + free-text fallbacks (157)
    if (data.persona === "student" && data.studentType === 'university') {
      fields.university_id = data.universityId ?? null;
      fields.faculty_id = data.facultyId ?? null;
      fields.department_id = data.departmentId ?? null;
      fields.academic_level_id = data.academicLevelId ?? null;
      fields.semester_id = data.semesterId ?? null;
      fields.custom_university = data.customUniversity?.trim() || null;
      fields.custom_faculty = data.customFaculty?.trim() || null;
      fields.custom_department = data.customDepartment?.trim() || null;
      // Keep old fields null for university students to avoid cross-contamination
      fields.education_stage_id = null;
      fields.education_grade_id = null;
      fields.education_track_id = null;
    }
    // Graduate / freelancer: clear both
    if (data.persona !== "student") {
      fields.education_stage_id = null;
      fields.education_grade_id = null;
      fields.education_track_id = null;
      fields.university_id = null;
      fields.faculty_id = null;
      fields.department_id = null;
      fields.academic_level_id = null;
      fields.semester_id = null;
      fields.custom_university = null;
      fields.custom_faculty = null;
      fields.custom_department = null;
    }

    const { error: upErr } = await supabase
      .from("profiles")
      .upsert({ id: user.id, ...fields }, { onConflict: "id" });
    if (upErr) {
      console.error("onboarding upsert failed:", upErr.message);
      return { ok: false, error: locale === "ar" ? "حفظ فشل." : "Save failed." };
    }
    /* metadata هو مجرد hint للـproxy. أثناء الاستكمال نمسح الأثر القديم
       من محاولات سابقة، ونكتبه فقط بعد الإنهاء الفعلي في خطوة المواد. */
    const { error: metadataError } = await supabase.auth.updateUser({
      data: {
        role: data.persona === "grad" ? "graduate" : data.persona,
        onboarded_at: data.setOnboarded === false ? null : data.onboardedAtIso,
      },
    });
    if (metadataError) console.error("metadata sync (non-blocking):", metadataError.message);
    return { ok: true };
  }

  /* ---- حمولة الحفظ المشتركة (الإنهاء + الحفظ التلقائي) ---- */
  function buildAcademicPayload() {
    /* الحالة هي مصدر الحقيقة بعد قراءة pendingStudentType على mount.
       قراءة التخزين تاني هنا كانت ممكن ترجّع اختيار قديم بعد ما الطالب
       يغيّر النظام أو يمسح الجامعة، فتبقى المواد من سياق تاني. */
    const studentTypeParam = studentType;
    /* University fields come from the current form state. Pending localStorage values
       are copied into state on mount; using them again here would resurrect an old
       selection after the student changes or clears the university. */
    const persona: "student" | "grad" | "freelancer" = role === "graduate" ? "grad" : role;
    return {
      persona,
      learningPath: learningPath,
      studentType: studentTypeParam,
      stageId: (role === "student" && studentTypeParam !== 'university') ? stageId : null,
      gradeId: (role === "student" && studentTypeParam !== 'university') ? gradeId : null,
      trackId: (role === "student" && studentTypeParam !== 'university' && isTrackStageCode(selectedStageCode) && gradeId) ? trackId : null,
      universityId: studentTypeParam === 'university' ? universityId : null,
      facultyId: studentTypeParam === 'university' ? facultyId : null,
      departmentId: studentTypeParam === 'university' ? departmentId : null,
      academicLevelId: studentTypeParam === 'university' ? academicLevelId : null,
      semesterId: studentTypeParam === 'university' ? semesterId : null,
      customUniversity: studentTypeParam === 'university' ? customUniversity : null,
      customFaculty: studentTypeParam === 'university' ? customFaculty : null,
      customDepartment: studentTypeParam === 'university' ? customDepartment : null,
    };
  }

  /* الحفظ التلقائي — كل خطوة بتتحفظ فورًا بدون onboarded_at:
     refresh في نص التدفّق بيرجّع المستخدم لنفس المكان، والـpersona
     بيتكتب بدري فالأسسمنت مش بيسأل «إنت إيه؟» تاني (مفيش خطوات مكررة). */
  async function saveProgressNow(): Promise<boolean> {
    if (saving) return false;
    setSaving(true); setError(null);
    const { ok, error: err } = await persist({ ...buildAcademicPayload(), onboardedAtIso: new Date().toISOString(), setOnboarded: false });
    setSaving(false);
    if (!ok) {
      console.error("onboarding progress save failed:", err);
      setError(err || (locale === "ar" ? "حفظ فشل. جرّب تاني." : "Save failed. Try again."));
    }
    return ok;
  }

  async function finish(): Promise<void> {
    setSaving(true); setError(null);
    const p = buildAcademicPayload();
    /* التحقق الكامل بس عند الإنهاء — الحفظ التلقائي بيقبل بيانات ناقصة */
    if (role === "student" && p.studentType !== 'university' && !p.stageId) { setError(locale === "ar" ? "اختر المرحلة." : "Select stage."); setSaving(false); return; }
    if (role === "student" && p.studentType !== 'university' && p.stageId && !p.gradeId) { setError(locale === "ar" ? "اختر الصف." : "Select grade."); setSaving(false); return; }
    if (role === "student" && p.studentType !== 'university' && needsTrack && tracks.length > 0 && !p.trackId) { setError(locale === "ar" ? "اختر الشعبة أو المسار." : "Select a track."); setSaving(false); return; }
    if (role === "student" && p.studentType === 'university' && !(p.universityId || customUniversity.trim())) { setError(locale === "ar" ? "اختر الجامعة أو اكتب اسمها." : "Select a university or type its name."); setSaving(false); return; }
    if (role === "student" && p.studentType === 'university' && !((p.facultyId || customFaculty.trim()) || (p.departmentId || customDepartment.trim()))) { setError(locale === "ar" ? "اختار الكلية أو التخصص (أو اكتبهم بنفسك)." : "Choose a faculty or major (or type it yourself)."); setSaving(false); return; }
    const { ok, error: err } = await persist({ ...p, onboardedAtIso: new Date().toISOString(), setOnboarded: false });
    if (!ok) {
      setError(err || (locale === "ar" ? "حصلت مشكلة." : "Something went wrong."));
      setSaving(false); return;
    }
    /* الخطوة التالية: الطالب → خطوة المواد (onboarded_at بيتكتب فيها). غير الطالب → الأسسمنت على طول. */
    setSaving(false);
    setStep(role === "student" ? "subjects" : "assess");
  }

  /**
   * تخطي — من أي خطوة: حفظ بسيط (persona + onboarded_at بس) ودخول مباشر
   * للداشبورد بدون خطط ولا إدخال بيانات. بيتجاوز تحقق بيانات الجامعة اللي
   * كان بيسبب حلقة مقفولة للجامعي مع التخطي القديم.
   */
  async function skipAll(): Promise<void> {
    setSaving(true); setError(null);
    const iso = new Date().toISOString();
    const persona: "student" | "grad" | "freelancer" = role === "graduate" ? "grad" : role;
    const { ok, error: err } = await persist({
      persona,
      studentType: null,
      stageId: null,
      gradeId: null,
      trackId: null,
      universityId: null,
      facultyId: null,
      departmentId: null,
      academicLevelId: null,
      semesterId: null,
      onboardedAtIso: iso,
      minimal: true,
    });
    if (!ok) {
      setError(err || (locale === "ar" ? "حصلت مشكلة." : "Something went wrong."));
      setSaving(false); return;
    }
    const next = currentNext();
    router.push(next || landingHome(role, learningPath));
    router.refresh();
  }

  /* ---- Back navigation ---- */
  function goBack(): void {
    if (step === "path") { setStep("role"); setLearningPath(null); }
    else if (step === "stage") { setStep("path"); setStageId(null); }
    else if (step === "grade") { setStep("stage"); setGradeId(null); }
    else if (step === "track") { setStep("grade"); setTrackId(null); }
    else if (step === "subjects") {
      if (learningPath === "notebook") setStep("path");
      else if (studentType === "university") setStep("stage");
      else if (needsTrack) setStep("track");
      else if (gradeId) setStep("grade");
      else setStep("stage");
    }
    else if (step === "assess") { setStep(role === "student" ? "subjects" : "role"); }
  }

  /* ---- Progress indicator: ٥ خطوات معنونة للطالب — تعليمات واضحة وهو بيسجل ---- */
  const progressSteps: { key: string; labelAr: string; labelEn: string; covers: StepKey[] }[] = [
    { key: "who", labelAr: "إنت إيه؟", labelEn: "Who you are", covers: ["role"] },
    { key: "path", labelAr: "مسارك", labelEn: "Your path", covers: ["path"] },
    { key: "academic", labelAr: "بياناتك الدراسية", labelEn: "Academic info", covers: ["stage", "grade", "track"] },
    { key: "subjects", labelAr: "موادك", labelEn: "Your subjects", covers: ["subjects"] },
    { key: "assess", labelAr: "تحديد مستواك", labelEn: "Assessment", covers: ["assess"] },
  ];
  const visibleProgress = progressSteps.filter((s) => {
    if (role !== "student" && s.key === "academic") return false;
    /* 📓 النوت بوك: مفيش بيانات دراسية ولا تحديد مستوى — رحلته مختلفة */
    if (role === "student" && learningPath === "notebook" && (s.key === "academic" || s.key === "assess")) return false;
    if (role === "student" && learningPath === "lessons" && s.key === "assess") return false;
    return true;
  });
  const activeIndex = visibleProgress.findIndex((s) => s.covers.includes(step));

  /* 📓 ضمانة مزدوجة — طالب النوت بوك مستحيل يشوف شاشة تحديد المستوى:
     أي وصول ليها (لخبطة resume، رابط قديم، ?step=assess) بيتحول لمساحة العمل فورًا. */
  useEffect(() => {
    if (step === "assess" && role === "student" && learningPath === "notebook") {
      router.replace("/dashboard/workspace");
    }
  }, [step, role, learningPath, router]);

  /* لو رجعنا لخطوة التراك لصف لا يحتاجها (أول ثانوي/بكالوريا أو أي مرحلة عادية),
     نكمّل للمواد مباشرة بدل شاشة فاضية. */
  useEffect(() => {
    if (step === "track" && role === "student" && selectedGrade && !needsTrack) {
      setStep("subjects");
    }
  }, [step, role, selectedGrade, needsTrack]);

  if (checking) {
    return (
      <div className="auth auth--form-first" dir={locale === "ar" ? "rtl" : "ltr"}>
        <div className="auth-main"><p className="mono muted">{t.login_loading}</p></div>
      </div>
    );
  }

  /* الخطوة ٣ — تحديد المستوى: الأسسمنت مدموج هنا (نفس الصفحة — مفيش صفحة assessment منفصلة) */
  if (step === "assess") {
    return (
      <div className="auth auth--form-first" dir={locale === "ar" ? "rtl" : "ltr"}>
        <aside className="auth-aside ruled"><BrandLock /></aside>
        <div className="auth-main">
          <div className="auth-form stack" style={{ gap: "20px" }}>
            <div className="onb-brand-mobile"><BrandLock /></div>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <p className="small muted" style={{ margin: 0 }}>
              {locale === "ar" ? "الخطوة ٣ من ٣ — تحديد مستواك" : "Step 3 of 3 — Assessment"}
            </p>
            <button
              type="button"
              className="small muted"
              style={{ background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }}
              onClick={() => {
                const next = currentNext();
                router.push(next || landingHome(role, learningPath));
                router.refresh();
              }}
            >
              {locale === "ar" ? "تخطّي — ادخل الداشبورد على طول" : "Skip — go to dashboard"}
            </button>
            </div>
            <AssessmentFlow embedded />
          </div>
        </div>
      </div>
    );
  }


  const isStudent = role === "student";
  const selectedUniversityName = uniData.universities.find((university) => university.id === universityId)?.name || customUniversity.trim();
  const selectedFacultyName = uniData.faculties.find((faculty) => faculty.id === facultyId)?.name || customFaculty.trim();
  const selectedDepartmentName = uniData.departments.find((department) => department.id === departmentId)?.name || customDepartment.trim();
  const universitySummary = [selectedFacultyName, selectedDepartmentName].filter(Boolean).join(" / ");
  const selectedUniversityFaculties = universityId
    ? uniData.faculties.filter((faculty) => faculty.university_id === universityId)
    : [];
  const selectedUniversityDepartments = universityId
    ? uniData.departments.filter((department) => {
        const faculty = uniData.faculties.find((item) => item.id === department.faculty_id);
        return faculty?.university_id === universityId && (!facultyId || department.faculty_id === facultyId);
      })
    : [];
  /* الثانوية والبكالوريا: الصف الأول عام، والصف الثاني والثالث بيحتاجوا شعبة/مسار. */
  const showTrackStep = isStudent && !!stageId && !!gradeId && step === "track";
  const showTrack = needsTrack;

  return (
    <div className="auth auth--form-first" dir={locale === "ar" ? "rtl" : "ltr"}>
      <aside className="auth-aside ruled">
        <BrandLock />
        <div className="stack" style={{ gap: "16px" }}>
          <h1 className="h2" style={{ maxWidth: "18ch" }}>
            {t.login_title_a} <span className="mark">{t.login_title_mark}</span>
          </h1>
          <p className="lede">{t.login_subtitle}</p>
        </div>
        <Link href="/" className="mono muted" style={{ textDecoration: "none" }}>
          ← {t.login_back}
        </Link>
      </aside>

      <div className="auth-main">
        <div className="auth-form stack" style={{ gap: "20px" }}>
          {/* البراند على الموبايل — العمود الجانبي مخبي تحت 900px عشان الفورم يبقى الأول */}
          <div className="onb-brand-mobile"><BrandLock /></div>
          {/* Progress — خطوات معنونة */}
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div className="row" style={{ gap: "10px", alignItems: "center" }} aria-label="Progress" role="status">
              {visibleProgress.map((s, i) => {
                const active = i === activeIndex;
                const done = i < activeIndex;
                return (
                  <span
                    key={s.key}
                    className="row"
                    style={{
                      gap: "6px", alignItems: "center",
                      color: active ? "var(--ink)" : "var(--muted)",
                      fontWeight: active ? 700 : 400,
                      fontSize: ".82rem",
                    }}
                    aria-current={active ? "step" : undefined}
                  >
                    <span
                      style={{
                        width: "22px", height: "22px", borderRadius: "50%", flex: "none",
                        border: `2px solid ${done || active ? "var(--ink)" : "var(--rule-strong)"}`,
                        background: done ? "var(--ink)" : "transparent",
                        color: done ? "#fff" : active ? "var(--ink)" : "var(--muted)",
                        fontSize: ".72rem", display: "inline-grid", placeItems: "center",
                      }}
                    >{done ? "✓" : i + 1}</span>
                    <span className="small">{locale === "ar" ? s.labelAr : s.labelEn}</span>
                    {i < visibleProgress.length - 1 && <span aria-hidden="true" className="muted" style={{ marginInlineStart: "4px" }}>←</span>}
                  </span>
                );
              })}
            </div>
            <TopControls />
          </div>
          <p className="small muted" style={{ margin: 0 }} role="note">
            {locale === "ar"
              ? `خطوة ${activeIndex + 1} من ${visibleProgress.length} — تقدر في أي وقت تدخل الداشبورد على طول من «تخطّي» تحت.`
              : `Step ${activeIndex + 1} of ${visibleProgress.length} — you can jump straight to the dashboard anytime with "Skip" below.`}
          </p>

          {error && (
            <div className="notice notice-error" role="alert">
              {error}
            </div>
          )}
          {taxError && (step === 'stage' || step === 'grade' || step === 'track') && (
            <div className="notice notice-error row" role="alert" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>{taxError}</span>
              <button
                type="button"
                className="small muted"
                style={{ background: 'none', border: 0, padding: 0, font: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}
                onClick={() => setTaxRetry((value) => value + 1)}
              >
                {locale === 'ar' ? 'إعادة المحاولة' : 'Try again'}
              </button>
            </div>
          )}
          {uniError && step === 'stage' && studentType === 'university' && (
            <div className="notice notice-error row" role="alert" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>{uniError}</span>
              <button
                type="button"
                className="small muted"
                style={{ background: 'none', border: 0, padding: 0, font: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}
                onClick={() => setUniRetry((value) => value + 1)}
              >
                {locale === 'ar' ? 'إعادة المحاولة' : 'Try again'}
              </button>
            </div>
          )}

          {/* STEP 1 — ROLE */}
          {step === "role" && (
            <>
              <h2 className="h3" style={{ margin: 0 }}>
                {locale === "ar" ? "👋 خلينا نجهز Magiclly ليك" : "👋 Let’s set up Magiclly for you"}
              </h2>
              <p className="small muted" style={{ margin: 0 }}>
                {locale === "ar" ? "إنت إيه؟ اختر اللي يناسبك." : "What are you? Choose what fits you."}
              </p>
              <div className="stack" style={{ gap: "10px" }} role="radiogroup" aria-label={locale === "ar" ? "الدور" : "Role"}>
                {[
                  { id: "school", emoji: "🏫", label: locale === "ar" ? "طالب مدرسة" : "School student", desc: locale === "ar" ? "مرحلة + صف" : "Stage + grade" },
                  { id: "university", emoji: "🎓", label: locale === "ar" ? "طالب جامعة" : "University student", desc: locale === "ar" ? "جامعة + كلية + تخصص" : "University + faculty + major" },
                  { id: "graduate" as Role, emoji: "🎓", label: locale === "ar" ? "خريج" : "Graduate", desc: locale === "ar" ? "تحديد مستوى على طول" : "Straight to assessment" },
                  { id: "freelancer" as Role, emoji: "💻", label: "Freelancer", desc: locale === "ar" ? "بدون مرحلة دراسية" : "No education stage" },
                ].map((opt) => {
                  const optRole: Role = (opt.id === "school" || opt.id === "university") ? "student" : (opt.id as Role);
                  const selected = role === optRole && (optRole !== "student" || studentType === opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setRole(optRole);
                        if (opt.id === "school" || opt.id === "university") selectStudentType(opt.id);
                        else setStudentType(null);
                      }}
                      className="row"
                      style={{
                        gap: "12px", padding: "14px 16px",
                        background: selected ? "color-mix(in srgb, var(--marker) 14%, transparent)" : "var(--paper)",
                        border: `1.5px solid ${selected ? "var(--ink)" : "var(--rule-strong)"}`,
                        borderRadius: "var(--r-sm)", cursor: "pointer", font: "inherit",
                        color: "inherit", textAlign: "start",
                      }}
                    >
                      <span style={{ fontSize: "1.5rem", lineHeight: 1.2 }}>{opt.emoji}</span>
                      <span className="stack" style={{ gap: 0 }}>
                        <b style={{ fontFamily: "var(--font-display)" }}>{opt.label}</b>
                        <span className="small muted">{opt.desc}</span>
                      </span>
                      <span aria-hidden="true" style={{
                        marginInlineStart: "auto", width: "22px", height: "22px", borderRadius: "50%",
                        display: "grid", placeItems: "center", border: "1.5px solid var(--rule-strong)",
                        background: selected ? "var(--ink)" : "transparent", color: selected ? "var(--paper-2)" : "transparent", flex: "none",
                      }}>{selected ? "✓" : ""}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="btn btn-marker btn-block"
                onClick={() => {
                  /* الحفظ التلقائي من أول خطوة: الـpersona بيتكتب قبل الانتقال —
                     عشان الأسسمنت (وأي refresh) يعرف مين المستخدم من غير إعادة سؤال.
                     🎯 الطالب → خطوة «مسارك» الأولى (هجرة 183) قبل البيانات الدراسية. */
                  if (role === "student") { void (async () => { if (await saveProgressNow()) setStep("path"); })(); }
                  else { void finish(); }
                }}
                disabled={saving}
              >
                {saving ? t.login_loading : (locale === "ar" ? "استمر" : "Continue")}
              </button>
              <button type="button" className="small muted" style={{ alignSelf: "center", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }} onClick={skipAll} disabled={saving}>
                {locale === "ar" ? "تخطّي — ادخل الداشبورد على طول" : "Skip — go to dashboard"}
              </button>
            </>
          )}

          {/* STEP 2 — PATH 🎯 — مسار التعلّم: أول سؤال حقيقي بعد الهوية (هجرة 183).
              مفيش قفل — المسار مجرد «الصفحة اللي بتستقبلك» وبيتغير من الإعدادات. */}
          {step === "path" && (
            <>
              <h2 className="h3" style={{ margin: 0 }}>
                {editMode
                  ? (locale === "ar" ? "🔄 غيّر نظامك" : "🔄 Change your system")
                  : (locale === "ar" ? "🎯 عايز تستخدم Magiclly إزاي؟" : "🎯 How do you want to use Magiclly?")}
              </h2>
              <p className="small muted" style={{ margin: 0 }}>
                {editMode
                  ? (locale === "ar"
                    ? "اختار النظام الجديد — بعد كده هتعدي على موادك تاني وهنوصلك للصفحة بتاعته."
                    : "Pick the new system — you'll review your subjects next, then we'll take you there.")
                  : (locale === "ar"
                    ? "اختر مسارك — دي الصفحة اللي هنفتحها لك. تقدر تغيّره في أي وقت، وكل حاجة هتفضل متاحة."
                    : "Pick your path — it only decides your landing page. Change it anytime; everything stays available.")}
              </p>
              <div className="stack" style={{ gap: "10px" }} role="radiogroup" aria-label={locale === "ar" ? "مسارك" : "Your path"}>
                {[
                  {
                    id: "notebook" as LearningPath,
                    emoji: "📓",
                    label: locale === "ar" ? "نظام النوت بوك" : "Notebook system",
                    desc: locale === "ar"
                      ? "ارفع محاضرتك وملفاتك — والمساعد والأدوات كلها عليها: ملخص، كروت مراجعة، بودكاست، وامتحان"
                      : "Upload your lectures — mentor, flashcards, podcast and exams on top of them",
                  },
                  {
                    id: "lessons" as LearningPath,
                    emoji: "📚",
                    label: locale === "ar" ? "الدروس والخطة والمراحل" : "Lessons & study plan",
                    desc: locale === "ar"
                      ? "خطة مذاكرة ودروس مرتبة بمراحل — النظام يوصلك إنت وصلت لفين وإيه اللي جاي"
                      : "An organized study plan with stages — the system tracks where you are",
                  },
                  {
                    id: "social" as LearningPath,
                    emoji: "👥",
                    label: locale === "ar" ? "تعلّم مع أصحابك" : "Learn with friends",
                    desc: locale === "ar"
                      ? "غرف مذاكرة جماعية، مسابقات، ومجتمع طلاب يساعدوا بعض"
                      : "Group study rooms, competitions, and a student community",
                  },
                ].map((opt) => {
                  const selected = learningPath === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setLearningPath(opt.id)}
                      className="row"
                      style={{
                        gap: "12px", padding: "14px 16px",
                        background: selected ? "color-mix(in srgb, var(--marker) 14%, transparent)" : "var(--paper)",
                        border: `1.5px solid ${selected ? "var(--ink)" : "var(--rule-strong)"}`,
                        borderRadius: "var(--r-sm)", cursor: "pointer", font: "inherit",
                        color: "inherit", textAlign: "start",
                      }}
                    >
                      <span style={{ fontSize: "1.5rem", lineHeight: 1.2 }}>{opt.emoji}</span>
                      <span className="stack" style={{ gap: 0 }}>
                        <b style={{ fontFamily: "var(--font-display)" }}>{opt.label}</b>
                        <span className="small muted">{opt.desc}</span>
                      </span>
                      <span aria-hidden="true" style={{
                        marginInlineStart: "auto", width: "22px", height: "22px", borderRadius: "50%",
                        display: "grid", placeItems: "center", border: "1.5px solid var(--rule-strong)",
                        background: selected ? "var(--ink)" : "transparent", color: selected ? "var(--paper-2)" : "transparent", flex: "none",
                      }}>{selected ? "✓" : ""}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="btn btn-marker btn-block"
                disabled={saving}
                onClick={() => {
                  /* المسار بيتحفظ فورًا (حتى قبل باقي البيانات) — أي refresh بيرجّعه صح،
                     والتوجيه النهائي بعد الأسسمنت بيقراه من البروفايل.
                     📓 النوت بوك نظام مستقل: مفيش مرحلة ولا صف ولا جامعة — المواد على طول. */
                  void (async () => { if (await saveProgressNow()) setStep(role === "student" ? (learningPath === "notebook" ? "subjects" : "stage") : "assess"); })();
                }}
              >
                {saving
                  ? t.login_loading
                  : (locale === "ar" ? (editMode ? "استمر" : "استمر — آخر خطوة وهنبدأ 🚀") : "Continue")}
              </button>
              <button
                type="button"
                className="small muted"
                style={{ alignSelf: "center", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }}
                onClick={() => {
                  /* «حددني بعدين» — null صريح بيتحفظ، والوصول يفضل الافتراضي */
                  setLearningPath(null);
                  void (async () => { if (await saveProgressNow()) setStep(role === "student" ? "stage" : "assess"); })();
                }}
                disabled={saving}
              >
                {locale === "ar" ? "مش متأكد — حددلي بعدين" : "Not sure — decide later"}
              </button>
              {editMode && role === "student" && (
                <button type="button" className="small muted" style={{ alignSelf: "center", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }} onClick={() => setStep("stage")} disabled={saving}>
                  {locale === "ar" ? "تغيير البيانات الدراسية (المرحلة أو الجامعة)" : "Change academic details"}
                </button>
              )}
              <button type="button" className="small muted" style={{ alignSelf: "center", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }} onClick={() => { if (editMode) router.push("/dashboard/settings"); else setStep("role"); }} disabled={saving}>
                {locale === "ar" ? "← رجوع" : "← Back"}
              </button>
            </>
          )}

          {/* اختيار نوع الطالب ظاهر في نفس الخطوة عشان المدرسة والجامعة متبقاش شاشة واحدة فقط */}
          {step === "stage" && isStudent && (
            <div className="row" style={{ gap: "8px", flexWrap: "wrap" }} role="group" aria-label={locale === "ar" ? "نوع الطالب" : "Student type"}>
              <button type="button" className="chip" aria-pressed={studentType === "school"} onClick={() => selectStudentType("school")}>
                🏫 {locale === "ar" ? "طالب مدرسة" : "School student"}
              </button>
              <button type="button" className="chip" aria-pressed={studentType === "university"} onClick={() => selectStudentType("university")}>
                🎓 {locale === "ar" ? "طالب جامعة" : "University student"}
              </button>
            </div>
          )}

          {/* STEP 3 — STAGE (school student only — الجامعي له شاشة بيانات الجامعة لوحده) */}
          {step === "stage" && isStudent && studentType !== 'university' && (
            <>
              <h2 className="h3" style={{ margin: 0 }}>
                {locale === "ar" ? "إيه مرحلتك الدراسية؟" : "What is your education stage?"}
              </h2>
              <p className="small muted" style={{ margin: 0 }}>
                {locale === "ar" ? "من قاعدة البيانات — لا تعتمد على أسماء ثابتة." : "From the database — not hardcoded names."}
              </p>
              {loadingTax && schoolStages.length === 0 ? (
                <p className="mono muted">{t.login_loading}</p>
              ) : (
                <div className="stack" style={{ gap: "10px" }} role="radiogroup" aria-label={locale === "ar" ? "المرحلة" : "Education stage"}>
                  {schoolStages.map((s) => {
                    const selected = stageId === s.id;
                    return (
                      <button key={s.id} type="button" role="radio" aria-checked={selected}
                        onClick={() => { setStageId(s.id); setGrades([]); setGradeId(null); setTrackId(null); setTracks([]); }}
                        className="row" style={{
                          gap: "12px", padding: "14px 16px", borderRadius: "var(--r-sm)",
                          border: `1.5px solid ${selected ? "var(--ink)" : "var(--rule-strong)"}`,
                          background: selected ? "color-mix(in srgb, var(--marker) 14%, transparent)" : "var(--paper)",
                          cursor: "pointer", font: "inherit", color: "inherit", textAlign: "start",
                        }}>
                        <b style={{ fontFamily: "var(--font-display)", fontSize: "1.05rem" }}>{educationStageLabel(s, locale === "ar" ? "ar" : "en")}</b>
                      </button>
                    );
                  })}
                  {schoolStages.length === 0 && (<p className="small muted">{locale === "ar" ? "لم يتم تحميل المراحل." : "Stages not loaded."}</p>)}
                </div>
              )}
              <div className="row" style={{ gap: "10px" }}>
                <button type="button" className="btn btn-marker btn-block" onClick={() => {
                  if (!stageId) { setError(locale === "ar" ? "اختر مرحلة." : "Select stage."); return; }
                  void (async () => { if (await saveProgressNow()) setStep("grade"); })();
                }} disabled={saving || !stageId}>
                  {locale === "ar" ? "استمر" : "Continue"}
                </button>
                <button type="button" className="btn btn-secondary" onClick={goBack} disabled={saving}>← {locale === "ar" ? "رجوع" : "Back"}</button>
              </div>
              <button type="button" className="small muted" style={{ alignSelf: "center", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }} onClick={skipAll} disabled={saving}>
                {locale === "ar" ? "تخطّي — ادخل الداشبورد على طول" : "Skip — go to dashboard"}
              </button>
            </>
          )}

          {/* STEP 2B — UNIVERSITY (student university only) */}
          {step === "stage" && isStudent && studentType === 'university' && (
            <>
              <h2 className="h3" style={{ margin: 0 }}>
                {locale === "ar" ? "بيانات الجامعة" : "University details"}
              </h2>
              <p className="small muted" style={{ margin: 0 }}>
                {locale === "ar" ? "اسم الجامعة والكلية أو التخصص فقط — من غير ترم أو سنة دراسية." : "University and faculty or major only — no semester or academic year."}
              </p>
              <div className="stack" style={{ gap: "10px" }} role="radiogroup" aria-label={locale === "ar" ? "الجامعة" : "University"}>
                <p className="small muted" style={{ margin: 0 }}>
                  {locale === "ar" ? "اختر الكلية أو التخصص — واحدة تكفي، والاثنين مش مطلوبين." : "Choose a faculty or major — one is enough; both are optional."}
                </p>
                {/* University — قايمة من الداتابيز + إدخال حر لو مش موجودة */}
                <div>
                  <UniversitySelect
                    id="onb-university"
                    label={locale === "ar" ? "الجامعة" : "University"}
                    options={uniData.universities}
                    value={universityId}
                    loading={uniLoading}
                    onChange={(id) => {
                      if (id === universityId) return;
                      setUniversityId(id);
                      setCustomUniversity("");
                      setFacultyId(null);
                      setCustomFaculty("");
                      setDepartmentId(null);
                      setCustomDepartment("");
                      setAcademicLevelId(null);
                      setSemesterId(null);
                    }}
                  />
                  {/* الإدخال الحر ظاهر دايمًا كعرض أساسي — مش مخبي ورا لينك. الكتابة بتلغي اختيار الـchip والعكس. */}
                  <label className="field-label" htmlFor="onb-uni-custom" style={{ marginTop: "10px" }}>
                    {locale === "ar" ? "جامعتك مش في القايمة؟ اكتبها هنا ✍️" : "University not listed? Type it here ✍️"}
                  </label>
                  <input
                    id="onb-uni-custom"
                    className="field"
                    style={{ fontSize: "1.05rem", padding: "12px 14px" }}
                    value={customUniversity}
                    onChange={(e) => {
                      setCustomUniversity(e.target.value);
                      if (e.target.value.trim()) {
                        setUniversityId(null);
                        setFacultyId(null);
                        setCustomFaculty("");
                        setDepartmentId(null);
                        setCustomDepartment("");
                        setAcademicLevelId(null);
                        setSemesterId(null);
                      }
                    }}
                    placeholder={locale === "ar" ? "اكتب اسم جامعتك" : "Type your university name"}
                    maxLength={120}
                  />
                </div>
                {/* Faculty — قايمة + إدخال حر (شغال حتى مع جامعة مكتوبة حرًا) */}
                <div>
                  <b className="small">{locale === "ar" ? "الكلية" : "Faculty"}</b>
                  {universityId && !uniLoading && uniData.universities.length > 0 && selectedUniversityFaculties.length === 0 && (
                    <p className="small muted" role="status">
                      {locale === 'ar'
                        ? 'مفيش كليات مسجلة للجامعة دي حالياً — اكتب كليتك في الخانة تحت.'
                        : 'No faculties are listed for this university yet — type yours below.'}
                    </p>
                  )}
                  {universityId && (
                    <div className="row" style={{ gap: "8px", flexWrap: "wrap" }}>
                      {selectedUniversityFaculties.map((f) => (
                        <button key={f.id} type="button" className="chip" aria-pressed={facultyId === f.id && !customFaculty.trim()} onClick={() => {
                          if (facultyId !== f.id) { setDepartmentId(null); setCustomDepartment(""); }
                          setFacultyId(f.id); setCustomFaculty("");
                        }} style={{ padding: "9px 16px", borderRadius: "999px", border: `1.5px solid ${facultyId === f.id && !customFaculty.trim() ? "var(--ink)" : "var(--rule-strong)"}`, background: facultyId === f.id && !customFaculty.trim() ? "var(--ink)" : "var(--paper)", color: facultyId === f.id && !customFaculty.trim() ? "var(--paper-2)" : "var(--ink)", fontSize: "var(--t-sm)", fontWeight: 600, cursor: "pointer", font: "inherit" }}>{f.name}</button>
                      ))}
                    </div>
                  )}
                  <label className="field-label" htmlFor="onb-fac-custom" style={{ marginTop: "10px" }}>
                    {locale === "ar" ? "كليتك مش في القايمة؟ اكتبها هنا ✍️" : "Faculty not listed? Type it here ✍️"}
                  </label>
                  <input
                    id="onb-fac-custom"
                    className="field"
                    style={{ fontSize: "1.05rem", padding: "12px 14px" }}
                    value={customFaculty}
                    onChange={(e) => { setCustomFaculty(e.target.value); if (e.target.value.trim()) setFacultyId(null); }}
                    placeholder={locale === "ar" ? "اكتب اسم كليتك" : "Type your faculty name"}
                    maxLength={120}
                  />
                </div>
                {/* Department / التخصص — قايمة + إدخال حر */}
                <div>
                  <b className="small">{locale === "ar" ? "القسم / التخصص" : "Department / Major"}</b>
                  {universityId && !uniLoading && uniData.universities.length > 0 && selectedUniversityDepartments.length === 0 && (
                    <p className="small muted" role="status">
                      {locale === 'ar'
                        ? 'مفيش أقسام مسجلة للاختيار ده حالياً — اكتب تخصصك في الخانة تحت.'
                        : 'No departments are listed for this selection yet — type yours below.'}
                    </p>
                  )}
                  {universityId && (
                    <div className="row" style={{ gap: "8px", flexWrap: "wrap" }}>
                      {selectedUniversityDepartments.map((d) => (
                        <button key={d.id} type="button" className="chip" aria-pressed={departmentId === d.id && !customDepartment.trim()} onClick={() => { setDepartmentId(d.id); setCustomDepartment(""); }} style={{ padding: "9px 16px", borderRadius: "999px", border: `1.5px solid ${departmentId === d.id && !customDepartment.trim() ? "var(--ink)" : "var(--rule-strong)"}`, background: departmentId === d.id && !customDepartment.trim() ? "var(--ink)" : "var(--paper)", color: departmentId === d.id && !customDepartment.trim() ? "var(--paper-2)" : "var(--ink)", fontSize: "var(--t-sm)", fontWeight: 600, cursor: "pointer", font: "inherit" }}>{d.name}</button>
                      ))}
                    </div>
                  )}
                  <label className="field-label" htmlFor="onb-dep-custom" style={{ marginTop: "10px" }}>
                    {locale === "ar" ? "تخصصك مش في القايمة؟ اكتبه هنا ✍️" : "Major not listed? Type it here ✍️"}
                  </label>
                  <input
                    id="onb-dep-custom"
                    className="field"
                    style={{ fontSize: "1.05rem", padding: "12px 14px" }}
                    value={customDepartment}
                    onChange={(e) => { setCustomDepartment(e.target.value); if (e.target.value.trim()) setDepartmentId(null); }}
                    placeholder={locale === "ar" ? "اكتب اسم تخصصك" : "Type your major"}
                    maxLength={120}
                  />
                </div>
              </div>
              {selectedUniversityName && universitySummary && (
                <div className="notice notice-ok" role="status">
                  <b>{locale === "ar" ? "ملخص بياناتك: " : "Summary: "}</b>
                  {selectedUniversityName} — {universitySummary}
                </div>
              )}
              <div className="row" style={{ gap: "10px" }}>
                <button type="button" className="btn btn-marker btn-block" onClick={() => void finish()} disabled={saving || !((universityId || customUniversity.trim()) && ((facultyId || customFaculty.trim()) || (departmentId || customDepartment.trim())))}>
                  {saving ? t.login_loading : (locale === "ar" ? "استمر" : "Continue")}
                </button>
                <button type="button" className="btn btn-secondary" onClick={goBack} disabled={saving}>← {locale === "ar" ? "رجوع" : "Back"}</button>
              </div>
              <button type="button" className="small muted" style={{ alignSelf: "center", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }} onClick={skipAll} disabled={saving}>
                {locale === "ar" ? "تخطّي — ادخل الداشبورد على طول" : "Skip — go to dashboard"}
              </button>
            </>
          )}

          {/* STEP 3 — GRADE */}
          {/* STEP 3 — GRADE (school student only — الجامعي ملوش صف) */}
          {step === "grade" && isStudent && studentType !== 'university' && (
            <>
              <h2 className="h3" style={{ margin: 0 }}>
                {locale === "ar" ? "الصف" : "Grade"}
              </h2>
              <p className="small muted" style={{ margin: 0 }}>
                {locale === "ar" ? "من taxonomy — فقط الصفوف التابعة للمرحلة المختارة." : "From taxonomy — only grades for selected stage."}
              </p>
              {loadingTax ? <p className="mono muted">{t.login_loading}</p> : (
                <div className="row" style={{ gap: "8px", flexWrap: "wrap" }} role="radiogroup" aria-label={locale === "ar" ? "الصف" : "Grade"}>
                  {grades.map((g) => {
                    const selected = gradeId === g.id;
                    return (
                      <button key={g.id} type="button" role="radio" aria-checked={selected}
                        onClick={() => { setGradeId(g.id); setTrackId(null); setTracks([]); }}
                        style={{
                          padding: "9px 16px", borderRadius: "999px", border: `1.5px solid ${selected ? "var(--ink)" : "var(--rule-strong)"}`,
                          background: selected ? "var(--ink)" : "var(--paper)", color: selected ? "var(--paper-2)" : "var(--ink)",
                          fontSize: "var(--t-sm)", fontWeight: 600, cursor: "pointer", font: "inherit",
                        }}>{educationGradeLabel(g, locale === "ar" ? "ar" : "en")}</button>
                    );
                  })}
                  {grades.length === 0 && <p className="small muted">{locale === "ar" ? "لا توجد صفوف." : "No grades."}</p>}
                </div>
              )}
              <div className="row" style={{ gap: "10px" }}>
                <button type="button" className="btn btn-marker btn-block" onClick={() => {
                  if (!gradeId) { setError(locale === "ar" ? "اختر صف." : "Select grade."); return; }
                  const gradeOrder = grades.find((g) => g.id === gradeId)?.order_index ?? 0;
                  if (trackRequiredForGrade(selectedStageCode, gradeOrder)) {
                    /* الثانوية والبكالوريا (الصف الثاني والثالث) → خطوة الشعبة/المسار */
                    void (async () => { if (await saveProgressNow()) setStep("track"); })();
                  } else { void finish(); }
                }} disabled={saving || !gradeId}>
                  {saving ? t.login_loading : (locale === "ar" ? "استمر" : "Continue")}
                </button>
                <button type="button" className="btn btn-secondary" onClick={goBack} disabled={saving}>← {locale === "ar" ? "رجوع" : "Back"}</button>
              </div>
              <button type="button" className="small muted" style={{ alignSelf: "center", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }} onClick={skipAll} disabled={saving}>
                {locale === "ar" ? "تخطّي — ادخل الداشبورد على طول" : "Skip — go to dashboard"}
              </button>
            </>
          )}

          {/* STEP 4 — TRACK (Baccalaureate) — باقي المراحل تشوف زر متابعة فقط */}
          {step === "track" && showTrackStep && (
            <>
              <h2 className="h3" style={{ margin: 0 }}>
                {showTrack
                  ? (selectedStageCode === "SECONDARY"
                    ? (locale === "ar" ? "الشعبة (الثانوي)" : "Secondary track")
                    : (locale === "ar" ? "المسار (البكالوريا)" : "Baccalaureate track"))
                  : (locale === "ar" ? "خلصنا بياناتك الدراسية ✅" : "Academic info done ✅")}
              </h2>
              {showTrack && (
                <>
              <p className="small muted" style={{ margin: 0 }}>
                {locale === "ar" ? "اختار الشعبة أو المسار من قاعدة البيانات — مواد صفك هتتبنى عليها." : "Choose your track from the database — your subjects will use it."}
              </p>
              {loadingTax ? <p className="mono muted">{t.login_loading}</p> : (
                <div className="stack" style={{ gap: "10px" }} role="radiogroup" aria-label={locale === "ar" ? "المسار" : "Track"}>
                  {tracks.map((tr) => {
                    const selected = trackId === tr.id;
                    return (
                      <button key={tr.id} type="button" role="radio" aria-checked={selected}
                        onClick={() => setTrackId(tr.id)}
                        className="row" style={{
                          gap: "12px", padding: "14px 16px", borderRadius: "var(--r-sm)",
                          border: `1.5px solid ${selected ? "var(--ink)" : "var(--rule-strong)"}`,
                          background: selected ? "color-mix(in srgb, var(--marker) 14%, transparent)" : "var(--paper)",
                          cursor: "pointer", font: "inherit", color: "inherit", textAlign: "start",
                        }}>
                        <b style={{ fontFamily: "var(--font-display)" }}>{educationTrackLabel(tr, locale === "ar" ? "ar" : "en")}</b>
                      </button>
                    );
                  })}
                  {tracks.length === 0 && (<p className="small muted">{locale === "ar" ? "مفيش شعب متاحة لهذا الصف حاليًا — تقدر تكمل وموادك هتتسجل يدويًا." : "No tracks are available for this grade — you can continue and add subjects manually."}</p>)}
                </div>
              )}
                </>
              )}
              <div className="row" style={{ gap: "10px" }}>
                <button type="button" className="btn btn-marker btn-block" onClick={() => void finish()} disabled={saving || loadingTax || (showTrack && tracks.length > 0 && !trackId)}>
                  {saving ? t.login_loading : (locale === "ar" ? "استمر للمواد" : "Continue to subjects")}
                </button>
                <button type="button" className="btn btn-secondary" onClick={goBack} disabled={saving}>← {locale === "ar" ? "رجوع" : "Back"}</button>
              </div>
              <button type="button" className="small muted" style={{ alignSelf: "center", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }} onClick={skipAll} disabled={saving}>
                {locale === "ar" ? "تخطّي — ادخل الداشبورد على طول" : "Skip — go to dashboard"}
              </button>
            </>
          )}

          {/* STEP 5 — SUBJECTS (students) — المواد من قاعدة البيانات + إدخال حر */}
          {step === "subjects" && isStudent && (
            <>
              <h2 className="h3" style={{ margin: 0 }}>
                {learningPath === "notebook"
                  ? (locale === "ar" ? "📓 نظّم مصادرك" : "📚 Organize your sources")
                  : (locale === "ar" ? "موادك 📚" : "Your subjects 📚")}
              </h2>
              <p className="small muted" style={{ margin: 0 }}>
                {learningPath === "notebook"
                  ? (locale === "ar"
                    ? "اختاري اختياري — سمّي المواد/الدفاتر اللي هترفع فيها محاضراتك، أو ادخل فاضي وابدأ من المصادر على طول."
                    : "Optional — name the notebooks you'll upload lectures into, or go straight to your sources.")
                  : (locale === "ar"
                    ? "اختار المواد اللي بتذاكرها، وبعدين حدد المادة اللي عايز تفتحها دلوقتي — هتتبني عليها خطتك."
                    : "Pick the subjects you study, then choose the one to open now — your plan builds on it.")}
              </p>
              {loadingSubs ? (
                <p className="mono muted">{t.login_loading}</p>
              ) : (
                <>
                  {subOptions.length > 0 && (
                    <div>
                      <b className="small">{locale === "ar" ? "مواد مرحلتك (من قاعدة البيانات)" : "Subjects for your stage (from DB)"}</b>
                      <div className="row" style={{ gap: "8px", flexWrap: "wrap", marginTop: "6px" }}>
                        {subOptions.map((name) => {
                          const selected = subSelected.includes(name);
                          return (
                            <button key={name} type="button" className="chip" aria-pressed={selected}
                              onClick={() => toggleSub(name)}
                              style={{ padding: "9px 16px", borderRadius: "999px", border: `1.5px solid ${selected ? "var(--ink)" : "var(--rule-strong)"}`, background: selected ? "var(--ink)" : "var(--paper)", color: selected ? "var(--paper-2)" : "var(--ink)", fontSize: "var(--t-sm)", fontWeight: 600, cursor: "pointer", font: "inherit" }}>
                              <span aria-hidden="true">{selected ? "✓ " : "+ "}</span>{name}
                            </button>
                          );
                        })}
                      </div>
                      {/* إضافة مادة يدويًا ظاهرة دايمًا */}
                      <label className="field-label" htmlFor="onb-sub-custom" style={{ marginTop: "10px" }}>
                        {locale === "ar" ? "مادة مش موجودة؟ ضيفها بنفسك ✍️" : "Subject not listed? Add it ✍️"}
                      </label>
                      <div className="row" style={{ gap: "8px", marginTop: "4px" }}>
                        <input
                          id="onb-sub-custom"
                          className="field"
                          style={{ fontSize: "1.05rem", padding: "12px 14px" }}
                          value={subCustom}
                          onChange={(e) => setSubCustom(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addSubCustom(); } }}
                          placeholder={locale === "ar" ? "اكتب اسم المادة" : "Type a subject name"}
                          maxLength={120}
                        />
                        <button type="button" className="btn btn-secondary" onClick={addSubCustom} disabled={!subCustom.trim()}>
                          {locale === "ar" ? "ضيف" : "Add"}
                        </button>
                      </div>
                    </div>
                  )}

                  {subOptions.length === 0 && (
                    <div>
                      <label className="field-label" htmlFor="onb-subject-input">{locale === "ar" ? "اكتب موادك (مادة في كل سطر)" : "Type your subjects (one per line)"}</label>
                      <textarea
                        id="onb-subject-input"
                        className="field"
                        rows={3}
                        value={subCustom}
                        onChange={(e) => setSubCustom(e.target.value)}
                        placeholder={locale === "ar" ? "مثال:\nرياضيات\nفيزياء\nكيمياء" : "e.g.:\nMath\nPhysics\nChemistry"}
                      />
                      <button type="button" className="btn btn-secondary" style={{ marginTop: "8px" }} onClick={() => {
                        const names = subCustom.split("\n").map((s) => s.trim()).filter(Boolean);
                        if (names.length) { setSubSelected((prev) => Array.from(new Set([...prev, ...names]))); setSubCustom(""); }
                      }} disabled={!subCustom.trim()}>
                        {locale === "ar" ? "ضيف المواد" : "Add subjects"}
                      </button>
                    </div>
                  )}

                  {subSelected.length > 0 && (
                    <div>
                      <b className="small">{locale === "ar" ? "المادة اللي عايز تفتحها دلوقتي" : "The subject to open now"}</b>
                      <div className="row" style={{ gap: "8px", flexWrap: "wrap", marginTop: "6px" }} role="radiogroup" aria-label={locale === "ar" ? "المادة المفتوحة" : "Open subject"}>
                        {subSelected.map((name) => {
                          const selected = openSubject === name;
                          return (
                            <button key={name} type="button" role="radio" aria-checked={selected}
                              onClick={() => setOpenSubject(name)}
                              style={{ padding: "9px 16px", borderRadius: "999px", border: `1.5px solid ${selected ? "var(--ink)" : "var(--rule-strong)"}`, background: selected ? "var(--ink)" : "var(--paper)", color: selected ? "var(--paper-2)" : "var(--ink)", fontSize: "var(--t-sm)", fontWeight: 600, cursor: "pointer", font: "inherit" }}>
                              {name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
              <div className="row" style={{ gap: "10px" }}>
                <button type="button" className="btn btn-marker btn-block" onClick={() => void saveSubjectsAndContinue()} disabled={saving || (learningPath !== "notebook" && subSelected.length === 0)}>
                  {saving
                    ? t.login_loading
                    : learningPath === "notebook"
                      ? (locale === "ar" ? "يلا ندخل مساحة العمل" : "Open your workspace")
                      : learningPath === "lessons"
                        ? (locale === "ar" ? "افتح الداشبورد" : "Open dashboard")
                        : (locale === "ar" ? "ابدأ تحديد مستواك" : "Start assessment")}
                </button>
                <button type="button" className="btn btn-secondary" onClick={goBack} disabled={saving}>← {locale === "ar" ? "رجوع" : "Back"}</button>
              </div>
              {learningPath !== "notebook" && (
                <button type="button" className="small muted" style={{ alignSelf: "center", background: "none", border: 0, padding: 0, font: "inherit", textDecoration: "underline", cursor: "pointer" }} onClick={skipAll} disabled={saving}>
                  {locale === "ar" ? "تخطّي — ادخل الداشبورد على طول" : "Skip — go to dashboard"}
                </button>
              )}
            </>
          )}

          {/* STEP 3/4 FALLBACK — if student skips stage via back/edit logic not expected */}
          {step === "grade" && !isStudent && (
            <>
              <h2 className="h3">{locale === "ar" ? "الخريج / Freelancer — لا تحتاج اختيار مرحلة." : "Graduate / Freelancer — no stage needed."}</h2>
              <button type="button" className="btn btn-marker btn-block" onClick={() => void finish()} disabled={saving}>{saving ? t.login_loading : (locale === "ar" ? "ابدأ تحديد مستواك" : "Start assessment")}</button>
              <button type="button" className="btn btn-secondary" onClick={goBack}>← {locale === "ar" ? "رجوع" : "Back"}</button>
            </>
          )}

          <p className="mono muted" style={{ margin: 0 }}>
            {t.onboarding_changeable_later}
          </p>
        </div>
      </div>
    </div>
  );
}
