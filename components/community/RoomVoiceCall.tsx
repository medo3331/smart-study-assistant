"use client";

// ===========================================================================
// MAGICLY — Community C35: مكالمة صوتية جماعية داخل غرفة المذاكرة
// WebRTC mesh (صوت فقط — حتى 8) + سينالينج عبر Supabase Realtime broadcast.
// الدور محسوم: اللي الـID بتاعه أكبر هو اللي يبعت الـoffer — من غير glare.
// ===========================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, PhoneOff, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

const MAX_CALLERS = 8;
const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

type PresenceMeta = { user_id: string };

export default function RoomVoiceCall({ roomId, myId }: { roomId: string; myId: string }) {
  const [inCall, setInCall] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [peers, setPeers] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>["channel"]> | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  const sendSignal = useCallback(
    (to: string, kind: "offer" | "answer" | "ice", data: unknown) => {
      channelRef.current?.send({
        type: "broadcast",
        event: "signal",
        payload: { from: myId, to, kind, data },
      });
    },
    [myId],
  );

  const ensurePc = useCallback(
    (peer: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(peer);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

      // صوتي لكل النظراء
      for (const track of localStreamRef.current?.getAudioTracks() ?? []) {
        pc.addTrack(track, localStreamRef.current!);
      }

      // صوت النظير — عنصر صوت مخفي لكل واحد
      pc.ontrack = (e) => {
        let el = audioElsRef.current.get(peer);
        if (!el) {
          el = document.createElement("audio");
          el.autoplay = true;
          audioElsRef.current.set(peer, el);
          document.body.appendChild(el);
        }
        el.srcObject = e.streams[0];
        void el.play().catch(() => {
          // لو المتصفح منع التشغيل التلقائي — شغّل بعد أول تفاعل
          const resume = () => {
            void el!.play().catch(() => undefined);
            document.removeEventListener("click", resume);
          };
          document.addEventListener("click", resume);
        });
      };

      pc.onicecandidate = (e) => {
        if (e.candidate) sendSignal(peer, "ice", e.candidate.toJSON());
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") {
          // محاولة إعادة اتصال بسيطة
          try {
            void pc.restartIce();
          } catch {
            // تجاهل
          }
        }
      };

      pcsRef.current.set(peer, pc);
      return pc;
    },
    [sendSignal],
  );

  const makeOffer = useCallback(
    async (peer: string) => {
      const pc = ensurePc(peer);
      try {
        await pc.setLocalDescription();
        sendSignal(peer, "offer", pc.localDescription?.toJSON());
      } catch (e) {
        console.error("[room-call] offer failed:", e);
      }
    },
    [ensurePc, sendSignal],
  );

  const flushPendingIce = useCallback(async (peer: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(peer);
    if (!queued) return;
    for (const c of queued) {
      try {
        await pc.addIceCandidate(c);
      } catch {
        // تجاهل
      }
    }
    pendingIceRef.current.delete(peer);
  }, []);

  const handleSignal = useCallback(
    async (payload: { from: string; to: string; kind: string; data: unknown }) => {
      if (payload.to !== myId || payload.from === myId) return;
      const peer = payload.from;

      if (payload.kind === "offer") {
        const pc = ensurePc(peer);
        try {
          await pc.setRemoteDescription(payload.data as RTCSessionDescriptionInit);
          await flushPendingIce(peer, pc);
          await pc.setLocalDescription();
          sendSignal(peer, "answer", pc.localDescription?.toJSON());
        } catch (e) {
          console.error("[room-call] answer failed:", e);
        }
        return;
      }

      if (payload.kind === "answer") {
        const pc = pcsRef.current.get(peer);
        if (pc && pc.signalingState === "have-local-offer") {
          try {
            await pc.setRemoteDescription(payload.data as RTCSessionDescriptionInit);
            await flushPendingIce(peer, pc);
          } catch (e) {
            console.error("[room-call] remote desc failed:", e);
          }
        }
        return;
      }

      if (payload.kind === "ice") {
        const pc = pcsRef.current.get(peer);
        const candidate = payload.data as RTCIceCandidateInit;
        if (pc && pc.remoteDescription) {
          try {
            await pc.addIceCandidate(candidate);
          } catch {
            // تجاهل
          }
        } else {
          // وصل قبل الـoffer — نأجّله
          const queued = pendingIceRef.current.get(peer) ?? [];
          queued.push(candidate);
          pendingIceRef.current.set(peer, queued);
        }
      }
    },
    [myId, ensurePc, sendSignal, flushPendingIce],
  );

  const onPresenceSync = useCallback(() => {
    const channel = channelRef.current;
    if (!channel) return;
    const state = channel.presenceState<PresenceMeta>();
    const userIds = [...new Set(Object.values(state).flatMap((arr) => arr.map((m) => m.user_id)))];
    setPeers(userIds.filter((u) => u !== myId));

    // مين يبعت offer؟ اللي الـID بتاعه أكبر — دور محسوم
    for (const peer of userIds) {
      if (peer === myId) continue;
      if (myId > peer && !pcsRef.current.has(peer)) {
        void makeOffer(peer);
      }
    }
    // نضيف الـpcs بتاعة اللي خرجوا
    for (const peer of [...pcsRef.current.keys()]) {
      if (!userIds.includes(peer)) {
        pcsRef.current.get(peer)?.close();
        pcsRef.current.delete(peer);
        const el = audioElsRef.current.get(peer);
        if (el) {
          el.remove();
          audioElsRef.current.delete(peer);
        }
        pendingIceRef.current.delete(peer);
      }
    }
  }, [myId, makeOffer]);

  const joinCall = useCallback(async () => {
    if (connecting || inCall) return;
    setConnecting(true);
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      localStreamRef.current = stream;

      const supabase = createClient();
      const channel = supabase.channel(`study-call:${roomId}`, {
        config: { broadcast: { self: false }, presence: { key: myId } },
      });
      channelRef.current = channel;

      channel.on("presence", { event: "sync" }, onPresenceSync);
      channel.on("broadcast", { event: "signal" }, ({ payload }) => {
        void handleSignal(payload as { from: string; to: string; kind: string; data: unknown });
      });

      await new Promise<void>((resolve, reject) => {
        channel.subscribe((status) => {
          if (status === "SUBSCRIBED") resolve();
          else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(new Error("channel"));
        });
      });
      await channel.track({ user_id: myId, joined_at: Date.now() });
      setInCall(true);
    } catch (e) {
      const msg = e instanceof Error && e.message === "channel" ? "تعذر الاتصال بخدمة الصوت." : "مسموحناش ناخد المايك — اسمح بالميكروفون من المتصفح.";
      setError(msg);
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      channelRef.current?.unsubscribe();
      channelRef.current = null;
    } finally {
      setConnecting(false);
    }
  }, [connecting, inCall, roomId, myId, onPresenceSync, handleSignal]);

  const leaveCall = useCallback(() => {
    pcsRef.current.forEach((pc) => pc.close());
    pcsRef.current.clear();
    audioElsRef.current.forEach((el) => el.remove());
    audioElsRef.current.clear();
    pendingIceRef.current.clear();
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    channelRef.current?.unsubscribe();
    channelRef.current = null;
    setPeers([]);
    setInCall(false);
    setMuted(false);
  }, []);

  // تنظيف عند الخروج من الصفحة
  useEffect(() => {
    return () => {
      leaveCall();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cleanup once
  }, []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
  };

  const callFull = !inCall && peers.length >= MAX_CALLERS;

  return (
    <div className="rounded-2xl border border-rule bg-paper-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-ink">🔊 مكالمة الغرفة الصوتية</p>
          <p className="mt-0.5 text-[11px] text-ink-soft">
            {inCall
              ? `أنت في المكالمة — ${peers.length + 1} متصل${muted ? " (المايك مقفول)" : ""}`
              : callFull
                ? "المكالمة كملت (8 كحد أقصى)"
                : "اتكلموا بصوتكم جوه الغرفة زي ديسكورد"}
          </p>
        </div>
        {inCall ? (
          <div className="flex items-center gap-2">
            <button
              onClick={toggleMute}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition ${
                muted ? "bg-red-100 text-red-600" : "bg-emerald-100 text-emerald-700"
              }`}
              aria-pressed={muted}
              aria-label={muted ? "فتح المايك" : "كتم المايك"}
            >
              {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {muted ? "مكتوم" : "المايك شغال"}
            </button>
            <button
              onClick={leaveCall}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-500 px-3 py-2 text-xs font-bold text-white transition hover:bg-red-600"
              aria-label="خروج من المكالمة"
            >
              <PhoneOff className="h-3.5 w-3.5" /> خروج
            </button>
          </div>
        ) : (
          <button
            onClick={() => void joinCall()}
            disabled={connecting || callFull}
            className="inline-flex items-center gap-1.5 rounded-lg bg-marker px-4 py-2 text-xs font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
          >
            {connecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mic className="h-3.5 w-3.5" />}
            انضم للمكالمة
          </button>
        )}
      </div>

      {inCall && peers.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-rule pt-3">
          {peers.map((p) => (
            <span key={p} className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
              متصل بالصوت
            </span>
          ))}
        </div>
      )}

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}
