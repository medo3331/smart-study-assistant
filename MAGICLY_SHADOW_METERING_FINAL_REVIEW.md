# Magicly — Shadow Metering Final Review & Deployment Readiness

**Version:** 1.0 · **Date:** 5 Dec 2026 · **Mode:** قراءة وتحليل فقط — لم يُعدَّل أي ملف
**Repo:** `feat/community-c1-discovery` @ `dc8cf94a` · 111 مدخلًا untracked/modified (عمل متزامن محفوظ) · 84 worktree لم تُلمس

---

## 1. مراجعة Diff كاملًا

الـdiff للملفات الـ14 معدّلة (578+/70− مقابل HEAD) يشمل أيضًا hunks من جلسات سابقة (مثل حجز/استرجاع Credits في TTS). Hunks القياس المظلي من Phase A/A.1 راجعتها سطرًا سطرًا:

| المسار | نقاط القياس | الحالة |
|---|---|---|
| TTS (`app/api/voice/speak/route.ts`) | `meterBase` سطر 117 (هوية واحدة للحجز والقياس)؛ فشل HTTP سطر 144–158 (units=0 + `attempted_chars`)؛ نجاح سطر 161–172 (units=الحروف)؛ فشل شبكة سطر 186–198؛ Groq fallback في `speakWithGroq` (attemptNo=1) | ✅ كل المحاولات مغطاة، الكاش hit بلا حدث |
| STT (`lib/ai/transcription.ts:249–275`) | حدث لكل مزوّد في الحلقة، `attemptNo=i`، النجاح بوحدة `audio_seconds` الفعلية من `result.duration`، الفشل units=0 | ✅ |
| صور (`lib/ai/image-generator.ts:496–537`) | حدث لكل مولّد حُاول، النجاح يضم `cost_usd_actual` | ✅ |
| OCR (`lib/ai/media/ocr.ts`, `lib/extract-text.ts`) | صفحة لكل نداء ocr.space، صفحات PDF بمفاتيح `:p{N}` مستقلة | ✅ |
| بحث (`lib/ai/web-search.ts`) | حدث لكل نداء Tavily (1/2 كريدت)، فشله أيضًا | ✅ |
| Chat/Streaming | مقاس مسبقًا بالتوكنات: `routing.ts` (لكل محاولة) و`streaming-fallback.ts:68–80` (نهاية stream بـusage من المزوّد) | ✅ (بلا cost snapshot في metadata — P2-4) |

## 2. صحة OpenRouter `usage.cost`

- **المصدر:** `lib/ai/openrouter-image.ts:243–246` — تُقرأ من جسم استجابة المزوّد `payload.usage.cost` (حقل التكلفة المفوترة الرسمي في OpenRouter Images API).
- **الوحدة:** دولار أمريكي للعملية الواحدة (سعر لكل صورة عند الدقة المطلوبة — 1K هنا)، متوافقة مع سعر السجل $0.03/MP (1.05MP ≈ $0.0315).
- **التخزين:** `openrouter-image.ts:256–257` تُرجعها في `result.cost` → `image-generator.ts:523–528` يكتبها كـ`cost_usd_actual` في metadata الحدث **فقط عند `> 0`** (شرط `Number.isFinite && > 0`).
- **⚠️ نقطة حرجة تم التحقق منها:** عند غياب الحقل، OpenRouter wrapper يعيد `cost = 0` (سطر 257) — هذا الصفر الافتراضي **لا يصل أبدًا** إلى metadata لأن شرط `> 0` يستبعده، فيبقى التقدير `cost_usd_est` هو المرجع. لا يوجد مسار يخزّن صفرًا مزيفًا كتكلفة فعلية.
- **الدليل الاختباري:** `shadow-meter-wiring.test.ts:162–193` — استجابة مزيفة بـ`usage.cost=0.0315` ⇒ الحدث يحمل `cost_usd_est=0.0315` (تقدير) و`cost_usd_actual=0.0315` (فعلية) في حقول منفصلة.

## 3. Idempotency عند التكرار (Actual vs Estimated)

