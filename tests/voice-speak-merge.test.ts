import { describe, expect, it } from "vitest";

// دمج مقاطع Groq Orpheus WAV في ملف واحد سلس — بدون فجوات التشغيل المتسلسل.
// الـ route بيصدّر mergeWavSegments عشان الاختبار (رفع الرد بـ NextResponse مش محتاج server).

function makeWav(sampleRate: number, samples: Int16Array): Buffer {
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(samples[i], 44 + i * 2);
  return buf;
}

async function importMerge() {
  const mod = await import("@/app/api/voice/speak/route");
  return mod.mergeWavSegments as (segs: string[]) => string[];
}

describe("mergeWavSegments (speak route)", () => {
  it("مقطع واحد بيرجع زي ما هو", async () => {
    const merge = await importMerge();
    const seg = makeWav(24000, Int16Array.from([100, -100, 200])).toString("base64");
    expect(merge([seg])).toEqual([seg]);
  });

  it("مقاطع متعددة بتتدمج في ملف واحد: البيانات ملزوقة والمقاسات متظبطة", async () => {
    const merge = await importMerge();
    const a = makeWav(24000, Int16Array.from([1, 2, 3]));
    const b = makeWav(24000, Int16Array.from([4, 5]));
    const [mergedB64] = merge([a.toString("base64"), b.toString("base64")]);
    const m = Buffer.from(mergedB64, "base64");

    expect(m.toString("ascii", 0, 4)).toBe("RIFF");
    expect(m.toString("ascii", 8, 12)).toBe("WAVE");
    // RIFF size = حجم الملف − 8
    expect(m.readUInt32LE(4)).toBe(m.length - 8);
    // data chunk: يبدأ عند 36، مقاسه = مجموع بيانات المقطعين
    expect(m.readUInt32LE(40)).toBe(3 * 2 + 2 * 2);
    // البيانات نفسها: عينات a بعدها عينات b
    expect(m.readInt16LE(44)).toBe(1);
    expect(m.readInt16LE(44 + 3 * 2)).toBe(4); // أول عينة من b بعد 3 عينات من a
    expect(m.length).toBe(44 + 3 * 2 + 2 * 2); // هيدر 44 + بيانات المقطعين
  });

  it("مقطع تالف (من غير data chunk) بيتساب للفورمات الأصلي بدون كراش", async () => {
    const merge = await importMerge();
    const bad = Buffer.from("not-a-wav").toString("base64");
    const good = makeWav(24000, Int16Array.from([7])).toString("base64");
    const out = merge([bad, good]);
    expect(out.length).toBe(2);
  });
});
