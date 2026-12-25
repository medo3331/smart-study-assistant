-- Selection-only supplemental university data. Not a complete or certified curriculum catalog.
-- These rows are intentionally approximate where the current official source is unavailable.
-- Run after db/142-egypt-universities.sql and db/186-government-university-taxonomy.sql.
-- No subjects are added or changed here.

-- Sadat City University: secondary source because the official site was unavailable during research.
-- Matrouh University: archived official 2021 faculty list; current list may differ.
-- Al-Azhar: additional faculty names from an official-site search snippet; existing names are preserved.

INSERT INTO public.universities (name, code)
VALUES
  ('جامعة مدينة السادات', 'SADAT'),
  ('جامعة مطروح', 'MATRUH')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.university_faculties (university_id, name, code)
SELECT u.id, v.name, v.code
FROM (VALUES
  ('SADAT', 'كلية التربية الرياضية', 'SADAT_PHE'),
  ('SADAT', 'كلية السياحة والفنادق', 'SADAT_TOUR'),
  ('SADAT', 'كلية الطب البيطري', 'SADAT_VET'),
  ('SADAT', 'كلية الصيدلة', 'SADAT_PHARM'),
  ('SADAT', 'كلية التجارة', 'SADAT_COM'),
  ('SADAT', 'كلية التربية', 'SADAT_EDU'),
  ('SADAT', 'كلية الحقوق', 'SADAT_LAW'),
  ('MATRUH', 'كلية الزراعة الصحراوية والبيئية', 'MATRUH_AGR'),
  ('MATRUH', 'كلية الطب البيطري', 'MATRUH_VET'),
  ('MATRUH', 'كلية السياحة والفنادق', 'MATRUH_TOUR'),
  ('MATRUH', 'كلية التربية الرياضية', 'MATRUH_PHE'),
  ('MATRUH', 'كلية التربية', 'MATRUH_EDU'),
  ('MATRUH', 'كلية علوم البترول والتعدين', 'MATRUH_PME'),
  ('MATRUH', 'كلية التربية للطفولة المبكرة', 'MATRUH_ECE'),
  ('MATRUH', 'كلية التمريض', 'MATRUH_NURS'),
  ('MATRUH', 'كلية التربية النوعية', 'MATRUH_SED'),
  ('MATRUH', 'كلية الآثار واللغات', 'MATRUH_ARCH'),
  ('MATRUH', 'كلية الحاسبات والذكاء الاصطناعي', 'MATRUH_FCI'),
  ('AZHAR', 'كلية الهندسة الزراعية', 'AZHAR_AGRI_ENG'),
  ('AZHAR', 'كلية التربية الرياضية', 'AZHAR_PHE'),
  ('AZHAR', 'كلية الشريعة والقانون', 'AZHAR_SHARIA_LAW'),
  ('AZHAR', 'كلية أصول الدين', 'AZHAR_USUL'),
  ('AZHAR', 'كلية اللغة العربية', 'AZHAR_ARABIC')
) AS v(university_code, name, code)
JOIN public.universities u ON u.code = v.university_code
WHERE NOT EXISTS (
  SELECT 1
  FROM public.university_faculties existing
  WHERE existing.university_id = u.id AND existing.name = v.name
)
ON CONFLICT (university_id, code) DO NOTHING;
