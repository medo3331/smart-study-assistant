'use client';

/**
 * 👤 مختار الشخصية والمجال — أول حاجة الزائر بيعملها، وقبل التسجيل.
 *
 * ليه هنا مش في /assessment؟ لأن الاختيار قبل التسجيل هو اللي بيخلي الزائر
 * يحس إن الموقع بقى بتاعه قبل ما يدفع تمن (إيميل وباسورد). التسجيل بيبقى
 * آخر خطوة في التدفق مش أولها.
 *
 * التدفق: شخصية → (مستوى، للطالب بس) → مجال → تراك → تسجيل → /assessment
 * الاختيار عايش في localStorage عبر قفزة التسجيل (شوف lib/user-persona.ts).
 *
 * ⚠️ الاقتراحات = المجال × الشخصية (getTracks). قبل كده كانت ليستة واحدة
 * ثابتة، فاختيار «خريج» كان بيدي نفس اقتراحات «طالب» بالحرف — وكلها برمجة.
 * وخطوة التراك مقفولة لحد ما المجال يتحدد، عشان منعرضش اقتراحات مجال
 * المستخدم لسه مقالش إنه بتاعه.
 *
 * ⚠️ ميزانية اللون: الاختيارات بتتعلّم بالحبر. الزرار الفسفوري في آخر
 * السكشن هو الوحيد اللي بياخد الأصفر، ومفيش ضربة .mark هنا لأن الهيرو
 * فوق خدها خلاص — ضربة واحدة في الشاشة.
 */

import { useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageProvider';
import {
  FIELDS,
  PERSONAS,
  STUDENT_LEVELS,
  getTracks,
  isChoiceComplete,
  savePendingChoice,
} from '@/lib/user-persona';
import type { FieldId, Persona, StudentLevel } from '@/lib/user-persona';

/** صف تصنيف الجامعة من الداتابيز — الحقول اللي البِكر بيستخدمها. */
interface UniTaxonomyRow {
  id: string;
  name: string;
  code?: string | null;
  university_id?: string | null;
  faculty_id?: string | null;
  order_index?: number | null;
}
interface UniTaxonomyState {
  universities: UniTaxonomyRow[];
  faculties: UniTaxonomyRow[];
  departments: UniTaxonomyRow[];
  levels: UniTaxonomyRow[];
  semesters: UniTaxonomyRow[];
}

export function PersonaPicker() {
  const router = useRouter();
  const { t } = useLanguage();

  const [persona, setPersona] = useState<Persona | null>(null);
  const [studentType, setStudentType] = useState<"school" | "university" | null>(null);
  const [studentLevel, setStudentLevel] = useState<StudentLevel | null>(null);
  const [field, setField] = useState<FieldId | null>(null);
  const [subject, setSubject] = useState('');

  // المستوى سؤال للطالب بس. الخريج والفري لانسر بيتخطّوه تماماً.
  const needsLevel = persona === 'student';
  const needsStudentType = persona === 'student';
  const choice = { persona: persona ?? undefined, studentLevel, studentType, field: field ?? undefined, subject };
  const ready = isChoiceComplete(choice);
  const studentTypeReady = needsStudentType ? !!studentType : true;

  // University taxonomy from DB (loaded once when needed)
  const [uniData, setUniData] = useState<UniTaxonomyState>({ universities: [], faculties: [], departments: [], levels: [], semesters: [] });
  const [uniLoading, setUniLoading] = useState(false);

  useEffect(() => {
    if (studentType !== 'university' || uniData.universities.length > 0) return;
    void (async () => {
      setUniLoading(true);
      try {
        const { createClient } = await import('@/lib/supabase/client');
        const supabase = createClient();
        const [{ data: univ }, { data: fac }, { data: dept }, { data: lvl }, { data: sem }] = await Promise.all([
          supabase.from('universities').select('id,name,code').order('name'),
          supabase.from('university_faculties').select('id,name,code,university_id').order('name'),
          supabase.from('university_departments').select('id,name,code,faculty_id').order('name'),
          supabase.from('university_levels').select('id,name,code,order_index').order('order_index'),
          supabase.from('university_semesters').select('id,name,code').order('name'),
        ]);
        setUniData({
          universities: (univ || []) as UniTaxonomyRow[],
          faculties: (fac || []) as UniTaxonomyRow[],
          departments: (dept || []) as UniTaxonomyRow[],
          levels: (lvl || []) as UniTaxonomyRow[],
          semesters: (sem || []) as UniTaxonomyRow[],
        });
      } catch { /* silent — university selection will show empty; not blocking */ }
      setUniLoading(false);
    })();
  }, [studentType, uniData.universities.length]);

  const [selectedUni, setSelectedUni] = useState<string | null>(null);
  const [selectedFaculty, setSelectedFaculty] = useState<string | null>(null);
  const [selectedDept, setSelectedDept] = useState<string | null>(null);
  const [selectedLevel, setSelectedLevel] = useState<string | null>(null);
  const [selectedSemester, setSelectedSemester] = useState<string | null>(null);
  const universityReady = (studentType === 'university') ? !!(selectedUni && selectedFaculty && selectedDept && selectedLevel && selectedSemester) : true;

  // الاقتراحات المعروضة دلوقتي — بتتغير مع أي تغيير في المجال أو الشخصية
  const tracks = field && persona ? getTracks(field, persona) : [];

  // ترقيم الخطوات بيتحرك: لو مفيش مستوى، المجال يبقى ٢ والتراك ٣.
  const fieldStepNumber = needsLevel ? 3 : 2;
  const trackStepNumber = fieldStepNumber + 1;

  /** لو المادة كانت مختارة من الاقتراحات القديمة، متبقاش لها معنى بعد
   *  ما الليستة تتغير. أما لو المستخدم كتبها بإيده، بنسيبها — دي حاجته هو. */
  function clearSubjectIfSuggested(fromField: FieldId | null, fromPersona: Persona | null) {
    if (!fromField || !fromPersona) return;
    const previous = getTracks(fromField, fromPersona);
    if (previous.includes(subject.trim())) setSubject('');
  }

  function handlePersona(next: Persona) {
    if (next === persona) return;
    clearSubjectIfSuggested(field, persona);
    setPersona(next);
    // لو رجع من طالب لغيره، المستوى المخزّن مبيبقاش له معنى
    if (next !== 'student') { setStudentLevel(null); setStudentType(null); }
  }

  function handleField(next: FieldId) {
    if (next === field) return;
    clearSubjectIfSuggested(field, persona);
    setField(next);
  }

  function handleSubmit() {
    if (!persona || !field || !ready || !studentTypeReady || !universityReady) return;
    savePendingChoice({ persona, studentLevel, field, subject: subject.trim() });
    // Save student type separately (not in PendingChoice contract) for onboarding
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('pendingStudentType', studentType || '');
      if (studentType === 'university') {
        window.localStorage.setItem('pendingUniversityId', selectedUni || '');
        window.localStorage.setItem('pendingFacultyId', selectedFaculty || '');
        window.localStorage.setItem('pendingDepartmentId', selectedDept || '');
        window.localStorage.setItem('pendingAcademicLevelId', selectedLevel || '');
        window.localStorage.setItem('pendingSemesterId', selectedSemester || '');
      }
    }
    router.push('/login?next=/onboarding');
  }

  return (
    <section className="band" id="start">
      <p className="eyebrow">{t.picker_eyebrow}</p>
      <h2 className="h2 measure">{t.picker_title}</h2>

      <div className="picker">
        {/* ١ — الشخصية */}
        <div>
          <span className="picker-step-num">01</span>
          <h3 className="h3">{t.picker_step1}</h3>
          <div className="choice-grid" role="group" aria-label={t.picker_step1}>
            {PERSONAS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="choice"
                aria-pressed={persona === p.id}
                onClick={() => handlePersona(p.id)}
              >
                <span className="choice-emoji" aria-hidden="true">
                  {p.emoji}
                </span>
                <span className="choice-title">{t[p.labelKey]}</span>
                <span className="choice-desc">{t[p.descKey]}</span>
              </button>
            ))}
          </div>
        </div>

        {/* ٢-أ — نوع الطالب (مدرسة / جامعة) — يظهر فقط لما يختار طالب */}
        {needsStudentType && (
          <div>
            <span className="picker-step-num">02</span>
            <h3 className="h3">{t.picker_student_type ? (studentType === 'school' ? t.picker_student_type : t.picker_university_type) : ''}</h3>
            <div className="chip-row" role="group" aria-label={t.picker_student_type ? (studentType === 'school' ? t.picker_student_type : t.picker_university_type) : ''}>
              <button
                type="button"
                className="chip"
                aria-pressed={studentType === 'school'}
                onClick={() => setStudentType('school')}
              >
                {t.picker_student_type}
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={studentType === 'university'}
                onClick={() => setStudentType('university')}
              >
                {t.picker_university_type}
              </button>
            </div>
          </div>
        )}

        {/* ٢ — المستوى: بيظهر جوه نفس السكشن لما يختار طالب */}
        {needsLevel && studentType !== 'university' && (
          <div>
            <span className="picker-step-num">02</span>
            <h3 className="h3">{t.picker_step2}</h3>
            <div className="chip-row" role="group" aria-label={t.picker_step2}>
              {STUDENT_LEVELS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className="chip"
                  aria-pressed={studentLevel === l.id}
                  onClick={() => setStudentLevel(l.id)}
                >
                  {t[l.labelKey]}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ٢-ب — الجامعة / الكلية / القسم / المستوى / الترم: للطالب الجامعي فقط */}
        {needsStudentType && studentType === 'university' && (
          <div>
            <span className="picker-step-num">02</span>
            <h3 className="h3">{t.picker_university}</h3>
            {uniLoading ? <p className="mono muted">{t.login_loading}</p> : (
              <>
                <div className="stack" style={{ gap: "8px" }}>
                  <div>
                    <span className="small muted">{t.picker_university}: </span>
                    <div className="chip-row" role="group" aria-label={t.picker_university}>
                      {uniData.universities.map((u) => (
                        <button key={u.id} type="button" className="chip" aria-pressed={selectedUni === u.id} onClick={() => { setSelectedUni(u.id); setSelectedFaculty(null); setSelectedDept(null); setSelectedLevel(null); setSelectedSemester(null); }}>{u.name}</button>
                      ))}
                    </div>
                  </div>
                  {selectedUni && (
                    <div>
                      <span className="small muted">{t.picker_faculty}: </span>
                      <div className="chip-row" role="group" aria-label={t.picker_faculty}>
                        {uniData.faculties.filter((f) => f.university_id === selectedUni).map((f) => (
                          <button key={f.id} type="button" className="chip" aria-pressed={selectedFaculty === f.id} onClick={() => { setSelectedFaculty(f.id); setSelectedDept(null); setSelectedLevel(null); setSelectedSemester(null); }}>{f.name}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  {selectedFaculty && (
                    <div>
                      <span className="small muted">{t.picker_department}: </span>
                      <div className="chip-row" role="group" aria-label={t.picker_department}>
                        {uniData.departments.filter((d) => d.faculty_id === selectedFaculty).map((d) => (
                          <button key={d.id} type="button" className="chip" aria-pressed={selectedDept === d.id} onClick={() => { setSelectedDept(d.id); setSelectedLevel(null); setSelectedSemester(null); }}>{d.name}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  {selectedDept && (
                    <div>
                      <span className="small muted">{t.picker_level}: </span>
                      <div className="chip-row" role="group" aria-label={t.picker_level}>
                        {uniData.levels.map((l) => (
                          <button key={l.id} type="button" className="chip" aria-pressed={selectedLevel === l.id} onClick={() => { setSelectedLevel(l.id); setSelectedSemester(null); }}>{l.name}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  {selectedLevel && (
                    <div>
                      <span className="small muted">{t.picker_semester}: </span>
                      <div className="chip-row" role="group" aria-label={t.picker_semester}>
                        {uniData.semesters.map((s) => (
                          <button key={s.id} type="button" className="chip" aria-pressed={selectedSemester === s.id} onClick={() => setSelectedSemester(s.id)}>{s.name}</button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* ٣ — المجال: بيحدّد الاقتراحات اللي تحته ونبرة الشرح */}
        <div>
          <span className="picker-step-num">{String(fieldStepNumber).padStart(2, '0')}</span>
          <h3 className="h3">{t.picker_step_field}</h3>
          <p className="muted small hint">{t.picker_field_hint}</p>

          <div className="chip-row" role="group" aria-label={t.picker_step_field}>
            {FIELDS.map((f) => (
              <button
                key={f.id}
                type="button"
                className="chip"
                aria-pressed={field === f.id}
                onClick={() => handleField(f.id)}
              >
                <span aria-hidden="true">{f.emoji}</span> {t[f.labelKey]}
              </button>
            ))}
          </div>
        </div>

        {/* ٤ — التراك: اقتراحات المجال × الشخصية + حقل حر. الاتنين بيكتبوا في
            نفس الحالة، فالاقتراح المختار بيتعلّم لو النص متطابق معاه بالظبط.
            الخطوة كلها مقفولة لحد ما المجال يتحدد — من غير مجال مفيش
            اقتراحات نعرضها أصلاً. */}
        {field && (
          <div>
            <span className="picker-step-num">{String(trackStepNumber).padStart(2, '0')}</span>
            <h3 className="h3">{t.picker_step3}</h3>
            <p className="muted small hint">{t.picker_track_hint}</p>

            <div className="chip-row" role="group" aria-label={t.picker_step3}>
              {tracks.map((label) => (
                <button
                  key={label}
                  type="button"
                  className="chip"
                  aria-pressed={subject.trim() === label}
                  onClick={() => setSubject(label)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="picker-input-wrap">
              {/* الـ h3 فوق بيوصّف المجموعة بصرياً، فالليبل مخفي عشان قارئ الشاشة بس */}
              <label className="sr-only" htmlFor="picker-subject">
                {t.picker_step3}
              </label>
              <input
                id="picker-subject"
                className="field"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={t.picker_track_placeholder}
              />
            </div>
          </div>
        )}

        {/* الإجراء — الزرار الفسفوري الوحيد في السكشن */}
        <div className="picker-foot">
          <button
            type="button"
            className="btn btn-marker"
            disabled={!ready}
            onClick={handleSubmit}
          >
            {t.picker_cta}
          </button>
          {!ready && (
            <p className="muted small no-margin">{t.picker_cta_hint}</p>
          )}
        </div>
      </div>
    </section>
  );
}