- **آلية واحدة لكل شيء:** `usage-accounting.ts:331–338` — upsert بـ`onConflict: "user_id,idempotency_key,attempt_no"` + `ignoreDuplicates: true`. **أول إدراج يفوز**؛ أي إعادة إرسال لنفس الهوية تُكتم بهدوء.
- **Actual وEstimated لا ينفصلان أبدًا:** كلاهما حقلان داخل **نفس صف metadata** (`shadow-meter.ts:357–371` — `cost_usd_est` من السجل ثم spread الـ`extraMetadata` الذي يحمل `cost_usd_actual`). لا يوجد سيناريو يُدرج أحدهما في صف والأخر في صف آخر ⇒ لا يمكن للاختلاف بينهما أن ينتج سجلين أو مضاعفة.
- **عند إعادة تنفيذ الطلب كاملًا:** كل مسار يولّد الهوية مرة واحدة لكل طلب منطقي — TTS `meterBase` (سطر 117)، image-gen/OCR `guard.refId` (حجز جديد = هوية جديدة)، STT التذكرة `stt:{claimId}`، البحث UUID لكل نداء. إعادة الطلب = هوية جديدة = حدث جديد **مشروع** (محاولة مزوّد جديدة فعلًا) — ليست مضاعفة قياس.
- **الحالة الوحيدة للتكرار:** إعادة إدراج على مستوى السيرفر لزائر (§5) — موثقة P2.

## 4. محاولات Fallback المدفوعة الفاشلة + Unknown

- **الدليل التنفيذي:** `shadow-meter.ts:342–351` — أي `status ≠ "completed"` ⇒ `costStatus="no-evidence"`: التكلفة `null` (تُحذف من metadata ولا تظهر صفرًا)، بغضّ النظر عن الوحدات.
- **الدليل الاختباري (شبكة حقيقية مزيفة):** `shadow-meter-wiring.test.ts:96–147` — OpenRouter يرجع 500 (مرتين: flux ثم seedream بنفس المفتاح) ثم Pollinations ينجح ⇒ 3 أحداث بـ`attempt_no` 0/1/2، الفاشلان `cost_status=no-evidence` و`cost_usd_est` غائب، والناجح `measured/unknown` (مُدعّم). و`:100–129` فشل الجميع ⇒ 3 أحداث فشل فقط + الاستثناء الأصلي يصل للمستدعي دون تغيير.
- **تكلفة العملية الكلية = SUM(cost_usd_est) GROUP BY idempotency_key** على الأحداث — كل المحاولات المدفوعة موجودة في المجموع، والفاشلة لا تساهم بصفر زائف.

## 5. هوية الزوار `userId=null`

- `usage-accounting.ts:313` — userId الفارغ ⇒ `user_id: null` (نفس سلوك `/api/demo`).
- **لا تصادم يفقد أحداثًا:** في Postgres `NULL != NULL` ⇒ سطرا زائر بنفس المفتاح **كلاهما يُخزَّن** (لا dedup صامت يفقد قياسًا).
- **المقابل:** إعادة إدراج سيرفرية نادرة تُنتج صفين لنفس المحاولة ⇒ مبالغة حساب، لا مضاعفة فوترة حقيقية. تأثيره محدود لأن القياس للزوار موجود فقط في مسارات STT (`lecture-transcription` مباشر + مسار التذكرة بسرّ الزائر). المعالجة المستقبلية: `UNIQUE NULLS NOT DISTINCT` في migration مستقبلية — **تغيير قاعدة بيانات خارج نطاق هذه المراجعة**.

## 6. تقارير التكلفة الأربع

`lib/admin/ai-usage.ts:226–280` (`fetchShadowCostSummary`):

| الفئة | العمود | التجميع | المجهول ≠ صفر؟ |
|---|---|---|---|
| Estimated | `costEstimated` + `costUsdKnown` | `sum(cost_usd_est) FILTER (WHERE cost_status='estimated')` (سطر 247) | ✅ يُجمع المقاس فقط |
| Unknown | `costUnknown` | عدّاد أحداث (`cost_status='unknown'` أو استنتاج خلفي من غياب cost_usd_est) | ✅ عدّاد، ليس مبلغًا |
| No-evidence | `costNoEvidence` | عدّاد (فشل/unmeasured) | ✅ |
| **Actual** | — | ⚠️ **فجوة:** `cost_usd_actual` **مخزّنة لكل حدث لكن غير مجمّعة في التقرير** (grep: صفر ورود في ai-usage.ts) | — |

**نتيجة النقطة 6:** المجاميع لا تعتبر المجهول صفرًا (مثبت بالـSQL). لكن **تقرير Actual غير مكتمل على مستوى التجميع** — البيانات موجودة ويمكن إضافتها بعمود `sum(metadata->>'cost_usd_actual')` واحد. إصلاح سطري واحد، لم يُنفَّذ لأن المهمة قراءة فقط ⇒ **P2**.

## 7. تغطية المسارات

### مغطاة (كل نداء فعلي لها يولّد حدثًا)
Chat/Agent/streaming (routing.ts + streaming-fallback.ts) · STT (ElevenLabs→Groq→AssemblyAI→Deepgram) · TTS (ElevenLabs + Groq fallback) · توليد الصور `/api/ai/image-gen` (السلسلة كاملة: flux→seedream→pollinations→dall-e→flux-pro→sdxl) · OCR (ocr.space في `ocr.ts` و`extract-text.ts`) · Web Research (Tavily عبر action-runner).

