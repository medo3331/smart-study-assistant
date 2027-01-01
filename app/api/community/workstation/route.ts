// ===========================================================================
// MAGICLY — Community C43: Workstation API (كافيه المذاكرة)
// GET    /api/community/workstation — لوحة الطلاب اللي بيذاكروا دلوقتي
// POST   /api/community/workstation — انضمام/تحديث/نبض { subject, status }
// DELETE /api/community/workstation — خروج من الورشة
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient, socialNotify } from "@/lib/community/handlers";
import { scanCommunityText } from "@/lib/community/moderation";
import { getActiveDecor } from "@/lib/community/cafe";
import { MENU_BY_ID, DRINK_IDS, CAFE_WELCOME_COINS, CAFE_GIFT_EVERY_MINUTES, CAFE_GIFT_COINS } from "@/lib/cafe/menu";

export const dynamic = "force-dynamic";

const ONLINE_WINDOW_MS = 90_000;

type ProfileRow = {
  id: string;
  display_name: string | null;
  faculty_name: string | null;
  university_name: string | null;
  public_user_code: string | null;
};
type SocialRow = {
  user_id: string;
  avatar_url: string | null;
  faculty: string | null;
  university: string | null;
  show_academic_info: boolean;
};
type PresenceRow = { user_id: string; subject: string; status: string; drink: string; mood?: string; zone?: string; activity?: string; joined_at: string; last_seen_at: string };

const DRINKS = DRINK_IDS;
// C47 — مزاج الطالب الظاهر فوق شخصيته في الكافيه
const MOODS = ["happy", "frown", "tense", "sleepy", "stuck", "focused"];
const GREET_KINDS = ["wave", "encourage", "coffee"];
// C48 — مناطق الكافيه وأنشطة اللاونج
const ZONES = ["study", "lounge"];
const LOUNGE_ACTIVITIES = ["chess", "match", "chat"];
const DRINKS_LABEL: Record<string, string> = Object.fromEntries(Object.values(MENU_BY_ID).map((m) => [m.id, m.label]));

type AuthedClient = NonNullable<Awaited<ReturnType<typeof getAuthedClient>>>["client"];

// C48 — المحفظة الوهمية: تتنشأ بـ١٠٠ عملة أول مرة، وهدية +٢٥ كل ١٠ دقائق مذاكرة
async function ensureWallet(client: AuthedClient, userId: string) {
  const { data } = await client
    .from("cafe_wallets")
    .select("coins, reward_tier")
    .eq("user_id", userId)
    .maybeSingle();
  if (data) return data as { coins: number; reward_tier: number };
  const { error } = await client.from("cafe_wallets").insert({ user_id: userId, coins: CAFE_WELCOME_COINS, reward_tier: 0 });
  if (error) return null; // جدول المحفظة لسه ما اتطبقش (مايجريشن 147) — نكمّل من غيره
  return { coins: CAFE_WELCOME_COINS, reward_tier: 0 };
}

async function creditStudyGift(client: AuthedClient, userId: string, joinedAtIso: string, status: string) {
  const wallet = await ensureWallet(client, userId);
  if (!wallet) return null;
  if (status !== "studying") return { granted: 0, coins: wallet.coins };
  const mins = Math.floor((Date.now() - new Date(joinedAtIso).getTime()) / 60_000);
  const tier = Math.floor(mins / CAFE_GIFT_EVERY_MINUTES);
  if (tier <= wallet.reward_tier) return { granted: 0, coins: wallet.coins };
  const granted = (tier - wallet.reward_tier) * CAFE_GIFT_COINS;
  const coins = wallet.coins + granted;
  const { error } = await client
    .from("cafe_wallets")
    .update({ coins, reward_tier: tier, updated_at: new Date().toISOString() })
    .eq("user_id", userId);
  if (error) return { granted: 0, coins: wallet.coins };
  return { granted, coins };
}

