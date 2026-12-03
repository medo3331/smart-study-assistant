import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import {
  isMagicStyleId,
  magicVoiceElevenId,
  MAGIC_STYLES,
  MAGIC_VOICES,
} from "@/lib/magic/magic-styles";

/* ==========================================================================
   🎭 اختيار الطالب — طباع ماجيك + الصوت.
   GET  → الاختيار الحالي + القوائم المتاحة (للواجهة).
   POST → حفظ { style?, voice? } — كل قيمة بتتطبق على allowlist قبل الحفظ.
   ========================================================================== */

export async function GET() {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const { data } = await supabase
    .from("profiles")
    .select("magic_style, magic_voice, gender")
    .eq("id", user.id)
    .maybeSingle();

  return NextResponse.json({
    ok: true,
    style: isMagicStyleId(data?.magic_style) ? data.magic_style : "magic",
    voice: magicVoiceElevenId(data?.magic_voice) ? data?.magic_voice : null,
    // 🚻 الجنس — male | female | null (مش محدد = صيغة محايدة).
    gender: data?.gender === "male" || data?.gender === "female" ? data.gender : null,
    styles: Object.values(MAGIC_STYLES).map(({ id, name, emoji, tagline, colors, voiceDefault }) => ({
      id, name, emoji, tagline, colors, voiceDefault,
    })),
    voices: MAGIC_VOICES,
  });
}

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  let body: { style?: unknown; voice?: unknown; gender?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "بيانات غير صالحة." } }, { status: 400 });
  }

  const patch: Record<string, string> = {};
  if (body.style !== undefined) {
    if (!isMagicStyleId(body.style)) {
      return NextResponse.json({ error: { message: "طباع غير معروفة." } }, { status: 400 });
    }
    patch.magic_style = body.style;
  }
  if (body.voice !== undefined) {
    const voice = magicVoiceElevenId(body.voice);
    if (!voice) {
      return NextResponse.json({ error: { message: "صوت غير معروف." } }, { status: 400 });
    }
    patch.magic_voice = body.voice as string;
  }
  // 🚻 جنس الطالب — بيظبط صيغ الترحيب («نورت/نورتي»). null = مش محدد (محايد).
  if (body.gender !== undefined) {
    if (body.gender !== null && body.gender !== "male" && body.gender !== "female") {
      return NextResponse.json({ error: { message: "قيمة الجنس غير معروفة." } }, { status: 400 });
    }
    if (body.gender === null) {
      (patch as Record<string, string | null>).gender = null;
    } else {
      patch.gender = body.gender;
    }
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: { message: "مفيش حاجة للتغيير." } }, { status: 400 });
  }

  const { error } = await supabase.from("profiles").update(patch).eq("id", user.id);
  if (error) {
    console.warn("[magic-persona] save failed:", error.message);
    return NextResponse.json({ error: { message: "معرفتش أحفظ الاختيار — جرب تاني." } }, { status: 500 });
  }

  return NextResponse.json({ ok: true, ...patch });
}
