// ===========================================================================
// MAGICLY — Cafe: مؤثرات صوتية تولدها المتصفح (Web Audio — من غير ملفات)
// - رمضان: لحن هادئ على سلم الحجاز + جرس خفيف (أجواء مصرية)
// - شتا: همس ريح ناعم
// - مصر: إيقاع شعبي (دوم-تك) + صوت فنجان قهوة + ضجيج كافيه شعبي خفيف
// ===========================================================================

"use client";

type Ambience = { stop: () => void };

const HIJAZ = [293.66, 311.13, 369.99, 392.0, 440.0, 466.16, 523.25]; // D Hijaz

const playNote = (ctx: AudioContext, freq: number, t: number, master: GainNode, type: OscillatorType = "triangle", gain = 0.4) => {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.05);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
  osc.connect(g);
  g.connect(master);
  osc.start(t);
  osc.stop(t + 0.7);
};

const playClick = (ctx: AudioContext, t: number, master: GainNode) => {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = "square";
  osc.frequency.value = 900;
  g.gain.setValueAtTime(0.15, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  osc.connect(g);
  g.connect(master);
  osc.start(t);
  osc.stop(t + 0.08);
};

export function startCafeAmbience(kind: "ramadan" | "winter"): Ambience {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const master = ctx.createGain();
  master.gain.value = 0.12;
  master.connect(ctx.destination);

  const timers: ReturnType<typeof setInterval>[] = [];
  const nodes: AudioNode[] = [master];

  if (kind === "ramadan") {
    // لحن حجاز هادئ + نبضة إيقاع خفيفة
    let step = 0;
    const pattern = [0, 2, 4, 3, 2, 0, 1, 2, 4, 5, 4, 2];
    const playNote = () => {
      const freq = HIJAZ[pattern[step % pattern.length]];
      step += 1;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      const t = ctx.currentTime;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.5, t + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t);
      osc.stop(t + 1.2);
      // جرس خفيف كل 8 نغمات
      if (step % 8 === 0) {
        const bell = ctx.createOscillator();
        const bellGain = ctx.createGain();
        bell.type = "sine";
        bell.frequency.value = 1318.5;
        bellGain.gain.setValueAtTime(0.25, t);
        bellGain.gain.exponentialRampToValueAtTime(0.001, t + 1.6);
        bell.connect(bellGain);
        bellGain.connect(master);
        bell.start(t);
        bell.stop(t + 1.7);
      }
    };
    playNote();
    timers.push(setInterval(playNote, 620));
  } else {
    // ريح شتا: ضجيج مفلتر + تذبذب بطئ
    const bufferSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 400;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.25;
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.08;
    lfoGain.gain.value = 0.15;
    lfo.connect(lfoGain);
    lfoGain.connect(windGain.gain);
    noise.connect(filter);
    filter.connect(windGain);
    windGain.connect(master);
    noise.start();
    lfo.start();
    nodes.push(noise, filter, windGain, lfo, lfoGain);
  }

  return {
    stop: () => {
      timers.forEach((t) => clearInterval(t));
      nodes.forEach((n) => {
        try {
          if (n instanceof AudioScheduledSourceNode) n.stop();
          n.disconnect();
        } catch {
          // تجاهل
        }
      });
      void ctx.close().catch(() => undefined);
    },
  };
}

/** أجواء مصرية: إيقاع شعبي خفيف (دوم-تك-تك) + صوت فنجان قهوة بين الحين والآخر */
export function startEgyptianAmbience(): Ambience {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const master = ctx.createGain();
  master.gain.value = 0.09;
  master.connect(ctx.destination);

  const timers: ReturnType<typeof setInterval>[] = [];
  const nodes: AudioNode[] = [master];

  // إيقاع شعبي: دوم every ~1.1s، تك كل ~0.55s Off-beat
  let beat = 0;
  const playBeat = () => {
    const t = ctx.currentTime;
    if (beat % 2 === 0) playNote(ctx, 110, t, master, "sine", 0.25); // دوم
    else playNote(ctx, 220, t, master, "sine", 0.14); // تك
    // فنجان قهوة كل 6 نقرات
    if (beat % 6 === 0) playClick(ctx, t + 0.12, master);
    beat += 1;
  };
  playBeat();
  timers.push(setInterval(playBeat, 550));

  return {
    stop: () => {
      timers.forEach((t) => clearInterval(t));
      nodes.forEach((n) => {
        try {
          if (n instanceof AudioScheduledSourceNode) n.stop();
          n.disconnect();
        } catch {
          // تجاهل
        }
      });
      void ctx.close().catch(() => undefined);
    },
  };
}