export async function GET() {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const since = new Date(Date.now() - ONLINE_WINDOW_MS).toISOString();
    const { data: presence, error } = await auth.client
      .from("workstation_presence")
      .select("*")
      .gt("last_seen_at", since)
      .order("last_seen_at", { ascending: false })
      .limit(100);
    if (error) {
      console.error("[workstation] list error:", error);
      return NextResponse.json({ success: false, error: "Failed to load workstation." }, { status: 500 });
    }

    const rows = (presence ?? []) as PresenceRow[];
    const userIds = rows.map((r) => r.user_id);
    const [profilesRes, socialsRes] = await Promise.all([
      userIds.length
        ? auth.client.from("profiles").select("id, display_name, faculty_name, university_name, public_user_code").in("id", userIds)
        : Promise.resolve({ data: [], error: null }),
      userIds.length
        ? auth.client.from("social_profiles").select("user_id, avatar_url, faculty, university, show_academic_info").in("user_id", userIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const profiles = new Map<string, ProfileRow>();
    for (const p of (profilesRes.data ?? []) as ProfileRow[]) profiles.set(p.id, p);
    const socials = new Map<string, SocialRow>();
    for (const s of (socialsRes.data ?? []) as SocialRow[]) socials.set(s.user_id, s);

    const students = rows.map((r) => {
      const p = profiles.get(r.user_id);
      const s = socials.get(r.user_id);
      const showAcademic = s?.show_academic_info !== false;
      return {
        user_id: r.user_id,
        name: p?.display_name || "طالب",
        public_user_code: p?.public_user_code ?? null,
        avatar_url: s?.avatar_url ?? null,
        faculty: showAcademic ? s?.faculty || p?.faculty_name || null : null,
        university: showAcademic ? s?.university || p?.university_name || null : null,
        subject: r.subject,
        status: r.status,
        drink: r.drink,
        mood: r.mood && MOODS.includes(r.mood) ? r.mood : "focused",
        zone: r.zone && ZONES.includes(r.zone) ? r.zone : "study",
        activity: r.activity && (r.activity === "study" || LOUNGE_ACTIVITIES.includes(r.activity)) ? r.activity : "study",
        joined_at: r.joined_at,
      };
    });
    // أنا أول الكروت
    students.sort((a, b) => Number(b.user_id === auth.user.id) - Number(a.user_id === auth.user.id));

    const me = rows.find((r) => r.user_id === auth.user.id) ?? null;

    // C47 — تحيات وصلتني قريب (آخر ٣٠ ثانية) + الطلبات المعلقة لكل الجالسين
    const [greetingsRes, pendingRes] = await Promise.all([
      auth.client
        .from("cafe_reactions")
        .select("id, kind, from_user, created_at")
        .eq("to_user", auth.user.id)
        .gt("created_at", new Date(Date.now() - 30_000).toISOString())
        .order("created_at", { ascending: false })
        .limit(5),
      auth.client
        .from("cafe_orders")
        .select("id, user_id, drink, menu_item, kind, created_at")
        .eq("status", "pending")
        .order("created_at")
        .limit(20),
    ]);
    const greetingsRaw = (greetingsRes.data ?? []) as { id: string; kind: string; from_user: string; created_at: string }[];
    let greetings: { id: string; kind: string; from_user: string; from_name: string; created_at: string }[] = greetingsRaw.map((g) => ({ ...g, from_name: "طالب" }));
    if (greetingsRaw.length) {
      const { data: senderProfiles } = await auth.client
        .from("profiles")
        .select("id, display_name")
        .in("id", greetingsRaw.map((g) => g.from_user));
      const names = new Map(((senderProfiles ?? []) as { id: string; display_name: string | null }[]).map((p) => [p.id, p.display_name || "طالب"]));
      greetings = greetingsRaw.map((g) => ({ ...g, from_name: names.get(g.from_user) ?? "طالب" }));
    }

    // C45 — طلبيات الويتر + الديكور + الفعاليات
    // C48 — محفظتي الوهمية
    const { data: wallet } = me
      ? await auth.client.from("cafe_wallets").select("coins, reward_tier").eq("user_id", auth.user.id).maybeSingle()
      : { data: null };

    const [ordersRes, decor, eventsRes] = await Promise.all([
      auth.client
        .from("cafe_orders")
        .select("id, drink, menu_item, kind, status, created_at, served_at")
        .eq("user_id", auth.user.id)
        .order("created_at", { ascending: false })
        .limit(5),
      getActiveDecor(auth.client),
      auth.client
        .from("cafe_events")
        .select("id, title, description, starts_at, ends_at")
        .gt("ends_at", new Date().toISOString())
        .order("starts_at")
        .limit(5),
    ]);

    return NextResponse.json({
      success: true,
      students,
      online: students.length,
      me: me
        ? {
            subject: me.subject,
            status: me.status,
            drink: me.drink,
            mood: me.mood && MOODS.includes(me.mood) ? me.mood : "focused",
            zone: me.zone && ZONES.includes(me.zone) ? me.zone : "study",
            activity: me.activity && (me.activity === "study" || LOUNGE_ACTIVITIES.includes(me.activity)) ? me.activity : "study",
            joined_at: me.joined_at,
            coins: wallet ? (wallet as { coins: number }).coins : null,
          }
        : null,
      orders: ordersRes.data ?? [],
      pendingOrders: pendingRes.data ?? [],
      greetings,
      decor,
      events: eventsRes.data ?? [],
    });
  } catch (e) {
    console.error("[workstation] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const body = await req.json().catch(() => null);

    // C47 — تحية / تشجيع / عزومة مشروب لطالب جالس جنبك في الكافيه
    if (body?.action === "greet") {
      const target = typeof body?.target === "string" ? body.target : null;
      const kind = typeof body?.kind === "string" && GREET_KINDS.includes(body.kind) ? body.kind : null;
      if (!target || !kind || target === auth.user.id) {
        return NextResponse.json({ success: false, error: "تحية غير صالحة." }, { status: 400 });
      }
      const { data: targetSeat } = await auth.client
        .from("workstation_presence")
        .select("user_id, drink")
        .eq("user_id", target)
        .gt("last_seen_at", new Date(Date.now() - ONLINE_WINDOW_MS).toISOString())
        .maybeSingle();
      if (!targetSeat) {
        return NextResponse.json({ success: false, error: "الطالب مش موجود في الكافيه دلوقتي." }, { status: 404 });
      }
      // منع الإغراق: تحية واحدة لنفس الشخص كل ١٠ ثوانٍ
      const { data: recent } = await auth.client
        .from("cafe_reactions")
        .select("id")
        .eq("from_user", auth.user.id)
        .eq("to_user", target)
        .gt("created_at", new Date(Date.now() - 10_000).toISOString())
        .limit(1);
      if (recent && recent.length > 0) {
        return NextResponse.json({ success: false, error: "استنى شوية قبل ما تبعتله تاني." }, { status: 429 });
      }
      const { error: greetError } = await auth.client
        .from("cafe_reactions")
        .insert({ from_user: auth.user.id, to_user: target, kind });
      if (greetError) {
        console.error("[workstation/greet] error:", greetError);
        return NextResponse.json({ success: false, error: "معرفناش نبعت التحية." }, { status: 500 });
      }
      // ☕ عزومة: الويتر يجيبله مشروبه اللي بيحبه
      if (kind === "coffee") {
        const treatDrink = DRINKS.includes((targetSeat as { drink: string }).drink)
          ? (targetSeat as { drink: string }).drink
          : "qahwa";
        await auth.client.from("cafe_orders").insert({ user_id: target, drink: treatDrink }).then(() => undefined);
      }
      const greetText =
        kind === "wave"
          ? "👋 حد بيقولك أهلاً في كافيه المذاكرة!"
          : kind === "encourage"
            ? "💪 حد بيشجعك — كمّل يا بطل!"
            : kind === "coffee"
              ? "☕ حد عزمك على مشروبك — الويتر في الطريق!"
              : "😂 حد بيقولك نكتة في الكافيه — استنى الضحك!";
      void socialNotify(auth.client, target, greetText, "من كافيه المذاكرة — رد التحية بتحية ☕", "/community/workstation");
      return NextResponse.json({ success: true });
    }

    // C49 — نكتة بين الشخصيات (كوميكس الكافيه)
    if (body?.action === "joke") {
      const target = typeof body?.target === "string" ? body.target : null;
      const joke = typeof body?.joke === "string" ? body.joke.trim() : null;
      if (!target || !joke || target === auth.user.id || joke.length > 200) {
        return NextResponse.json({ success: false, error: "النكتة غير صالحة." }, { status: 400 });
      }
      const { data: targetSeat } = await auth.client
        .from("workstation_presence")
        .select("user_id")
        .eq("user_id", target)
        .gt("last_seen_at", new Date(Date.now() - ONLINE_WINDOW_MS).toISOString())
        .maybeSingle();
      if (!targetSeat) {
        return NextResponse.json({ success: false, error: "الصديق مش موجود في الكافيه دلوقتي." }, { status: 404 });
      }
      const { error } = await auth.client.from("cafe_reactions").insert({
        from_user: auth.user.id,
        to_user: target,
        kind: "joke",
      });
      if (error) {
        console.error("[workstation/joke] error:", error);
        return NextResponse.json({ success: false, error: "معرفناش نبعت النكتة." }, { status: 500 });
      }
      void socialNotify(auth.client, target, "😂 نكتة جديدة!", `صاحبك بيقولك: "${joke}"`, "/community/workstation");
      return NextResponse.json({ success: true });
    }

    // C45 — طلب من الويتر · C48: صنف من القائمة (مشروب مصري/أجنبي أو أكل) بعملة الكافيه
    if (body?.action === "order") {
      const itemId = typeof body?.item === "string" ? body.item : typeof body?.drink === "string" ? body.drink : null;
      const item = itemId ? MENU_BY_ID[itemId] : undefined;
      if (!item) {
        return NextResponse.json({ success: false, error: "صنف غير صالح." }, { status: 400 });
      }
      const { data: membership } = await auth.client
        .from("workstation_presence")
        .select("user_id, drink")
        .eq("user_id", auth.user.id)
        .maybeSingle();
      if (!membership) {
        return NextResponse.json({ success: false, error: "ادخل الكافيه الأول." }, { status: 403 });
      }
      // خصم السعر من المحفظة الوهمية (لو الجدول موجود)
      const wallet = await ensureWallet(auth.client, auth.user.id);
      let charged = false;
      if (wallet) {
        if (wallet.coins < item.price) {
          return NextResponse.json(
            { success: false, error: `رصيدك ${wallet.coins} 🪙 — محتاج ${item.price} 🪙. ذاكر شوية وهدية الكافيه جاية 🎁`, coins: wallet.coins },
            { status: 402 },
          );
        }
        const { error: payError } = await auth.client
          .from("cafe_wallets")
          .update({ coins: wallet.coins - item.price, updated_at: new Date().toISOString() })
          .eq("user_id", auth.user.id);
        if (!payError) charged = true;
      }
      const currentDrink = (membership as { drink: string }).drink;
      const { error } = await auth.client.from("cafe_orders").insert({
        user_id: auth.user.id,
        drink: item.kind === "drink" ? item.id : DRINKS.includes(currentDrink) ? currentDrink : "qahwa",
        menu_item: item.id,
        kind: item.kind,
      });
      if (error) {
        console.error("[workstation/order] error:", error);
        if (charged && wallet) {
          await auth.client
            .from("cafe_wallets")
            .update({ coins: wallet.coins, updated_at: new Date().toISOString() })
            .eq("user_id", auth.user.id);
        }
        return NextResponse.json({ success: false, error: "تعذّر إرسال الطلب." }, { status: 500 });
      }
      return NextResponse.json({ success: true, coins: wallet ? wallet.coins - (charged ? item.price : 0) : null });
    }

    const subject = typeof body?.subject === "string" ? body.subject.trim() : "عام";
    const status = body?.status === "break" ? "break" : "studying";
    const drink = typeof body?.drink === "string" && DRINKS.includes(body.drink) ? body.drink : "qahwa";
    const mood = typeof body?.mood === "string" && MOODS.includes(body.mood) ? body.mood : "focused";
    // C48 — المنطقة والنشاط: ركن المذاكرة أو اللاونج (شطرنج/ماتش/دردشة)
    const zone = typeof body?.zone === "string" && ZONES.includes(body.zone) ? body.zone : "study";
    const activity =
      zone === "study"
        ? "study"
        : typeof body?.activity === "string" && LOUNGE_ACTIVITIES.includes(body.activity)
          ? body.activity
          : "chat";

    if (subject.length < 1 || subject.length > 40) {
      return NextResponse.json({ success: false, error: "المادة من 1 لـ 40 حرف." }, { status: 400 });
    }

    // 🛡️ فحص المادة (fail-open)
    const { data: hasBlockedWord } = await auth.client.rpc("community_text_has_blocked_word", { p_text: subject });
    if (hasBlockedWord === true) {
      return NextResponse.json({ success: false, code: "content_blocked", error: "المادة فيها عبارة مخالفة." }, { status: 409 });
    }
    const scan = await scanCommunityText(subject);
    if (scan.violation) {
      return NextResponse.json({ success: false, code: "content_blocked", error: "Rejected." }, { status: 409 });
    }

    // محاولات متدرجة لحد ما مايجريشن 147/146 تتطبق: كاملة ← من غير مناطق ← من غير مزاج
    const payloads = [
      { user_id: auth.user.id, subject, status, drink, last_seen_at: new Date().toISOString(), mood, zone, activity },
      { user_id: auth.user.id, subject, status, drink, last_seen_at: new Date().toISOString(), mood },
      { user_id: auth.user.id, subject, status, drink, last_seen_at: new Date().toISOString() },
    ];
    let error: unknown = null;
    for (const payload of payloads) {
      ({ error } = await auth.client.from("workstation_presence").upsert(payload, { onConflict: "user_id" }));
      if (!error) break;
    }
    if (error) {
      console.error("[workstation] upsert error:", error);
      return NextResponse.json({ success: false, error: "Failed to join." }, { status: 500 });
    }

    // C48 — هدية الكافيه: +٢٥ 🪙 كل ١٠ دقائق مذاكرة متواصلة
    let granted = 0;
    const { data: myPresence } = await auth.client
      .from("workstation_presence")
      .select("joined_at")
      .eq("user_id", auth.user.id)
      .maybeSingle();
    if (myPresence) {
      const gift = await creditStudyGift(auth.client, auth.user.id, (myPresence as { joined_at: string }).joined_at, status);
      granted = gift?.granted ?? 0;
      if (granted > 0) {
        void socialNotify(
          auth.client,
          auth.user.id,
          `🎁 هدية الكافيه +${CAFE_GIFT_COINS} 🪙`,
          "كافأتك على مذاكرتك المتواصلة في كافيه المذاكرة — اطلب بيها حاجة حلوة ☕",
          "/community/workstation",
        );
      }
    }

    // C45 — الويتر بيقدّم الطلب بعد ~45 ثانية من النبض (محاكاة توصيل حقيقي)
    const { data: dueOrders } = await auth.client
      .from("cafe_orders")
      .select("id, drink, menu_item, created_at")
      .eq("user_id", auth.user.id)
      .eq("status", "pending")
      .lt("created_at", new Date(Date.now() - 45_000).toISOString());
    for (const order of (dueOrders ?? []) as { id: string; drink: string; menu_item?: string | null }[]) {
      await auth.client.from("cafe_orders").update({ status: "served", served_at: new Date().toISOString() }).eq("id", order.id);
      // C49 — المزاج يتحسن لما يشرب/request بيوصله
      await auth.client.from("workstation_presence").upsert({ user_id: auth.user.id, mood: "happy" }, { onConflict: "user_id" });
      const drinkLabel = (order.menu_item && MENU_BY_ID[order.menu_item]?.label) || DRINKS_LABEL[order.drink] || "طلبك";
      void socialNotify(
        auth.client,
        auth.user.id,
        `🧑‍🍳 ${drinkLabel} وصلت!`,
        "الويتر جابلك طلبك من كافيه المذاكرة — بالهنا والشفا ☕",
        "/community/workstation",
      );
    }
    return NextResponse.json({ success: true, granted });
  } catch (e) {
    console.error("[workstation] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const { error } = await auth.client.from("workstation_presence").delete().eq("user_id", auth.user.id);
    if (error) {
      console.error("[workstation] delete error:", error);
      return NextResponse.json({ success: false, error: "Failed to leave." }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[workstation] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
