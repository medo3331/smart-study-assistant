"use client";

import { useEffect, useState } from "react";
import { Radio } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

interface PresenceUser {
  key: string;
  name?: string;
  page?: string;
  onlineAt?: string;
}

/**
 * Live online-users indicator powered by Supabase Realtime Presence.
 * Zero database writes — tracks users currently connected to the
 * `magicly:online` presence channel.
 */
export function OnlineUsersCard() {
  const [users, setUsers] = useState<PresenceUser[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel("magicly:online", {
      config: { presence: { key: "admin-viewer" } },
    });

    const sync = () => {
      const state = channel.presenceState<Record<string, unknown>>();
      const list: PresenceUser[] = [];
      for (const [key, metas] of Object.entries(state)) {
        if (key === "admin-viewer") continue;
        const first = Array.isArray(metas) ? metas[0] : undefined;
        list.push({
          key,
          name: typeof first?.name === "string" ? first.name : undefined,
          page: typeof first?.page === "string" ? first.page : undefined,
          onlineAt: typeof first?.online_at === "string" ? first.online_at : undefined,
        });
      }
      setUsers(list);
    };

    channel
      .on("presence", { event: "sync" }, sync)
      .subscribe((status) => {
        setConnected(status === "SUBSCRIBED");
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  return (
    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            {connected ? (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            ) : null}
            <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${connected ? "bg-emerald-500" : "bg-slate-500"}`} />
          </span>
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
            <Radio size={14} className="text-emerald-400" />
            المستخدمون الأونلاين الآن
          </h3>
        </div>
        <span className="text-lg font-extrabold text-emerald-300">{users.length}</span>
      </div>

      {users.length === 0 ? (
        <p className="text-[11px] text-slate-400">
          {connected
            ? "لا يوجد مستخدمون متصلون حالياً بقناة الحضور المباشر (magicly:online)."
            : "جاري الاتصال بقناة الحضور المباشر..."}
        </p>
      ) : (
        <div className="flex flex-wrap gap-2 mt-2">
          {users.slice(0, 20).map((u) => (
            <span
              key={u.key}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-slate-900/70 px-2.5 py-1 text-[11px] text-slate-200"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {u.name || `مستخدم #${u.key.slice(0, 6)}`}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
