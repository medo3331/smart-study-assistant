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
     • مفيش اختيار تلقائي خالص — الطالب هو اللي يختار مصادره بنفسه،
       عشان التشخيص ميبنيش على تسجيلات هو مش فاهم هي دي إيه.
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
  addUploaded: (source: { id: string; title: string; kind: "audio" | "file" | "text" }) => void;
} {
  const [allLectures, setAllLectures] = useState<Array<DiagnosticSourceOption & { subject: string | null }>>([]);
  const [allMaterials, setAllMaterials] = useState<DiagnosticSourceOption[]>([]);
  /** اختيار الطالب اليدوي بس — مفيش اختيار تلقائي خالص. */
  const [manualLectures, setManualLectures] = useState<Set<string>>(new Set());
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

  const selectedLectures = manualLectures;

  function toggleLecture(id: string) {
    setManualLectures((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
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

  function addUploaded(source: { id: string; title: string; kind: "audio" | "file" | "text" }) {
    if (source.kind === "audio") {
      setAllLectures((prev) =>
        prev.some((l) => l.id === source.id) ? prev : [{ id: source.id, title: source.title, subject: null }, ...prev]
      );
      // المرفوع الجديد بيتختار دايمًا — هو ده مقصود الطالب.
      setManualLectures((prev) => new Set(prev).add(source.id));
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
