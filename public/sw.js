/* ماجيكلي — Service Worker
   بيعمل حاجتين:
   1) أوفلاين (كاش): القشرة، أصول Next، والصفحات اللي المستخدم فتحها قبل كده
      تشتغل من غير نت. أي صفحة لسه ما اتفتحتش بتوريه صفحة أوفلاين لطيفة.
   2) Web Push: استقبال الإشعارات — نفس السلوك القديم بالظبط.

   الملف plain JS في public/ وبيتقدّم من /sw.js — Next مابيعملّهوش build،
   فمينفعش نكتب فيه TypeScript ولا imports.

   ⚠️ حدود مهمة: البيانات الحية (Supabase, Groq/AI) والدخول محتاجين نت
   بطبيعتهم. الكاش بيخزّن نفس-الأصل (same-origin) بس؛ أي طلب لدومين تاني
   بيتساب للشبكة عشان مانخزّنش بيانات مستخدم أو ردود ذكاء اصطناعي بالغلط. */

/* ⚠️ زوّد الرقم ده مع أي تعديل في السيرفس وركر عشان الكاش القديم يتمسح
   ويتفعّل الجديد للمستخدمين. */
const VERSION = "v6";
const PRECACHE = `magicly-precache-${VERSION}`;
const STATIC = `magicly-static-${VERSION}`;
const PAGES = `magicly-pages-${VERSION}`;
const RSC = `magicly-rsc-${VERSION}`;
const CURRENT_CACHES = [PRECACHE, STATIC, PAGES, RSC];

/* صفحة الأوفلاين لازم تتخزّن وقت التنصيب عشان تبقى موجودة من غير نت. */
const OFFLINE_URL = "/offline.html";

/* أصول أساسية نحاول نخزّنها. best-effort: لو واحدة فشلت مايفشلش التنصيب كله. */
const PRECACHE_ASSETS = [
  OFFLINE_URL,
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/favicon.ico",
];

/* سقف لكاش الصفحات عشان مايكبرش من غير حدود. */
const MAX_PAGES = 60;

/* مهلة الشبكة لصفحات التنقّل: لو الاتصال بطيء جدًا (مش مقطوع) بنرجّع
   النسخة المخزّنة فورًا بدل ما نسيب المستخدم مستني، ونحدّث الكاش في
   الخلفية. لو مفيش نسخة مخزّنة بنكمّل الانتظار عادي. */
const NAVIGATION_TIMEOUT = 3500;

/* الصفحات العامة الوحيدة المسموح تخزينها أوفلاين. أي صفحة تانية
   (داشبورد، امتحانات، دردشة...) ممكن تحمل بيانات المستخدم — بتظهر من
   الشبكة بس، وعند الأوفلاين بتستلم صفحة الأوفلاين. ده اللي بيخلي مسح
   الكاش عند الخروج (lib/pwa-cache.ts) كافي للخصوصية. */
const PUBLIC_PAGES = new Set([
  "/",
  "/welcome",
  "/login",
  "/register",
  "/pricing",
  "/privacy",
  "/terms",
  "/faq",
]);

function publicPagePath(url) {
  let p = url.pathname;
  if (p.length > 1 && p.endsWith("/")) p = p.replace(/\/+$/, "");
  return p;
}

// =====================================================================
// دورة حياة السيرفس وركر
// =====================================================================

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PRECACHE);
      // offline.html حرجة — لو فشلت مافيش فايدة، بس مانرميش استثناء يوقف التنصيب.
      try {
        await cache.add(OFFLINE_URL);
      } catch {
        /* هنحاول تاني وقت الـ fetch */
      }
      // باقي الأصول best-effort.
      await Promise.allSettled(
        PRECACHE_ASSETS.filter((u) => u !== OFFLINE_URL).map((u) => cache.add(u))
      );
      // فعّل النسخة الجديدة من غير ما نستنى قفل كل التابات.
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // امسح أي كاش بتاعنا من نسخة قديمة.
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith("magicly-") && !CURRENT_CACHES.includes(k))
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

// =====================================================================
// استراتيجيات الكاش
// =====================================================================

/* أصل ثابت؟ (أصول Next الهاش‌د، خطوط، صور، صوت...) دي آمنة للكاش-أول
   لأن أسماءها بتتغيّر مع أي تعديل. */
function isStaticAsset(url) {
  if (url.pathname.startsWith("/_next/static/")) return true;
  return /\.(?:css|js|mjs|woff2?|ttf|otf|eot|png|jpe?g|gif|svg|webp|avif|ico|mp3|wav|ogg|webmanifest)$/i.test(
    url.pathname
  );
}

