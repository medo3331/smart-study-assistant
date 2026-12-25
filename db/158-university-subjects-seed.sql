-- ============================================================================
-- db/158 — زرع مواد افتراضية لكل الأقسام الجامعية (idempotent)
-- المشكلة: university_subjects كان فيه 3 صفوف بس → قايمة مواد الجامعي فاضية
-- دايمًا في الأونبوردنج والأسسمنت.
-- الحل: لكل قسم (بالـcode) قايمة مواد أساسية تُزرع لكل الجامعات —
--       الفرقة الأولى/الترم الأول كقيم مرجعية (الاستعلام في الواجهة بالجامعة
--       والقسم فقط). NOT EXISTS يضمن عدم التكرار — شغّله أكثر من مرة بأمان.
-- ============================================================================

-- ── GEN عام ──────────────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('اللغة العربية', 'Arabic Language', 'AR101'),
  ('اللغة الإنجليزية', 'English Language', 'EN101'),
  ('مقدمة في الحاسوب', 'Introduction to Computing', 'CS100'),
  ('الرياضيات العامة', 'General Mathematics', 'MA100')
) as m(name, name_en, code)
where d.code = 'GEN'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── CS علوم الحاسب ────────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('مقدمة في البرمجة', 'Introduction to Programming', 'CS101'),
  ('البرمجة الكائنية', 'Object-Oriented Programming', 'CS203'),
  ('هيكل البيانات والخوارزميات', 'Data Structures and Algorithms', 'CS201'),
  ('قواعد البيانات', 'Databases', 'CS204'),
  ('نظم التشغيل', 'Operating Systems', 'CS301'),
  ('شبكات الحاسب', 'Computer Networks', 'CS302'),
  ('تحليل وتصميم الخوارزميات', 'Algorithm Analysis and Design', 'CS310')
) as m(name, name_en, code)
where d.code = 'CS'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── CSED هندسة الحاسبات ───────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('برمجة الحاسبات', 'Computer Programming', 'CSE101'),
  ('هندسة البرمجيات', 'Software Engineering', 'CSE301'),
  ('قواعد البيانات', 'Databases', 'CSE204'),
  ('معمارية الحاسب', 'Computer Architecture', 'CSE302'),
  ('الأنظمة المضمنة', 'Embedded Systems', 'CSE401'),
  ('شبكات الحاسب', 'Computer Networks', 'CSE303')
) as m(name, name_en, code)
where d.code = 'CSED'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── IT تكنولوجيا المعلومات ────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('أساسيات تكنولوجيا المعلومات', 'IT Fundamentals', 'IT101'),
  ('برمجة الويب', 'Web Programming', 'IT202'),
  ('قواعد البيانات', 'Databases', 'IT204'),
  ('أمن المعلومات', 'Information Security', 'IT305'),
  ('شبكات الحاسب', 'Computer Networks', 'IT303'),
  ('صيانة الحاسبات', 'Computer Maintenance', 'IT210')
) as m(name, name_en, code)
where d.code = 'IT'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── IS نظم المعلومات ──────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('تحليل وتصميم النظم', 'Systems Analysis and Design', 'IS201'),
  ('قواعد البيانات', 'Databases', 'IS204'),
  ('نظم المعلومات الإدارية', 'Management Information Systems', 'IS301'),
  ('برمجة تطبيقات الأعمال', 'Business Applications Programming', 'IS202'),
  ('ذكاء الأعمال', 'Business Intelligence', 'IS401'),
  ('إدارة المشاريع', 'Project Management', 'IS302')
) as m(name, name_en, code)
where d.code = 'IS'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── MNG إدارة الأعمال ─────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('مبادئ الإدارة', 'Principles of Management', 'MNG101'),
  ('إدارة الموارد البشرية', 'Human Resource Management', 'MNG201'),
  ('السلوك التنظيمي', 'Organizational Behavior', 'MNG202'),
  ('الإدارة الاستراتيجية', 'Strategic Management', 'MNG401'),
  ('إدارة المشاريع', 'Project Management', 'MNG301'),
  ('إدارة العمليات', 'Operations Management', 'MNG302')
) as m(name, name_en, code)
where d.code = 'MNG'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── ACC المحاسبة ──────────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('مبادئ المحاسبة', 'Principles of Accounting', 'ACC101'),
  ('المحاسبة المالية', 'Financial Accounting', 'ACC201'),
  ('المحاسبة المتوسطة', 'Intermediate Accounting', 'ACC202'),
  ('محاسبة التكاليف', 'Cost Accounting', 'ACC301'),
  ('المحاسبة الإدارية', 'Managerial Accounting', 'ACC302'),
  ('المراجعة', 'Auditing', 'ACC401')
) as m(name, name_en, code)
where d.code = 'ACC'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── ECON الاقتصاد ─────────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('مبادئ الاقتصاد الجزئي', 'Principles of Microeconomics', 'ECO101'),
  ('مبادئ الاقتصاد الكلي', 'Principles of Macroeconomics', 'ECO102'),
  ('الإحصاء في الاقتصاد', 'Statistics for Economics', 'ECO201'),
  ('الاقتصاد الرياضي', 'Mathematical Economics', 'ECO301'),
  ('اقتصاديات النقد والبنوك', 'Money and Banking', 'ECO302')
) as m(name, name_en, code)
where d.code = 'ECON'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── BIO الأحياء ───────────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('أحياء عامة', 'General Biology', 'BIO101'),
  ('علم النبات', 'Botany', 'BIO201'),
  ('علم الحيوان', 'Zoology', 'BIO202'),
  ('بيولوجيا الخلية', 'Cell Biology', 'BIO301'),
  ('علم الوراثة', 'Genetics', 'BIO302'),
  ('علم الأحياء الدقيقة', 'Microbiology', 'BIO401')
) as m(name, name_en, code)
where d.code = 'BIO'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── CHEM الكيمياء ─────────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('كيمياء عامة', 'General Chemistry', 'CHM101'),
  ('الكيمياء العضوية', 'Organic Chemistry', 'CHM201'),
  ('الكيمياء غير العضوية', 'Inorganic Chemistry', 'CHM202'),
  ('الكيمياء التحليلية', 'Analytical Chemistry', 'CHM301'),
  ('الكيمياء الفيزيائية', 'Physical Chemistry', 'CHM302')
) as m(name, name_en, code)
where d.code = 'CHEM'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── PHYS الفيزياء ─────────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('فيزياء عامة', 'General Physics', 'PHY101'),
  ('الميكانيكا', 'Mechanics', 'PHY201'),
  ('الكهربية والمغناطيسية', 'Electricity and Magnetism', 'PHY202'),
  ('الموجات والحرارة', 'Waves and Heat', 'PHY203'),
  ('الفيزياء الحديثة', 'Modern Physics', 'PHY301')
) as m(name, name_en, code)
where d.code = 'PHYS'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── MATH الرياضيات ────────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('التفاضل والتكامل', 'Calculus', 'MTH101'),
  ('الجبر الخطي', 'Linear Algebra', 'MTH201'),
  ('الرياضيات المتقطعة', 'Discrete Mathematics', 'MTH202'),
  ('الإحصاء والاحتمالات', 'Statistics and Probability', 'MTH301'),
  ('المعادلات التفاضلية', 'Differential Equations', 'MTH302')
) as m(name, name_en, code)
where d.code = 'MATH'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── COMM هندسة الاتصالات والإلكترونيات ───────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('الدارات الكهربية', 'Electric Circuits', 'ECE101'),
  ('الإلكترونيات', 'Electronics', 'ECE201'),
  ('الإشارات والأنظمة', 'Signals and Systems', 'ECE202'),
  ('هندسة الاتصالات', 'Communications Engineering', 'ECE301'),
  ('الموجات وانتشارها', 'Waves and Propagation', 'ECE203')
) as m(name, name_en, code)
where d.code = 'COMM'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── ARCH هندسة العمارة ────────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('تصميم معماري', 'Architectural Design', 'ARC101'),
  ('تاريخ العمارة', 'History of Architecture', 'ARC201'),
  ('الإنشاءات المعمارية', 'Architectural Construction', 'ARC202'),
  ('التخطيط العمراني', 'Urban Planning', 'ARC301'),
  ('مبادئ البناء', 'Building Principles', 'ARC203')
) as m(name, name_en, code)
where d.code = 'ARCH'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── MECH الهندسة الميكانيكية ──────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('الرسم الهندسي', 'Engineering Drawing', 'MEN101'),
  ('الستاتيكا والديناميكا', 'Statics and Dynamics', 'MEN201'),
  ('الثرمودايناميكس', 'Thermodynamics', 'MEN202'),
  ('ميكانيكا تطبيقية', 'Applied Mechanics', 'MEN301'),
  ('التصنيع', 'Manufacturing', 'MEN302')
) as m(name, name_en, code)
where d.code = 'MECH'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── ELEC هندسة القوى والآلات الكهربائية ──────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('الدارات الكهربية', 'Electric Circuits', 'ELE101'),
  ('الآلات الكهربية', 'Electrical Machines', 'ELE201'),
  ('الإلكترونيات الصناعية', 'Industrial Electronics', 'ELE301'),
  ('هندسة القوى الكهربية', 'Electrical Power Engineering', 'ELE302'),
  ('القياسات الكهربية', 'Electrical Measurements', 'ELE203')
) as m(name, name_en, code)
where d.code = 'ELEC'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);

-- ── CIVIL الهندسة المدنية ─────────────────────────────────────────────────
insert into public.university_subjects (university_id, faculty_id, department_id, academic_level_id, semester_id, name, name_en, code, type)
select f.university_id, d.faculty_id, d.id, l.id, s.id, m.name, m.name_en, m.code, 'core'
from public.university_departments d
join public.university_faculties f on f.id = d.faculty_id
join public.university_levels l on l.order_index = 1
join public.university_semesters s on s.name = 'الترم الأول'
cross join (values
  ('الاستاتيكا', 'Statics', 'CVE101'),
  ('مقاومة المواد', 'Strength of Materials', 'CVE201'),
  ('هندسة الإنشاءات', 'Structural Engineering', 'CVE301'),
  ('ميكانيكا التربة والأساسات', 'Soil Mechanics and Foundations', 'CVE302'),
  ('هندسة الصرف الصحي', 'Sanitary Engineering', 'CVE303'),
  ('هندسة الطرق', 'Highway Engineering', 'CVE304')
) as m(name, name_en, code)
where d.code = 'CIVIL'
and not exists (select 1 from public.university_subjects x where x.university_id = f.university_id and x.department_id = d.id and x.name = m.name);
