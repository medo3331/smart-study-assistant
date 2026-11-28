# DEV-M3 — جزء ١٧: فيكس حرج — chess_room_create (column "code" is ambiguous)

**الفرع:** `feat/community-c1-discovery` · **db:** `130-chess-room-fix.sql` (مطبق على الإنتاج)

## المشكلة
- **إنشاء الغرف الخاصة (والريماتش) كان بيفشل** بالخطأ: `column reference "code" is ambiguous` (42702).
- **السبب**: `chess_room_create` دالة **plpgsql** مع `returns table (room_id uuid, code text)` — تعريف RETURNS TABLE في plpgsql بينشئ متغيرات output بنفس أسماء الأعمدة. الاستعلام الداخلي `select 1 from chess_rooms where code = new_code` بقى مش واضح: العمود ولا المتغير؟ (plpgsql.variable_conflict = error افتراضيًا).
- الغلطة كانت نايمة من db/126 — الاختبارات كانت عقد ملفات (contract) مش تنفيذ حقيقي على الداتابيز.

## الحل (`db/130`)
- إعادة تعريف `chess_room_create` بنفس التوقيع والصلاحيات — مع **تأهيل العمود باسم الجدول**: `from chess_rooms cr where cr.code = new_code`.
- مفيش أي تغيير في العقد: نفس الـ RPC والرد `(room_id, code)` — العميل من غير تعديل.

## التحقق (smoke على الإنتاج بمحاكاة مستخدم مسجّل)
- `chess_room_create('blitz', 300, 0, true)` → غرفة بكود 6 حروف ✅
- `chess_room_by_code(code)` → نفس الغرفة ✅
- `chess_join_queue` + `chess_leave_queue` → طابور الأونلاين سليم ✅
- **Audit** لكل دوال الشطرنج plpgsql في db/125/126/127/129/130: مفيش أي صيغة غامضة تانية (الباقي language sql أو مراجع مؤهلة).

## الاختبارات
- `tests/magic-chess-room-fix.test.ts` — جديد (3): الفيكس بالتأهيل + منع رجوع الصيغة الغامضة في النسخ الحية + عميل الغرف من غير تعديل.
- المجموع: كل اختبارات الشطرنج (88) ناجحة — `tsc` نظيف.

## درس مستقبلي
- أي دالة plpgsql جديدة بترجّع `returns table` لازم تراجع إن مفيش عمود بنفس اسم output متستخدم bare جواها — أو تتكتب language sql.
