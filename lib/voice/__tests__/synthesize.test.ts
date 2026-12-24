import { describe, expect, it } from "vitest";
import { chunkForSpeech, mergeWavSegments } from "../synthesize";

function wav(data: string): string {
  const pcm = Buffer.from(data);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8_000, 24);
  header.writeUInt32LE(16_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]).toString("base64");
}

describe("shared speech synthesis helpers", () => {
  it("يقسّم على الكلمات بدون قطعها", () => {
    const chunks = chunkForSpeech("one two three four five six", 11);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 11)).toBe(true);
    expect(chunks.join(" ")).toBe("one two three four five six");
  });

  it("يدمج بيانات WAV ويحسب أحجام البيانات الصحيحة", () => {
    const merged = Buffer.from(mergeWavSegments([wav("ab"), wav("cd")]), "base64");
    expect(merged.toString("ascii", 36, 40)).toBe("data");
    expect(merged.readUInt32LE(40)).toBe(4);
    expect(merged.subarray(44).toString()).toBe("abcd");
  });
});
