"use client";

// ===========================================================================
// MAGICLY — Community C41: نظام الميتينج جوه غرف المذاكرة (زي ديسكورد)
// - صوت + كاميرا + مشاركة شاشة (WebRTC mesh حتى 8)
// - سينالينج Supabase Realtime + perfect negotiation
// - واجهة: Stage كبير للشاشة المتشاركة + tiles للمتصلين بكاميرا/أفاتار
// - مؤشر الكلام: AnalyserNode + حلقة خضرا متحركة
// ===========================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Mic, MicOff, MonitorUp, PhoneOff, Loader2, MonitorX } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { StudyRoomMemberRow } from "@/lib/community/types";

const MAX_CALLERS = 8;
const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];
const SPEAK_THRESHOLD = 0.025;

type PeerCtx = { pc: RTCPeerConnection; polite: boolean; makingOffer: boolean; ignoreOffer: boolean };
type MediaType = "camera" | "screen";
type SignalPayload = { from: string; to: string; kind: "offer" | "answer" | "ice" | "media"; data: unknown };
export type SpeakerMap = Record<string, boolean>;

export default function RoomVoiceCall({
  roomId,
  myId,
  members,
  onSpeakingChange,
}: {
  roomId: string;
  myId: string;
  members: StudyRoomMemberRow[];
  onSpeakingChange?: (speakers: SpeakerMap) => void;
}) {
  const [inCall, setInCall] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [callers, setCallers] = useState<string[]>([]);
  const [screenFrom, setScreenFrom] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speakers, setSpeakersState] = useState<SpeakerMap>({});
  // وسائط الفيديو: نوع الميديا لكل نظير + الـstreams بتوعهم
  const [mediaType, setMediaType] = useState<Record<string, MediaType>>({});
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [localShareStream, setLocalShareStream] = useState<MediaStream | null>(null);

  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>["channel"]> | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraTrackRef = useRef<MediaStreamTrack | null>(null);
  const shareTrackRef = useRef<MediaStreamTrack | null>(null);
  const peersRef = useRef<Map<string, PeerCtx>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const analysersRef = useRef<Map<string, { ctx: AudioContext; raf: number }>>(new Map());
  const speakersRef = useRef<SpeakerMap>({});
  const remoteShareFromRef = useRef<string | null>(null);
  const membersRef = useRef(members);

  useEffect(() => {
    membersRef.current = members;
  }, [members]);

  const canShareScreen =
    typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia);
  const canCamera = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);

  // ── مؤشر الكلام ─────────────────────────────────────────────────────
  const setSpeaking = useCallback(
    (userId: string, speaking: boolean) => {
      const prev = speakersRef.current[userId] ?? false;
      if (prev === speaking) return;
      const next = { ...speakersRef.current, [userId]: speaking };
      speakersRef.current = next;
      setSpeakersState(next);
      onSpeakingChange?.(next);
    },
    [onSpeakingChange],
  );

  const attachAnalyser = useCallback(
    (userId: string, stream: MediaStream) => {
      if (analysersRef.current.has(userId)) return;
      try {
        const ctx = new AudioContext();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) {
            const v = (buf[i] - 128) / 128;
            sum += v * v;
          }
          setSpeaking(userId, Math.sqrt(sum / buf.length) > SPEAK_THRESHOLD);
          const entry = analysersRef.current.get(userId);
          if (entry) entry.raf = requestAnimationFrame(tick);
        };
        analysersRef.current.set(userId, { ctx, raf: requestAnimationFrame(tick) });
      } catch {
        // تجاهل
      }
    },
    [setSpeaking],
  );

  const detachAnalyser = useCallback(
    (userId: string) => {
      const entry = analysersRef.current.get(userId);
      if (!entry) return;
      cancelAnimationFrame(entry.raf);
      void entry.ctx.close().catch(() => undefined);
      analysersRef.current.delete(userId);
      setSpeaking(userId, false);
    },
    [setSpeaking],
  );

  // ── السينالينج ──────────────────────────────────────────────────────
  const sendSignal = useCallback(
    (to: string, kind: SignalPayload["kind"], data: unknown) => {
      channelRef.current?.send({ type: "broadcast", event: "signal", payload: { from: myId, to, kind, data } });
    },
    [myId],
  );

  const broadcastMediaType = useCallback(
    (type: MediaType | null) => {
      for (const peer of peersRef.current.keys()) sendSignal(peer, "media", { mediaType: type });
    },
    [sendSignal],
  );

  const ensurePc = useCallback(
    (peer: string): PeerCtx => {
      const existing = peersRef.current.get(peer);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const ctx: PeerCtx = { pc, polite: myId < peer, makingOffer: false, ignoreOffer: false };

      for (const track of localStreamRef.current?.getAudioTracks() ?? []) {
        pc.addTrack(track, localStreamRef.current!);
      }
      // كاميرا/شير شغالين قبل انضمام النظير
      if (cameraTrackRef.current && cameraStreamRef.current) {
        pc.addTrack(cameraTrackRef.current, cameraStreamRef.current);
      }
      if (shareTrackRef.current) {
        pc.addTrack(shareTrackRef.current, new MediaStream([shareTrackRef.current]));
      }

      pc.ontrack = (e) => {
        if (e.track.kind === "video") {
          setRemoteStreams((prev) => ({ ...prev, [peer]: e.streams[0] }));
          e.track.onended = () => {
            setRemoteStreams((prev) => {
              if (prev[peer] !== e.streams[0]) return prev;
              const next = { ...prev };
              delete next[peer];
              return next;
            });
          };
          return;
        }
        let el = audioElsRef.current.get(peer);
        if (!el) {
          el = document.createElement("audio");
          el.autoplay = true;
          audioElsRef.current.set(peer, el);
          document.body.appendChild(el);
        }
        el.srcObject = e.streams[0];
        attachAnalyser(peer, e.streams[0]);
        void el.play().catch(() => {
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

      pc.onnegotiationneeded = async () => {
        try {
          ctx.makingOffer = true;
          await pc.setLocalDescription();
          sendSignal(peer, "offer", pc.localDescription?.toJSON());
        } catch (e) {
          console.error("[meeting] negotiation failed:", e);
        } finally {
          ctx.makingOffer = false;
        }
      };

      peersRef.current.set(peer, ctx);
      return ctx;
    },
    [myId, sendSignal, attachAnalyser],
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
    async (payload: SignalPayload) => {
      if (payload.to !== myId || payload.from === myId) return;
      const peer = payload.from;

      if (payload.kind === "media") {
        const mt = (payload.data as { mediaType?: MediaType | null })?.mediaType ?? null;
        setMediaType((prev) => {
          const next = { ...prev };
          if (mt) next[peer] = mt;
          else delete next[peer];
          return next;
        });
        if (mt === "screen") {
          remoteShareFromRef.current = peer;
          setScreenFrom(peer);
        } else if (!mt && remoteShareFromRef.current === peer) {
          remoteShareFromRef.current = null;
          setScreenFrom(null);
        }
        return;
      }

      if (payload.kind === "offer") {
        const ctx = ensurePc(peer);
        const pc = ctx.pc;
        const offerCollision = ctx.makingOffer || pc.signalingState !== "stable";
        if (!ctx.polite && offerCollision) {
          ctx.ignoreOffer = true;
          return;
        }
        try {
          await pc.setRemoteDescription(payload.data as RTCSessionDescriptionInit);
          ctx.ignoreOffer = false;
          await flushPendingIce(peer, pc);
          if (pc.signalingState === "have-remote-offer") {
            await pc.setLocalDescription();
            sendSignal(peer, "answer", pc.localDescription?.toJSON());
          }
        } catch (e) {
          console.error("[meeting] offer handling failed:", e);
        }
        return;
      }

      if (payload.kind === "answer") {
        const ctx = peersRef.current.get(peer);
        if (!ctx) return;
        const offerCollision = ctx.makingOffer || ctx.pc.signalingState !== "stable";
        if (offerCollision && !ctx.ignoreOffer) return;
        try {
          await ctx.pc.setRemoteDescription(payload.data as RTCSessionDescriptionInit);
          await flushPendingIce(peer, ctx.pc);
        } catch (e) {
          console.error("[meeting] answer handling failed:", e);
        }
        return;
      }

      if (payload.kind === "ice") {
        const ctx = peersRef.current.get(peer);
        const candidate = payload.data as RTCIceCandidateInit;
        if (!ctx || ctx.ignoreOffer) return;
        if (ctx.pc.remoteDescription) {
          try {
            await ctx.pc.addIceCandidate(candidate);
          } catch {
            // تجاهل
          }
        } else {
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
    const state = channel.presenceState<{ user_id: string }>();
    const userIds = [...new Set(Object.values(state).flatMap((arr) => arr.map((m) => m.user_id)))];
    setCallers(userIds.filter((u) => u !== myId));

    for (const peer of userIds) {
      if (peer === myId) continue;
      const isNew = !peersRef.current.has(peer);
      ensurePc(peer);
      if (isNew) {
        // خبر النظير الجديد إن الكاميرا/الشير شغالين عندّي
        if (cameraTrackRef.current) sendSignal(peer, "media", { mediaType: "camera" });
        if (shareTrackRef.current) sendSignal(peer, "media", { mediaType: "screen" });
      }
    }
    for (const peer of [...peersRef.current.keys()]) {
      if (!userIds.includes(peer)) {
        peersRef.current.get(peer)!.pc.close();
        peersRef.current.delete(peer);
        const el = audioElsRef.current.get(peer);
        if (el) {
          el.remove();
          audioElsRef.current.delete(peer);
        }
        detachAnalyser(peer);
        pendingIceRef.current.delete(peer);
        setRemoteStreams((prev) => {
          const next = { ...prev };
          delete next[peer];
          return next;
        });
        setMediaType((prev) => {
          const next = { ...prev };
          delete next[peer];
          return next;
        });
        if (remoteShareFromRef.current === peer) {
          remoteShareFromRef.current = null;
          setScreenFrom(null);
        }
      }
    }
  }, [myId, ensurePc, detachAnalyser, sendSignal]);

  // ── الكاميرا ────────────────────────────────────────────────────────
  const stopCamera = useCallback(() => {
    const track = cameraTrackRef.current;
    if (track) {
      for (const { pc } of peersRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track === track);
        if (sender) {
          try {
            pc.removeTrack(sender);
          } catch {
            // تجاهل
          }
        }
      }
      track.stop();
      cameraTrackRef.current = null;
      cameraStreamRef.current = null;
      broadcastMediaType(null);
    }
    setLocalCameraStream(null);
    setCameraOn(false);
  }, [broadcastMediaType]);

  const startCamera = useCallback(async () => {
    if (cameraOn || !canCamera) return;
    if (sharing) stopShare();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640 }, audio: false });
      const track = stream.getVideoTracks()[0];
      if (!track) return;
      cameraStreamRef.current = stream;
      cameraTrackRef.current = track;
      for (const peer of peersRef.current.keys()) {
        peersRef.current.get(peer)!.pc.addTrack(track, stream);
        sendSignal(peer, "media", { mediaType: "camera" });
      }
      setLocalCameraStream(stream);
      setCameraOn(true);
    } catch {
      setError("مسموحناش ناخد الكام — اسمح بالكاميرا من المتصفح.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stopShare defined below via ref pattern
  }, [cameraOn, canCamera, sharing, sendSignal]);

  // ── مشاركة الشاشة ───────────────────────────────────────────────────
  const stopShare = useCallback(() => {
    const track = shareTrackRef.current;
    if (track) {
      for (const { pc } of peersRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track === track);
        if (sender) {
          try {
            pc.removeTrack(sender);
          } catch {
            // تجاهل
          }
        }
      }
      track.stop();
      shareTrackRef.current = null;
      broadcastMediaType(null);
    }
    setLocalShareStream(null);
    setSharing(false);
    if (remoteShareFromRef.current === myId) {
      remoteShareFromRef.current = null;
      setScreenFrom(null);
    }
  }, [broadcastMediaType, myId]);

  const startShare = useCallback(async () => {
    if (sharing || !canShareScreen) return;
    if (cameraOn) stopCamera();
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = display.getVideoTracks()[0];
      if (!track) return;
      shareTrackRef.current = track;
      track.onended = () => stopShare();
      for (const peer of peersRef.current.keys()) {
        peersRef.current.get(peer)!.pc.addTrack(track, display);
        sendSignal(peer, "media", { mediaType: "screen" });
      }
      setLocalShareStream(display);
      setSharing(true);
      remoteShareFromRef.current = myId;
      setScreenFrom(myId);
    } catch {
      setError("مشاركة الشاشة اتلغت أو المتصفح مسموحهاش.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stopCamera defined above
  }, [sharing, canShareScreen, cameraOn, stopCamera, sendSignal, myId]);

  // ── دخول/خروج ───────────────────────────────────────────────────────
  const joinCall = useCallback(async () => {
    if (connecting || inCall) return;
    setConnecting(true);
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      localStreamRef.current = stream;
      attachAnalyser(myId, stream);

      const supabase = createClient();
      const channel = supabase.channel(`study-call:${roomId}`, {
        config: { broadcast: { self: false }, presence: { key: myId } },
      });
      channelRef.current = channel;

      channel.on("presence", { event: "sync" }, onPresenceSync);
      channel.on("broadcast", { event: "signal" }, ({ payload }) => {
        void handleSignal(payload as SignalPayload);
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
      const msg =
        e instanceof Error && e.message === "channel"
          ? "تعذر الاتصال بخدمة الصوت."
          : "مسموحناش ناخد المايك — اسمح بالميكروفون من المتصفح.";
      setError(msg);
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      detachAnalyser(myId);
      channelRef.current?.unsubscribe();
      channelRef.current = null;
    } finally {
      setConnecting(false);
    }
  }, [connecting, inCall, roomId, myId, onPresenceSync, handleSignal, attachAnalyser, detachAnalyser]);

  const leaveCall = useCallback(() => {
    stopShare();
    stopCamera();
    peersRef.current.forEach(({ pc }) => pc.close());
    peersRef.current.clear();
    audioElsRef.current.forEach((el) => el.remove());
    audioElsRef.current.clear();
    [...analysersRef.current.keys()].forEach((u) => detachAnalyser(u));
    pendingIceRef.current.clear();
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    channelRef.current?.unsubscribe();
    channelRef.current = null;
    setCallers([]);
    setInCall(false);
    setMuted(false);
    setScreenFrom(null);
    setRemoteStreams({});
    setMediaType({});
    setLocalCameraStream(null);
    setLocalShareStream(null);
    remoteShareFromRef.current = null;
    onSpeakingChange?.({});
  }, [stopShare, stopCamera, detachAnalyser, onSpeakingChange]);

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

  const memberInfo = useCallback(
    (userId: string): { name: string; avatar: string | null } => {
      const m = membersRef.current.find((x) => x.user_id === userId);
      return { name: m?.display_name || "طالب", avatar: m?.avatar_url ?? null };
    },
    [],
  );

  const callFull = !inCall && callers.length >= MAX_CALLERS;

  // ── الواجهة ─────────────────────────────────────────────────────────
  if (!inCall && !connecting) {
    return (
      <div className="rounded-2xl border border-rule bg-paper-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-ink">🔊 ميتينج الغرفة</p>
            <p className="mt-0.5 text-[11px] text-ink-soft">
              {callFull
                ? "الميتينج كمل (8 كحد أقصى)"
                : callers.length > 0
                  ? `${callers.length + 1} في المكالمة دلوقتي — انضم ليهم`
                  : "صوت + كاميرا + مشاركة شاشة — زي ديسكورد"}
            </p>
          </div>
          <button
            onClick={() => void joinCall()}
            disabled={callFull}
            className="inline-flex items-center gap-1.5 rounded-lg bg-marker px-4 py-2 text-xs font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
          >
            <Mic className="h-3.5 w-3.5" /> انضم للميتينج
          </button>
        </div>
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      </div>
    );
  }

  const remoteScreenPeer = callers.find((p) => mediaType[p] === "screen") ?? null;
  const stageStream = sharing
    ? localShareStream
    : remoteScreenPeer
      ? remoteStreams[remoteScreenPeer] ?? null
      : null;
  const stageLabel = sharing
    ? "أنت بتشارك شاشتك"
    : remoteScreenPeer
      ? `🖥️ شاشة ${memberInfo(remoteScreenPeer).name}`
      : null;

  return (
    <div className="overflow-hidden rounded-2xl border-2 border-marker/40 bg-gradient-to-b from-indigo-50 to-paper-2 shadow-md">
      {/* شريط التحكم */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-marker/20 bg-marker/5 px-4 py-2.5">
        <p className="flex items-center gap-2 text-sm font-bold text-marker">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
          الميتينج — {callers.length + 1} متصل
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => (cameraOn ? stopCamera() : void startCamera())}
            disabled={!canCamera}
            title={canCamera ? undefined : "الكاميرا مش مدعومة على المتصفح ده"}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-40 ${
              cameraOn ? "bg-red-100 text-red-600 hover:bg-red-200" : "border border-rule bg-paper text-ink-soft hover:border-marker hover:text-marker"
            }`}
            aria-pressed={cameraOn}
          >
            {cameraOn ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
            {cameraOn ? "إيقاف الكام" : "شغّل كاميرتك"}
          </button>
          <button
            onClick={() => (sharing ? stopShare() : void startShare())}
            disabled={!canShareScreen}
            title={canShareScreen ? undefined : "مشاركة الشاشة متاحة على اللابتوب/DESKTOP بس"}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-40 ${
              sharing ? "bg-red-100 text-red-600 hover:bg-red-200" : "border border-rule bg-paper text-ink-soft hover:border-marker hover:text-marker"
            }`}
            aria-pressed={sharing}
          >
            {sharing ? <MonitorX className="h-3.5 w-3.5" /> : <MonitorUp className="h-3.5 w-3.5" />}
            {sharing ? "إيقاف المشاركة" : "شارك شاشتك"}
          </button>
          <button
            onClick={toggleMute}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition ${
              muted ? "bg-red-100 text-red-600" : "bg-emerald-100 text-emerald-700"
            }`}
            aria-pressed={muted}
            aria-label={muted ? "فتح المايك" : "كتم المايك"}
          >
            {muted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            {muted ? "مكتوم" : "المايك"}
          </button>
          <button
            onClick={leaveCall}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-500 px-3 py-2 text-xs font-bold text-white transition hover:bg-red-600"
            aria-label="خروج من المكالمة"
          >
            <PhoneOff className="h-3.5 w-3.5" /> خروج
          </button>
        </div>
      </div>

      {/* Stage — الشاشة المتشاركة */}
      {stageStream && stageLabel ? (
        <div className="relative bg-black/90">
          <VideoTile stream={stageStream} muted={sharing} className="max-h-80 w-full object-contain" />
          <p className="absolute bottom-2 start-2 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-bold text-white">{stageLabel}</p>
        </div>
      ) : null}

      {/*_tiles المتصلين — كاميرا أو أفاتار + مؤشر الكلام */}
      <div className="flex flex-wrap items-start justify-center gap-4 px-4 py-4">
        {connecting ? (
          <Loader2 className="h-5 w-5 animate-spin text-marker" />
        ) : (
          <>
            <MeetingTile
              name="أنت"
              avatar={memberInfo(myId).avatar}
              stream={cameraOn ? localCameraStream : null}
              speaking={!muted && Boolean(speakers[myId])}
              muted={muted}
            />
            {callers.map((p) => (
              <MeetingTile
                key={p}
                name={memberInfo(p).name}
                avatar={memberInfo(p).avatar}
                stream={mediaType[p] === "camera" ? remoteStreams[p] ?? null : null}
                speaking={Boolean(speakers[p])}
              />
            ))}
          </>
        )}
      </div>

      {error && <p className="px-4 pb-3 text-xs text-red-600">{error}</p>}
    </div>
  );
}

/** فيديو بيتربط بالـstream عبر ref callback — من غير مشاكل توقيت الـrender */
function VideoTile({ stream, className, muted = false }: { stream: MediaStream; className?: string; muted?: boolean }) {
  return (
    <video
      ref={(el) => {
        if (el && el.srcObject !== stream) {
          el.srcObject = stream;
          void el.play().catch(() => undefined);
        }
      }}
      autoPlay
      playsInline
      muted={muted}
      className={className}
    />
  );
}

function MeetingTile({
  name,
  avatar,
  stream,
  speaking,
  muted = false,
}: {
  name: string;
  avatar: string | null;
  stream: MediaStream | null;
  speaking: boolean;
  muted?: boolean;
}) {
  return (
    <div className="flex w-24 flex-col items-center gap-1.5">
      <span
        className={`relative inline-flex overflow-hidden rounded-2xl transition-all duration-200 ${
          speaking ? "scale-105 shadow-lg shadow-emerald-400/40 ring-[3px] ring-emerald-500" : "ring-2 ring-transparent"
        }`}
      >
        {stream ? (
          <VideoTile stream={stream} className="h-20 w-24 object-cover" />
        ) : avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatar} alt={name} className="h-14 w-14 rounded-2xl object-cover" />
        ) : (
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-marker/10 text-lg font-bold text-marker">
            {name.slice(0, 1)}
          </span>
        )}
        {speaking && <span className="absolute inset-0 animate-ping rounded-2xl ring-2 ring-emerald-400/60" aria-hidden="true" />}
        {muted && (
          <span className="absolute -bottom-1 -end-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-paper-2 bg-red-500 text-white">
            <MicOff className="h-3 w-3" />
          </span>
        )}
      </span>
      <span className={`max-w-24 truncate text-[11px] font-bold ${speaking ? "text-emerald-600" : "text-ink-soft"}`}>
        {name}
        {speaking ? " 🗣️" : ""}
      </span>
    </div>
  );
}
