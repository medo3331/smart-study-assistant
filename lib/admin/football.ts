import { pgQuery } from "./pg";

/**
 * ⚽ لوحة كرة القدم — قراءة فقط (READ-ONLY).
 *
 * كل الاستعلامات SELECT عبر pgQuery (بتتجاوز RLS — محتاجة DATABASE_URL).
 * ممنوع أي كتابة هنا — قراءة فقط (read-only).
 * دي لوحة رؤية للمالك عن بيانات اللعبة: مين بيلعب، مين مسجّل نادي، لاعبين مين.
 * مين بيلعب، مين مسجّل نادي، لاعبين مين.
 *
 * الصلاحية: users.read — نفس مفتاح صفحات التحليلات القرائية
 * (/admin/analytics، /admin/users/analytics). مفيش أي mutation ولا audit-log
 * كتابة لأن مفيش إجراء.
 *
 * الجداول (db/137, 140, 146, 146b, 147, 148, 151):
 *   football_clubs / football_players / football_matches
 *   football_cash_ledger (الجنيه — موجب كسب / سالب صرف)
 *   football_seasons / football_season_clubs (is_user = مدير حقيقي)
 */

export interface FootballCashMovement {
  id: string;
  source: string;
  /** موجب = كسب / سالب = صرف (bigint من الداتابيز — بنحوّله number للعرض) */
  amount: number;
  createdAt: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
}

export interface FootballRarityCount {
  rarity: string;
  count: number;
}

export interface FootballOverview {
  totalClubs: number;
  totalPlayers: number;
  avgStrength: number;
  activeManagers24h: number;
  rarityDistribution: FootballRarityCount[];
  recentCash: FootballCashMovement[];
}

export interface FootballClubRow {
  id: string;
  name: string;
  shortName: string;
  formation: string;
  managerXp: number;
  createdAt: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  playerCount: number;
  avgOverall: number;
  /** مجموع football_cash_ledger للمالك (خزينة الجنيه) */
  cashBalance: number;
  lastMatchAt: string | null;
}

export interface FootballPlayerDetail {
  id: string;
  name: string;
  position: string;
  age: number;
  foot: string;
  rarity: string;
  overall: number;
  potential: number;
  /** value_egp (db/151) مع fallback على value الكوينز القديم */
  valueEgp: number;
  salary: number;
  squadSlot: string | null;
  fatigue: number;
  morale: number;
  form: number;
  attrs: Record<string, number>;
  createdAt: string | null;
}

export interface FootballClubDetail {
  id: string;
  name: string;
  shortName: string;
  formation: string;
  stadiumName: string;
  motto: string;
  managerXp: number;
  createdAt: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  cashBalance: number;
  players: FootballPlayerDetail[];
}

export interface FootballSeasonManagerRow {
  seasonId: string;
  seasonNumber: number;
  tier: number;
  status: string;
  matchday: number;
  userRank: number | null;
  champion: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  clubName: string;
  baseRating: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
  userClubId: string | null;
}