/* كاش-أول: لو موجود في الكاش رجّعه فوراً، وإلا هاته من الشبكة وخزّنه. */
async function cacheFirst(request, cacheName) {
  let cached = null;
  try { cached = await caches.match(request); } catch {}
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res && res.ok && res.type === "basic") {
      try {
        const cache = await caches.open(cacheName);
        cache.put(request, res.clone());
      } catch {}
    }
    return res;
  } catch {
    return cached || new Response("", { status: 503, statusText: "Service Unavailable" });
  }
}

/* fetch بمهلة: لو الشبكة علّقت أكتر من `ms` بنقطع ونقرّر بناءً على الكاش. */
function fetchWithTimeout(request, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(request, { signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  );
}

/* شبكة-أول للصفحات: هات أحدث نسخة من الشبكة وخزّنها، ولو مفيش نت
   رجّع النسخة المخزّنة، ولو مفيش رجّع صفحة الأوفلاين.
   ⚠️ التخزين للصفحات العامة بس (PUBLIC_PAGES) — الصفحات الخاصة ما
   بتتخزّنش أصلًا حتى لو الاستجابة ناجحة. */
async function networkFirstPage(request, event) {
  let cache = null;
  try { cache = await caches.open(PAGES); } catch { cache = null; }

  const cacheable = PUBLIC_PAGES.has(publicPagePath(new URL(request.url)));

  try {
    const res = await fetchWithTimeout(request, NAVIGATION_TIMEOUT);
    /* `res.redirected` معناها إن السيرفر حوّلنا لمكان تاني — أغلب الوقت
       صفحة محمية حوّلت لـ /login. لو خزّنّا ده تحت مفتاح الصفحة الأصلية،
       المستخدم أوفلاين هيلاقي صفحة دخول مكان صفحته. سيبها من غير كاش. */
    if (cacheable && res && res.ok && res.type === "basic" && !res.redirected && cache) {
      try {
        cache.put(request, res.clone());
        trimCache(PAGES, MAX_PAGES);
      } catch {}
    }
    return res;
  } catch (networkError) {
    let cached = null;
    if (cache) {
      try { cached = await cache.match(request); } catch {}
    }
    if (cached) {
      /* عندنا نسخة — نرجّعها فورًا ونحدّث الكاش في الخلفية
         (stale-while-revalidate) عشان الزيارة الجاية تكون محدّثة. */
      if (event && cacheable) {
        event.waitUntil(
          (async () => {
            try {
              const fresh = await fetch(request);
              if (fresh && fresh.ok && fresh.type === "basic" && !fresh.redirected && cache) {
                try {
                  cache.put(request, fresh.clone());
                  trimCache(PAGES, MAX_PAGES);
                } catch {}
              }
            } catch {}
          })()
        );
      }
      return cached;
    }
    /* مفيش نسخة مخزّنة: لو دي مجرد مهلة (النت بطيء مش مقطوع) بنكمّل
       انتظار الشبكة من غير مهلة — صفحة الأوفلاين هنا أسوأ من الانتظار. */
    if (networkError && networkError.name === "AbortError") {
      try { return await fetch(request); } catch {}
    }
    let offline = null;
    try { offline = await caches.match(OFFLINE_URL); } catch {}
    return (
      offline ||
      new Response("أنت غير متصل بالإنترنت.", {
        status: 503,
        statusText: "Offline",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      })
    );
  }
}

/* يقصّ أقدم المدخلات لو الكاش عدّى الحد. */
async function trimCache(cacheName, maxItems) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  const excess = keys.length - maxItems;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

/* شبكة-أول لطلبات RSC — نفس منطق الصفحات بس في كاش منفصل (RSC) عشان
   بيانات الـ flight بتاعت الـ router ماتتخامش مع مستندات الصفحات.
   لو فشلت الشبكة ومفيش كاش بنرجّع 503 بدل صفحة HTML — الراوتر متوقع
   بيانات flight مش مستند، وصفحة أوفلاين هنا بتكسر التنقّل الناعم. */
async function networkFirstRsc(request, event) {
  let cache = null;
  try { cache = await caches.open(RSC); } catch { cache = null; }
  try {
    const res = await fetchWithTimeout(request, NAVIGATION_TIMEOUT);
    if (res && res.ok && res.type === "basic" && cache) {
      try {
        cache.put(request, res.clone());
        trimCache(RSC, MAX_PAGES);
      } catch {}
    }
    return res;
  } catch (networkError) {
    let cached = null;
    if (cache) {
      try { cached = await cache.match(request); } catch {}
    }
    if (cached) {
      /* نسخة موجودة — نرجّعها فورًا ونحدّث في الخلفية. */
      if (event) {
        event.waitUntil(
          (async () => {
            try {
              const fresh = await fetch(request);
              if (fresh && fresh.ok && fresh.type === "basic" && cache) {
                try {
                  cache.put(request, fresh.clone());
                  trimCache(RSC, MAX_PAGES);
                } catch {}
              }
            } catch {}
          })()
        );
      }
      return cached;
    }
    if (networkError && networkError.name === "AbortError") {
      try { return await fetch(request); } catch {}
    }
    return new Response("", { status: 503, statusText: "Service Unavailable" });
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // GET بس — POST/PUT وغيره تعدّي على الشبكة عادي.
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // نفس الأصل بس. Supabase/تحليلات/جوجل... تتساب للشبكة (مانخزّنش بيانات خارجية).
  if (url.origin !== self.location.origin) return;

  // الـ API ومسارات الأوث دايماً شبكة — عمرها ما تتخزّن.
  // /auth/* فيه ردود تحويل (302) بتحمل كود الجلسة، ولازم توصل للسيرفر
  // نضيفة من غير أي تدخّل مننا — أي كاش هنا معناه دخول بايظ.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) {
    return;
  }

  // طلبات RSC (تنقّل ناعم + prefetch بتاع Next): للصفحات العامة بيدخل
  // نفس المعاملة — شبكة-أول بمهلة وكاش رجوع — في كاش منفصل. الصفحات
  // الخاصة بتفضل شبكة بس (مابتتخزنش أصلًا)، فالتنقّل الناعم أوفلاين
  // بيبقى شغال على اللي اتفتح قبل كده من غير ما بيانات حد تتخزن.
  if (request.headers.get("RSC") === "1" || url.searchParams.has("_rsc")) {
    if (PUBLIC_PAGES.has(publicPagePath(url))) {
      event.respondWith(networkFirstRsc(request, event));
    }
    return;
  }

  // Bypass SW interception for large WASM/ffmpeg assets.
  // Reason: respondWith+cache.put on ~32MB ffmpeg-core.wasm returns a network error (see FFmpeg loading report). Let browser fetch directly.
  const isLargeWasmAsset =
    url.pathname.startsWith("/ffmpeg/") ||
    url.pathname.includes("/wasm/") ||
    url.pathname.endsWith(".wasm");

  if (isLargeWasmAsset) return;

  // أصول ثابتة → كاش-أول.
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request, STATIC));
    return;
  }

  // تنقّل لصفحة كاملة → شبكة-أول (بمهلة) مع رجوع لصفحة الأوفلاين.
  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(request, event));
    return;
  }

  // أي GET تاني من نفس الأصل → شبكة، وعند الفشل جرّب الكاش.
  event.respondWith(
    (async () => {
      try {
        return await fetch(request);
      } catch {
        const cached = await caches.match(request);
        return cached || new Response("", { status: 503, statusText: "Service Unavailable" });
      }
    })()
  );
});

