"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
  CartesianGrid,
} from "recharts";
import {
  Search,
  HardDrive,
  Sparkles,
  FileText,
  Users,
  Crown,
  ArrowUpDown,
} from "lucide-react";

export interface AnalyticsUserRow {
  id: string;
  name: string;
  email: string;
  code: string;
  avatarUrl: string | null;
  plan: "مجاني" | "Premium" | "تجربة";
  aiTotal: number;
  aiOk: number;
  aiFail: number;
  filesCount: number;
  filesBytes: number;
  created: string;
  createdAtMs: number;
}

type SortKey = "ai" | "storage" | "files" | "newest";
type PlanFilter = "all" | "مجاني" | "Premium" | "تجربة";

const PLAN_COLORS: Record<string, string> = {
  مجاني: "#64748b",
  Premium: "#a855f7",
  تجربة: "#f59e0b",
};

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function bytesToMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function shortName(name: string): string {
  const clean = name.trim();
  if (clean.length <= 14) return clean;
  return `${clean.slice(0, 12)}…`;
}

function UserAvatar({ name, url }: { name: string; url: string | null }) {
  const [failed, setFailed] = useState(false);
  const initial = (name.trim().charAt(0) || "م").toUpperCase();

  if (url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name}
        onError={() => setFailed(true)}
        className="w-9 h-9 rounded-full object-cover border border-slate-700 shrink-0 bg-slate-800"
      />
    );
  }

  return (
    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-purple-600/40 to-blue-600/40 border border-slate-700 flex items-center justify-center text-xs font-bold text-slate-200 shrink-0">
      {initial}
    </div>
  );
}

