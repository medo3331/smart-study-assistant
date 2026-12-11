"use client";

import { useEffect, useState } from "react";

/** محاضرات الطالب كرقائق اختيار — قراءة واحدة تحت RLS. */
export function useLectureChips(): {
  lectures: Array<{ id: string; title: string }>;
  selected: Set<string>;
  toggle: (id: string) => void;
} {
  const [lectures, setLectures] = useState<Array<{ id: string; title: string }>>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const sb = createClient();
        const { data } = await sb
          .from("lectures")
          .select("id, title")
          .order("created_at", { ascending: false })
          .limit(20);
        if (!alive) return;
        const rows = (data ?? []) as Array<{ id: string; title: string }>;
        setLectures(rows);
        // أول ٣ محاضرات مختارة تلقائيًا — بداية بضغطة واحدة.
        setSelected(new Set(rows.slice(0, 3).map((r) => r.id)));
      } catch {
        // القراءة اختيارية — الرسالة بتظهر عند التوليد لو مفيش تفريغ.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return { lectures, selected, toggle };
}