// =====================================================================
// Web Push — نفس السلوك القديم (اتساب زي ما هو)
// =====================================================================

// 🔔 بيتنفذ لما السيرفر يبعت push notification فعلي
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "🔥 حافظ على سلسلتك!", body: event.data ? event.data.text() : "" };
  }

  const title = data.title || "🔥 حافظ على سلسلتك!";
  const options = {
    body: data.body || "لسه ما ذاكرتش النهارده... خلي السلسلة ماتنكسرش!",
    icon: data.icon || "/favicon.ico",
    badge: "/favicon.ico",
    /* التاج من السيرفر: إشعار جديد بنفس التاج بيستبدل القديم بدل ما يكوم
       فوقه. مهم لتذكير السلسلة (cron يومي + إشعار محلي من نفس الصفحة). */
    ...(data.tag ? { tag: String(data.tag) } : {}),
    data: { url: data.url || "/dashboard" },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// 👆 لما المستخدم يدوس على الإشعار، يفتحله التطبيق
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/dashboard";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if (client.url.includes(targetUrl) && "focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// يسمح للصفحة تطلب تفعيل نسخة جديدة فوراً (اختياري — التفعيل بيحصل تلقائي كمان).
self.addEventListener("message", (event) => {
  const data = event.data;
  if (data === "SKIP_WAITING" || (data && data.type === "SKIP_WAITING")) {
    self.skipWaiting();
  }
});