export default function UserAnalyticsClient({ rows }: { rows: AnalyticsUserRow[] }) {
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("ai");
  const [planFilter, setPlanFilter] = useState<PlanFilter>("all");

  const stats = useMemo(() => {
    let totalAi = 0;
    let totalFiles = 0;
    let totalBytes = 0;
    let premium = 0;
    let trial = 0;
    let free = 0;
    for (const r of rows) {
      totalAi += r.aiTotal;
      totalFiles += r.filesCount;
      totalBytes += r.filesBytes;
      if (r.plan === "Premium") premium++;
      else if (r.plan === "تجربة") trial++;
      else free++;
    }
    return {
      totalUsers: rows.length,
      totalAi,
      totalFiles,
      totalBytes,
      paidOrTrial: premium + trial,
      planChart: [
        { name: "مجاني", value: free },
        { name: "Premium", value: premium },
        { name: "تجربة", value: trial },
      ].filter((p) => p.value > 0),
    };
  }, [rows]);

  const topAiChart = useMemo(() => {
    return [...rows]
      .filter((r) => r.aiTotal > 0)
      .sort((a, b) => b.aiTotal - a.aiTotal)
      .slice(0, 10)
      .map((r) => ({
        name: shortName(r.name),
        fullName: r.name,
        aiOk: r.aiOk,
        aiFail: r.aiFail,
        total: r.aiTotal,
      }));
  }, [rows]);

  const topStorageChart = useMemo(() => {
    return [...rows]
      .filter((r) => r.filesBytes > 0)
      .sort((a, b) => b.filesBytes - a.filesBytes)
      .slice(0, 10)
      .map((r) => ({
        name: shortName(r.name),
        fullName: r.name,
        mb: bytesToMb(r.filesBytes),
        files: r.filesCount,
      }));
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (planFilter !== "all" && r.plan !== planFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (sortBy === "ai") return b.aiTotal - a.aiTotal || b.filesBytes - a.filesBytes;
      if (sortBy === "storage") return b.filesBytes - a.filesBytes || b.filesCount - a.filesCount;
      if (sortBy === "files") return b.filesCount - a.filesCount || b.filesBytes - a.filesBytes;
      return b.createdAtMs - a.createdAtMs;
    });

    return list;
  }, [rows, search, sortBy, planFilter]);

  const maxBytes = useMemo(() => Math.max(1, ...rows.map((r) => r.filesBytes)), [rows]);
  const maxAi = useMemo(() => Math.max(1, ...rows.map((r) => r.aiTotal)), [rows]);

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span>إجمالي المستخدمين</span>
            <Users size={15} className="text-blue-400" />
          </div>
          <div className="text-2xl font-bold text-slate-100">{stats.totalUsers}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span>عمليات AI</span>
            <Sparkles size={15} className="text-purple-400" />
          </div>
          <div className="text-2xl font-bold text-purple-300">{stats.totalAi.toLocaleString("en-US")}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span>الملفات المرفوعة</span>
            <FileText size={15} className="text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-emerald-300">{stats.totalFiles.toLocaleString("en-US")}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span>إجمالي التخزين</span>
            <HardDrive size={15} className="text-amber-400" />
          </div>
          <div className="text-2xl font-bold text-amber-300" dir="ltr">{fmtBytes(stats.totalBytes)}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-slate-400 text-xs mb-1">
            <span>مشتركين / تجربة</span>
            <Crown size={15} className="text-pink-400" />
          </div>
          <div className="text-2xl font-bold text-pink-300">{stats.paidOrTrial}</div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Top AI BarChart */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <h3 className="text-sm font-bold text-slate-100 mb-3 flex items-center gap-2">
            <Sparkles size={15} className="text-purple-400" />
            أعلى 10 مستخدمين في استخدام AI
          </h3>
          {topAiChart.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-500">لا توجد عمليات AI مسجلة</div>
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topAiChart} margin={{ top: 5, right: 10, left: -10, bottom: 25 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="name" tick={{ fill: "#94a3b8", fontSize: 10 }} angle={-25} textAnchor="end" interval={0} />
                  <YAxis tick={{ fill: "#94a3b8", fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{ backgroundColor: "#0f172a", border: "1px solid #334155", borderRadius: 8, fontSize: 12 }}
                    labelStyle={{ color: "#e2e8f0", fontWeight: "bold" }}
                    formatter={(value: unknown, key: unknown) => [String(value), key === "aiOk" ? "ناجحة" : "فاشلة"]}
                  />
                  <Bar dataKey="aiOk" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="aiFail" stackId="a" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Top Storage BarChart */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <h3 className="text-sm font-bold text-slate-100 mb-3 flex items-center gap-2">
            <HardDrive size={15} className="text-amber-400" />
            أعلى 10 مستخدمين في التخزين (MB)
          </h3>
          {topStorageChart.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-500">لا توجد ملفات مرفوعة</div>
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topStorageChart} margin={{ top: 5, right: 10, left: -10, bottom: 25 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="name" tick={{ fill: "#94a3b8", fontSize: 10 }} angle={-25} textAnchor="end" interval={0} />
                  <YAxis tick={{ fill: "#94a3b8", fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{ backgroundColor: "#0f172a", border: "1px solid #334155", borderRadius: 8, fontSize: 12 }}
                    labelStyle={{ color: "#e2e8f0", fontWeight: "bold" }}
                    formatter={(value: unknown) => [`${String(value)} MB`, "المساحة"]}
                  />
                  <Bar dataKey="mb" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Plan Distribution PieChart */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <h3 className="text-sm font-bold text-slate-100 mb-3 flex items-center gap-2">
            <Crown size={15} className="text-pink-400" />
            توزيع الباقات
          </h3>
          {stats.planChart.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-500">لا توجد بيانات</div>
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={stats.planChart} dataKey="value" nameKey="name" outerRadius={80} innerRadius={42} paddingAngle={3} label>
                    {stats.planChart.map((entry) => (
                      <Cell key={entry.name} fill={PLAN_COLORS[entry.name] || "#64748b"} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{ backgroundColor: "#0f172a", border: "1px solid #334155", borderRadius: 8, fontSize: 12 }}
                  />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Filters & Sorting Toolbar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالاسم أو البريد أو الكود..."
            className="w-full bg-slate-950 border border-slate-700 rounded-lg pr-9 pl-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-purple-500"
          />
        </div>

        <div className="flex items-center gap-2">
          <ArrowUpDown size={14} className="text-slate-400" />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-purple-500"
          >
            <option value="ai">ترتيب: الأكثر استخداماً للـ AI</option>
            <option value="storage">ترتيب: الأكثر استهلاكاً للتخزين</option>
            <option value="files">ترتيب: الأكثر رفعاً للملفات</option>
            <option value="newest">ترتيب: الأحدث تسجيلاً</option>
          </select>
        </div>

        <select
          value={planFilter}
          onChange={(e) => setPlanFilter(e.target.value as PlanFilter)}
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-purple-500"
        >
          <option value="all">كل الباقات</option>
          <option value="Premium">Premium</option>
          <option value="تجربة">تجربة</option>
          <option value="مجاني">مجاني</option>
        </select>

        <span className="text-[11px] text-slate-400 mr-auto">
          عرض {filtered.length} من {rows.length}
        </span>
      </div>

      {/* Ranking Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-950/70 text-slate-400 text-[11px]">
                <th className="p-3 text-right w-12">#</th>
                <th className="p-3 text-right">المستخدم</th>
                <th className="p-3 text-right">الباقة</th>
                <th className="p-3 text-right">عمليات AI</th>
                <th className="p-3 text-right">الملفات / التخزين</th>
                <th className="p-3 text-right">التسجيل</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    لا توجد نتائج مطابقة.
                  </td>
                </tr>
              ) : (
                filtered.map((r, idx) => {
                  const rank = idx + 1;
                  const rankCls =
                    rank === 1
                      ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                      : rank === 2
                        ? "bg-slate-300/20 text-slate-200 border-slate-400/40"
                        : rank === 3
                          ? "bg-orange-500/20 text-orange-300 border-orange-500/40"
                          : "bg-slate-800/60 text-slate-400 border-slate-700";

                  const aiPct = Math.min(100, Math.round((r.aiTotal / maxAi) * 100));
                  const storagePct = Math.min(100, Math.round((r.filesBytes / maxBytes) * 100));

                  return (
                    <tr key={r.id} className="border-t border-slate-800/60 hover:bg-slate-800/30 transition-colors">
                      <td className="p-3">
                        <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full border text-[10px] font-bold ${rankCls}`}>
                          {rank}
                        </span>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-3 min-w-[200px]">
                          <UserAvatar name={r.name} url={r.avatarUrl} />
                          <div className="min-w-0">
                            <Link
                              href={`/admin/users/${r.id}`}
                              className="font-semibold text-slate-100 hover:text-purple-300 transition-colors block truncate"
                            >
                              {r.name}
                            </Link>
                            <div className="text-[11px] text-slate-400 truncate" dir="ltr">{r.email}</div>
                            {r.code !== "—" ? (
                              <div className="text-[10px] text-slate-500 font-mono" dir="ltr">{r.code}</div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <span
                          className={
                            "px-2 py-1 rounded-lg text-[11px] font-bold " +
                            (r.plan === "مجاني"
                              ? "bg-slate-800 text-slate-400"
                              : r.plan === "تجربة"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-purple-500/15 text-purple-300")
                          }
                        >
                          {r.plan}
                        </span>
                      </td>
                      <td className="p-3 min-w-[140px]">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-bold text-slate-100">{r.aiTotal}</span>
                          <span className="text-[10px] text-slate-400">
                            <span className="text-emerald-400">{r.aiOk}✓</span>{" "}
                            <span className="text-rose-400">{r.aiFail}✗</span>
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                          <div className="h-full bg-purple-500 rounded-full" style={{ width: `${aiPct}%` }} />
                        </div>
                      </td>
                      <td className="p-3 min-w-[150px]">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-bold text-amber-300" dir="ltr">{fmtBytes(r.filesBytes)}</span>
                          <span className="text-[10px] text-slate-400">{r.filesCount} ملف</span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                          <div className="h-full bg-amber-500 rounded-full" style={{ width: `${storagePct}%` }} />
                        </div>
                      </td>
                      <td className="p-3 text-slate-400 text-[11px] whitespace-nowrap">{r.created}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