### ما زال خارج التغطية
| المسار | السبب | الأثر |
|---|---|---|
| **Image Studio `/api/ai/image`** (`route.ts:107` يستدعي `generateEducationalImage` **بلا metering**) | خطة ربط مستقلة (`MAGICLY_IMAGE_STUDIO_ACCOUNTING_PLAN.md`) تدمجه بالـLedger والقياس معًا | **فجوة القياس الوحيدة المتبقية على مسار مزوّد مدفوع فعلي** — استوديو الصور يستخدم نفس طبقة `generateEducationalImage`، فتكلفتها الفعلية غير مرصودة حتى الربط |
| Chat cost snapshot في metadata | التوكنات مخزّنة؛ التكلفة تُحتسب offline بالسجل | P2 — لا فقدان بيانات |
| Embeddings NVIDIA | بلا مستدعين (dead config) | لا أثر |

## 8. المخاطر (مرتبة)

| # | المخاطرة | المستوى | الحالة |
|---|---|---|---|
| R1 | أخطاء tsc في `lib/ai/ingest/` | ~~P1~~ **محسومة**: الجلسة المتزامنة أصلحت ملفاتها أثناء هذه المراجعة — `tsc --noEmit` الآن **نظيف بالكامل (exit 0، صفر أخطاء)** | مغلق |
| R2 | Image Studio خارج القياس | **P1** | خطة ربط قائمة — شرط لإعلان اكتمال الرؤية المالية، لا يمنع نشر القياس الحالي |
| R3 | تقرير Actual غير مجمّع | **P2** | سطر SQL واحد ناقص؛ البيانات مخزّنة |
| R4 | dedup الزوار (NULL != NULL) | **P2** | مبالغة حساب نادرة؛ migration مستقبلية |
| R5 | Chat بلا cost snapshot في metadata | **P2** | تكلفة قابلة للحساب offline من التوكنات |
| R6 | تحت-قياس إعادة تفريغ التذكرة بعد موت الدالة (نفس المفتاح يُكتم) | **P3** | مقصود لمنع المضاعفة؛ يُرصد من age الأحداث |

## 9. نتائج الفحوص (أثناء هذه المراجعة)

| الفحص | الأمر | النتيجة |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **✅ نظيف بالكامل — exit 0، صفر أخطاء** (بما فيها ingest بعد إصلاح الجلسة المتزامنة) |
| ESLint | `npx eslint` (ملفات القياس الـ17) | **✅ 0 أخطاء / 0 تحذيرات** |
| الاختبارات الكاملة | `npx vitest run` | **✅ 4219 passed / 0 failed** (339 ملفًا) — منها 31 اختبار قياس مظلي |

لا أدّعي أكثر من هذا: الفحوص أعلاه من مسارات تنفيذ فعلية شغّلت أثناء المراجعة.

## 10. القرار

### ✅ Ready for Production — بشرطَي متابعة (لا يمنعان النشر)

نظام القياس المظلي نفسه **جاهز للنشر**: كل مسار مزوّد مدفوع مغطى (عدا Image Studio المخطط له)، الفشل بلا تكلفة زائفة، المجهول لا يظهر صفرًا، التكرار لا يضاعف، وفشل القياس لا يعطل الخدمة — كلها مثبتة بتنفيذ فعلي لا بمراجعة كود فقط.

**الشروط المتبقية قبل/بعد النشر:**
1. **P1** — ربط Image Studio بالقياس والمحاسبة (الخطة قائمة) قبل إعلان "اكتمال الرؤية المالية".
2. **P2** — إضافة تجميع `cost_usd_actual` إلى `fetchShadowCostSummary` (سطر واحد، موافقة تعديل منفصلة).
3. **P2** — اعتماد سياسة dedup الزوار (migration `NULLS NOT DISTINCT` أو dedup في التقرير) في المرحلة B.
4. **P2** — إضافة cost snapshot لـChat في routing.ts (المرحلة C).
5. إعادة حساب الحصص النهائية من بيانات قياس فعلية 1–2 أسبوع بعد النشر (قرار التسعير يبقى معلّقًا على المالك).

**إقرار الحدود:** لم يُعدَّل أي ملف، لا SQL، لا DB، لا Production/Staging، لا Commit/Push/Deploy، لم يُلمس `lib/ai/ingest/` ولا أي عمل متزامن، ولم يتغير branch أو HEAD أو worktrees.
