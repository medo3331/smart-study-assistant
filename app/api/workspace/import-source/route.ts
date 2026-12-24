import { NextResponse } from "next/server";
import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { toMaterial, type MaterialRow } from "@/lib/pages-data";

export const maxDuration = 30;

const MAX_CONTENT_CHARS = 80_000;
const MAX_FETCH_BYTES = 1_500_000;
const FETCH_TIMEOUT_MS = 10_000;

/** حجب العناوين الداخلية والخاصة لمنع SSRF. */
function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  if (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) return true;
  return false;
}

function validatePublicUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (isPrivateOrLocalHostname(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") {
      const id = u.pathname.split("/").filter(Boolean)[0] ?? "";
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      const v = u.searchParams.get("v");
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split("/").filter(Boolean);
      if ((parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") && parts[1]) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 1_114_111 ? String.fromCodePoint(code) : "";
    });
}

function extractTitleFromHtml(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return "";
  return decodeHtmlEntities(m[1]).replace(/\s+/g, " ").trim().slice(0, 140);
}

function htmlToCleanText(html: string): string {
  const withoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ");
  const withBreaks = withoutNoise
    .replace(/<\/(p|div|section|article|li|h[1-6]|br|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(withBreaks)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_CONTENT_CHARS);
}

async function fetchTextWithLimits(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MagiclyStudyBot/1.0)",
        Accept: "text/html,text/plain,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    const contentLength = Number(res.headers.get("content-length") ?? "0");
    if (contentLength > MAX_FETCH_BYTES) throw new Error("RESPONSE_TOO_LARGE");
    const reader = res.body?.getReader();
    if (!reader) return await res.text();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_FETCH_BYTES) break;
        chunks.push(value);
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(merged);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchYouTubeTranscript(videoId: string): Promise<{ title: string; transcript: string }> {
  const watchHtml = await fetchTextWithLimits(`https://www.youtube.com/watch?v=${videoId}&hl=ar`);
  const rawTitle = extractTitleFromHtml(watchHtml).replace(/\s*-\s*YouTube$/i, "").trim();
  const title = rawTitle || `فيديو يوتيوب (${videoId})`;

  const tracksMatch = watchHtml.match(/"captionTracks"\s*:\s*(\[[\s\S]*?\])/);
  if (!tracksMatch) {
    return { title, transcript: "" };
  }
  type CaptionTrack = { baseUrl?: string; languageCode?: string };
  let tracks: CaptionTrack[] = [];
  try {
    tracks = JSON.parse(tracksMatch[1]) as CaptionTrack[];
  } catch {
    return { title, transcript: "" };
  }
  if (!Array.isArray(tracks) || tracks.length === 0) {
    return { title, transcript: "" };
  }
  const preferred =
    tracks.find((t) => t.languageCode?.startsWith("ar")) ??
    tracks.find((t) => t.languageCode?.startsWith("en")) ??
    tracks[0];
  if (!preferred?.baseUrl || !validatePublicUrl(preferred.baseUrl)) {
    return { title, transcript: "" };
  }
  const xml = await fetchTextWithLimits(preferred.baseUrl);
  const lines: string[] = [];
  const textRegex = /<text[^>]*>([\s\S]*?)<\/text>/gi;
  let m: RegExpExecArray | null;
  while ((m = textRegex.exec(xml)) !== null) {
    const line = decodeHtmlEntities(m[1]).replace(/\s+/g, " ").trim();
    if (line) lines.push(line);
  }
  return {
    title,
    transcript: lines.join(" ").trim().slice(0, MAX_CONTENT_CHARS),
  };
}

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(`workspace:import-source:${user.id}`, 12, 60_000, "message");
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as {
    mode?: unknown;
    title?: unknown;
    text?: unknown;
    url?: unknown;
    subjectId?: unknown;
  } | null;

  const mode = body?.mode;
  const customTitle = typeof body?.title === "string" ? body.title.trim().slice(0, 140) : "";
  const subjectId = typeof body?.subjectId === "string" && body.subjectId.trim() ? body.subjectId.trim() : null;

  let title = customTitle;
  let content = "";
  let fileType = "text/plain";

  try {
    if (mode === "text") {
      const rawText = typeof body?.text === "string" ? body.text.replace(/\x00/g, "").trim() : "";
      if (rawText.length < 20) {
        return NextResponse.json(
          { error: { message: "النص قصير جدًا — اكتب أو الصق 20 حرفًا على الأقل." } },
          { status: 400 },
        );
      }
      content = rawText.slice(0, MAX_CONTENT_CHARS);
      title = customTitle || content.split("\n")[0].trim().slice(0, 60) || "ملاحظة نصية";
      fileType = "text/plain";
    } else if (mode === "url") {
      const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
      const validUrl = validatePublicUrl(rawUrl);
      if (!validUrl) {
        return NextResponse.json(
          { error: { message: "الرابط غير صالح. اكتب رابط صفحة ويب عام يبدأ بـ https://." } },
          { status: 400 },
        );
      }
      const html = await fetchTextWithLimits(validUrl.toString());
      content = htmlToCleanText(html);
      if (content.length < 40) {
        return NextResponse.json(
          { error: { message: "مقدرناش نستخرج نص كافٍ من الصفحة دي. جرّب تنسخ النص وتضيفه كـ «نص مباشر»." } },
          { status: 422 },
        );
      }
      title = customTitle || extractTitleFromHtml(html) || validUrl.hostname;
      fileType = "text/html";
    } else if (mode === "youtube") {
      const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
      const videoId = extractYouTubeVideoId(rawUrl);
      if (!videoId) {
        return NextResponse.json(
          { error: { message: "رابط يوتيوب غير صالح. استخدم رابط فيديو زي youtube.com/watch?v=... أو youtu.be/..." } },
          { status: 400 },
        );
      }
      const { title: ytTitle, transcript } = await fetchYouTubeTranscript(videoId);
      if (transcript.length < 40) {
        return NextResponse.json(
          {
            error: {
              message:
                "الفيديو ده مالوش ترجمة/نص (Captions) متاح للاستخراج التلقائي. انسخ النص والصقه من تبويب «نص مباشر».",
            },
          },
          { status: 422 },
        );
      }
      content = transcript;
      title = customTitle || ytTitle;
      fileType = "video/youtube";
    } else {
      return NextResponse.json({ error: { message: "نوع المصدر غير صالح." } }, { status: 400 });
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : "";
    const msg =
      code === "RESPONSE_TOO_LARGE"
        ? "الصفحة كبيرة جدًا للاستيراد التلقائي."
        : "تعذّر جلب المحتوى من الرابط. تأكد إن الرابط متاح أو جرّب «نص مباشر».";
    return NextResponse.json({ error: { message: msg } }, { status: 422 });
  }

  const { data: inserted, error: insertError } = await supabase
    .from("materials")
    .insert({
      user_id: user.id,
      title: title.slice(0, 140),
      file_type: fileType,
      file_size: new TextEncoder().encode(content).byteLength,
      content,
      note: "",
      ...(subjectId ? { subject_id: subjectId } : {}),
    })
    .select("id, title, file_type, file_size, content, summary, key_questions, note, created_at")
    .single();

  if (insertError || !inserted) {
    console.error("import-source insert failed:", insertError);
    return NextResponse.json({ error: { message: "تعذّر حفظ المصدر في الدفتر." } }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    material: toMaterial(inserted as MaterialRow),
  });
}
