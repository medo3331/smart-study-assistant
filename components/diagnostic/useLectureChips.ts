"use client";

/* ============================================================================
   🎣 useDiagnosticSources — مصادر التشخيص (محاضرات + ملفات) بفلترة مادة
   ----------------------------------------------------------------------------
   كان الفيكس القديم بيجيب آخر 20 محاضرة من كل المكتبة وبيختار أول ٣
   تلقائيًا — فالتشخيص كان بيتبني على تسجيلات مواد تانية (Cloud وCrypto
   في مادة Operation Research). دلوقتي:
     • قراءة واحدة تحت RLS: محاضرات (id, title, subject) + ملفات materials.
     • فلترة بالمادة (مطبّع الاتجاهين زي الخريطة) — لو المادة مكتوبة
       ومفيش مطابقات، بنعرض الكل مع تنبيه صادق بدل ما نخبّي المصادر.
     • الاختيار التلقائي (أول ٣) بيحصل **بعد** الفلترة فقط.
   ========================================================================== */

import { useEffect, useMemo, useState } from "react";

import { normalizeSubjectKey } from "@/lib/final-survival";

export interface DiagnosticSourceOption {
  id: string;
  title: string;
}

export function useDiagnosticSources(subject: string): {
  lectures: DiagnosticSourceOption[];
  materials: DiagnosticSourceOption[];
  /** مفيش مطابقة للمادة والمكتبة فيها حاجات — بنعرض الكل مع تنبيه. */
  subjectMatchMissing: boolean;
  selectedLectures: Set<string>;
  selectedMaterials: Set<string>;
  toggleLecture: (id: string) => void;
  toggleMaterial: (id: string) => void;
  /** مصدر مرفوع جديد — بيتضاف للقائمة وبيتختار تلقائيًا. */
  addUploaded: (source: { id: string; title: string; kind: "audio" | "file" }) => void;
} {
  const [allLectures, setAllLectures] = useState<Array<DiagnosticSourceOption & { subject: string | null }>>([]);
  const [allMaterials, setAllMaterials] = useState<DiagnosticSourceOption[]>([]);
  /** اختيار الطالب اليدوي — null = لسه مالمسش، والافتراضي أول ٣ من مصادر المادة. */
  const [manualLectures, setManualLectures] = useState<Set<string> | null>(null);
  const [selectedMaterials, setSelectedMaterials] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const sb = createClient();
        const [lecturesRes, materialsRes] = await Promise.all([
          sb
            .from("lectures")
            .select("id, title, subject")
            .is("deleted_at", null)
            .order("created_at", { ascending: false })
            .limit(40),
          sb.from("materials").select("id, title").order("created_at", { ascending: false }).limit(40),
        ]);
        if (!alive) return;
        const lectureRows = (lecturesRes.data ?? []) as Array<{
          id: string;
          title: string;
          subject: string | null;
        }>;
        const materialRows = (materialsRes.data ?? []) as Array<{ id: string; title: string }>;
        setAllLectures(lectureRows);
        setAllMaterials(materialRows);
        // الاختيار التلقائي — أول ٣ محاضرات (الفلترة بتحصل في الـuseMemo تحت،
        // فهنا بنسيب الفاضي والاختيار بيتم لما الفلتر يثبت).
      } catch {
        // القراءة اختيارية — الرسالة بتظهر عند التوليد لو مفيش محتوى.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const needle = normalizeSubjectKey(subject ?? "");

  const lectures = useMemo<DiagnosticSourceOption[]>(() => {
    if (!needle) return allLectures;
    const matched = allLectures.filter((l) => {
      const s = normalizeSubjectKey(l.subject ?? "");
      return s.length > 0 && (s.includes(needle) || needle.includes(s));
    });
    return matched;
  }, [allLectures, needle]);

  const subjectMatchMissing = useMemo(
    () => Boolean(needle) && lectures.length === 0 && allLectures.length > 0,
    [needle, lectures.length, allLectures.length]
  );

  // الاختيار التلقائي مصفي — أول ٣ من محاضرات المادة بس (مش من كل المكتبة)،
  // ويشتغل لحظة ما الطالب يكتب المادة. أول لمسة يدوية بتثبّت الاختيار.
  const autoLectures = useMemo(() => new Set(lectures.slice(0, 3).map((l) => l.id)), [lectures]);
  const selectedLectures = manualLectures ?? autoLectures;

  function toggleLecture(id: string) {
    setManualLectures(() => {
      const base = new Set(selectedLectures);
      if (base.has(id)) base.delete(id);
      else base.add(id);
      return base;
    });
  }

  function toggleMaterial(id: string) {
    setSelectedMaterials((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addUploaded(source: { id: string; title: string; kind: "audio" | "file" }) {
    if (source.kind === "audio") {
      setAllLectures((prev) =>
        prev.some((l) => l.id === source.id) ? prev : [{ id: source.id, title: source.title, subject: null }, ...prev]
      );
      // المرفوع الجديد بيتختار دايمًا — هو ده مقصود الطالب.
      setManualLectures((prev) => {
        const base = new Set(prev ?? autoLectures);
        base.add(source.id);
        return base;
      });
    } else {
      setAllMaterials((prev) =>
        prev.some((m) => m.id === source.id) ? prev : [{ id: source.id, title: source.title }, ...prev]
      );
      setSelectedMaterials((prev) => new Set(prev).add(source.id));
    }
  }

  return {
    lectures,
    materials: allMaterials,
    subjectMatchMissing,
    selectedLectures,
    selectedMaterials,
    toggleLecture,
    toggleMaterial,
    addUploaded,
  };
}
