// ===========================================================================
// MAGICLY — Cafe: مؤثرات صوتية تولدها المتصفح (Web Audio — من غير ملفات)
// - رمضان: لحن هادئ على سلم الحجاز + جرس خفيف (أجواء مصرية)
// - شتا: همس ريح ناعم
// ===========================================================================

"use client";

type Ambience = { stop: () => void };

const HIJAZ = [293.66, 311.13, 369.99, 392.0, 440.0, 466.16, 523.25]; // D Hijaz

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