function toInt(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function errMsg(e: unknown, fallback: string): string {
  return (e as { message?: string }).message || fallback;
}

/**
 * نظرة عامة: عدد النوادي، اللاعبين، متوسط قوة الفرق (متوسط الـ overall لكل نادي
 * ثم متوسطه على النوادي)، اللي لعبوا ماتش آخر ٢٤ ساعة، توزيع الندرة، آخر ٢٠
 * حركة جنيه.
 */
export async function getFootballOverview(): Promise<{ data: FootballOverview | null; error: string | null }> {
  try {
    const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

    const [countsRes, rarityRes, cashRes] = await Promise.all([
      pgQuery<{
        clubs: string;
        players: string;
        avg_strength: string;
        active_24h: string;
      }>(
        `select
           (select count(*) from public.football_clubs) as clubs,
           (select count(*) from public.football_players) as players,
           (select coalesce(round(avg(club_avg)::numeric, 1), 0)
              from (select avg(overall) as club_avg
                      from public.football_players
                     group by club_id) t) as avg_strength,
           (select count(distinct user_id)
              from public.football_matches
             where created_at >= $1) as active_24h`,
        [since24h]
      ),
      pgQuery<{ rarity: string; count: string }>(
        `select rarity, count(*)::text as count
           from public.football_players
          group by rarity
          order by count(*) desc`
      ),
      pgQuery<{
        id: string;
        source: string;
        amount: string;
        created_at: string | null;
        owner_name: string | null;
        owner_email: string | null;
      }>(
        `select l.id::text as id,
                l.source,
                l.amount::text as amount,
                l.created_at::text as created_at,
                pr.display_name as owner_name,
                coalesce(nullif(pr.email, ''), au.email) as owner_email
           from public.football_cash_ledger l
           left join public.profiles pr on pr.id = l.user_id
           left join auth.users au on au.id = l.user_id
          order by l.created_at desc
          limit 20`
      ),
    ]);

    const counts = countsRes[0];
    return {
      data: {
        totalClubs: toInt(counts?.clubs),
        totalPlayers: toInt(counts?.players),
        avgStrength: toInt(counts?.avg_strength),
        activeManagers24h: toInt(counts?.active_24h),
        rarityDistribution: rarityRes.map((r) => ({ rarity: r.rarity, count: toInt(r.count) })),
        recentCash: cashRes.map((r) => ({
          id: r.id,
          source: r.source,
          amount: toInt(r.amount),
          createdAt: r.created_at,
          ownerName: r.owner_name,
          ownerEmail: r.owner_email,
        })),
      },
      error: null,
    };
  } catch (e) {
    return { data: null, error: errMsg(e, "تعذر جلب نظرة عامة على كرة القدم") };
  }
}

/**
 * قايمة النوادي (آخر ١٠٠) — اسم، مالك (email/display_name من profiles مع
 * fallback على auth.users)، قوة الفريق (متوسط overall)، عدد اللاعبين، خزينة
 * الجنيه (مجموع ledger)، آخر ماتش، تاريخ الإنشاء — مع بحث بالاسم/الإيميل.
 */
export async function getFootballClubs(
  search: string
): Promise<{ data: FootballClubRow[]; error: string | null }> {
  try {
    const q = search.trim();
    const filter = q ? `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%` : null;

    const rows = await pgQuery<{
      id: string;
      name: string;
      short_name: string;
      formation: string;
      manager_xp: number;
      created_at: string | null;
      owner_name: string | null;
      owner_email: string | null;
      player_count: string;
      avg_overall: string;
      cash_balance: string;
      last_match_at: string | null;
    }>(
      `select c.id::text as id,
              c.name,
              c.short_name,
              c.formation,
              c.manager_xp,
              c.created_at::text as created_at,
              coalesce(nullif(pr.display_name, ''), au.email) as owner_name,
              coalesce(nullif(pr.email, ''), au.email) as owner_email,
              (select count(*) from public.football_players pl
                where pl.club_id = c.id)::text as player_count,
              coalesce((select round(avg(overall)::numeric, 1)
                          from public.football_players pl
                         where pl.club_id = c.id), 0)::text as avg_overall,
              coalesce((select sum(l.amount)
                          from public.football_cash_ledger l
                         where l.user_id = c.user_id), 0)::text as cash_balance,
              (select max(m.created_at)::text
                 from public.football_matches m
                where m.user_id = c.user_id) as last_match_at
         from public.football_clubs c
         left join public.profiles pr on pr.id = c.user_id
         left join auth.users au on au.id = c.user_id
        ${filter ? "where c.name ilike $1 or coalesce(pr.email, '') ilike $1 or coalesce(au.email, '') ilike $1 or coalesce(pr.display_name, '') ilike $1" : ""}
        order by c.created_at desc
        limit 100`,
      filter ? [filter] : []
    );

    return {
      data: rows.map((r) => ({
        id: r.id,
        name: r.name,
        shortName: r.short_name,
        formation: r.formation,
        managerXp: toInt(r.manager_xp),
        createdAt: r.created_at,
        ownerName: r.owner_name,
        ownerEmail: r.owner_email,
        playerCount: toInt(r.player_count),
        avgOverall: toInt(r.avg_overall),
        cashBalance: toInt(r.cash_balance),
        lastMatchAt: r.last_match_at,
      })),
      error: null,
    };
  } catch (e) {
    return { data: [], error: errMsg(e, "تعذر جلب قائمة النوادي") };
  }
}

/** نادي محدد بالـ id + بطاقات لاعبيه كاملة (SELECT فقط). */
export async function getFootballClubDetail(
  clubId: string
): Promise<{ data: FootballClubDetail | null; error: string | null }> {
  try {
    if (!/^[0-9a-fA-F-]{36}$/.test(clubId)) {
      return { data: null, error: "معرّف النادي غير صالح" };
    }

    const clubRes = await pgQuery<{
      id: string;
      name: string;
      short_name: string;
      formation: string;
      stadium_name: string;
      motto: string;
      manager_xp: number;
      created_at: string | null;
      owner_name: string | null;
      owner_email: string | null;
      cash_balance: string;
    }>(
      `select c.id::text as id,
              c.name,
              c.short_name,
              c.formation,
              c.stadium_name,
              c.motto,
              c.manager_xp,
              c.created_at::text as created_at,
              coalesce(nullif(pr.display_name, ''), au.email) as owner_name,
              coalesce(nullif(pr.email, ''), au.email) as owner_email,
              coalesce((select sum(l.amount)
                          from public.football_cash_ledger l
                         where l.user_id = c.user_id), 0)::text as cash_balance
         from public.football_clubs c
         left join public.profiles pr on pr.id = c.user_id
         left join auth.users au on au.id = c.user_id
        where c.id = $1`,
      [clubId]
    );
    const club = clubRes[0];
    if (!club) return { data: null, error: "النادي غير موجود" };

    const playersRes = await pgQuery<{
      id: string;
      name: string;
      position: string;
      age: number;
      foot: string;
      rarity: string;
      overall: number;
      potential: number;
      value_egp: string | null;
      value: number;
      salary: number;
      squad_slot: string | null;
      fatigue: number;
      morale: number;
      form: number;
      attrs: Record<string, number> | null;
      created_at: string | null;
    }>(
      `select id::text as id,
              name,
              position,
              age,
              foot,
              rarity,
              overall,
              potential,
              value_egp::text as value_egp,
              value,
              salary,
              squad_slot,
              fatigue,
              morale,
              form,
              attrs,
              created_at::text as created_at
         from public.football_players
        where club_id = $1
        order by coalesce(squad_slot, 'zzz'), overall desc, name`,
      [clubId]
    );

    return {
      data: {
        id: club.id,
        name: club.name,
        shortName: club.short_name,
        formation: club.formation,
        stadiumName: club.stadium_name,
        motto: club.motto,
        managerXp: toInt(club.manager_xp),
        createdAt: club.created_at,
        ownerName: club.owner_name,
        ownerEmail: club.owner_email,
        cashBalance: toInt(club.cash_balance),
        players: playersRes.map((p) => ({
          id: p.id,
          name: p.name,
          position: p.position,
          age: toInt(p.age),
          foot: p.foot,
          rarity: p.rarity,
          overall: toInt(p.overall),
          potential: toInt(p.potential),
          valueEgp: p.value_egp !== null ? toInt(p.value_egp) : toInt(p.value),
          salary: toInt(p.salary),
          squadSlot: p.squad_slot,
          fatigue: toInt(p.fatigue),
          morale: toInt(p.morale),
          form: toInt(p.form),
          attrs: p.attrs ?? {},
          createdAt: p.created_at,
        })),
      },
      error: null,
    };
  } catch (e) {
    return { data: null, error: errMsg(e, "تعذر جلب بيانات النادي") };
  }
}

/**
 * مين مسجّل في مواسم/دوريات نشطة — صف المدير الحقيقي (is_user) من
 * football_season_clubs على المواسم النشطة.
 */
export async function getActiveSeasonManagers(
  limit = 100
): Promise<{ data: FootballSeasonManagerRow[]; error: string | null }> {
  try {
    const rows = await pgQuery<{
      season_id: string;
      season_number: number;
      tier: number;
      status: string;
      matchday: number;
      user_rank: number | null;
      champion: string | null;
      owner_name: string | null;
      owner_email: string | null;
      club_name: string;
      base_rating: number;
      played: number;
      won: number;
      drawn: number;
      lost: number;
      goals_for: number;
      goals_against: number;
      points: number;
      user_club_id: string | null;
    }>(
      `select s.id::text as season_id,
              s.number as season_number,
              s.tier,
              s.status,
              s.matchday,
              s.user_rank,
              s.champion,
              coalesce(nullif(pr.display_name, ''), au.email) as owner_name,
              coalesce(nullif(pr.email, ''), au.email) as owner_email,
              sc.club_name,
              sc.base_rating,
              sc.played,
              sc.won,
              sc.drawn,
              sc.lost,
              sc.goals_for,
              sc.goals_against,
              sc.points,
              sc.user_club_id::text as user_club_id
         from public.football_seasons s
         join public.football_season_clubs sc
           on sc.season_id = s.id and sc.is_user
         left join public.profiles pr on pr.id = s.user_id
         left join auth.users au on au.id = s.user_id
        where s.status = 'active'
        order by s.created_at desc
        limit $1`,
      [limit]
    );

    return {
      data: rows.map((r) => ({
        seasonId: r.season_id,
        seasonNumber: toInt(r.season_number),
        tier: toInt(r.tier),
        status: r.status,
        matchday: toInt(r.matchday),
        userRank: r.user_rank === null ? null : toInt(r.user_rank),
        champion: r.champion,
        ownerName: r.owner_name,
        ownerEmail: r.owner_email,
        clubName: r.club_name,
        baseRating: toInt(r.base_rating),
        played: toInt(r.played),
        won: toInt(r.won),
        drawn: toInt(r.drawn),
        lost: toInt(r.lost),
        goalsFor: toInt(r.goals_for),
        goalsAgainst: toInt(r.goals_against),
        points: toInt(r.points),
        userClubId: r.user_club_id,
      })),
      error: null,
    };
  } catch (e) {
    return { data: [], error: errMsg(e, "تعذر جلب المواسم النشطة") };
  }
}
