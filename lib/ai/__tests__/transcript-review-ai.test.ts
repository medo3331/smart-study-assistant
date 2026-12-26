import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ runAiTask: vi.fn() }));
vi.mock("../tasks/runner", () => ({ runAiTask: h.runAiTask }));

import { runTranscriptReviewTask } from "../transcript-review-ai";

const input = { messages: [{ role: "user" as const, content: "نص محاضرة مفرغ" }] };
const originalKey = process.env.FREEAI_API_KEY;

afterEach(() => {
  if (originalKey === undefined) delete process.env.FREEAI_API_KEY;
  else process.env.FREEAI_API_KEY = originalKey;
});

beforeEach(() => {
  h.runAiTask.mockReset();
});

describe("transcript review AI fallback", () => {
  it("uses the dedicated transcript_review task first", async () => {
    const expected = {
      task: "transcript_review",
      content: "{\"suspected_terms\":[]}",
      provider: "freeai",
      model: "cheaperinference/nemotron-3.5-lightning-free",
    };
    h.runAiTask.mockResolvedValueOnce(expected);

    await expect(runTranscriptReviewTask(input)).resolves.toBe(expected);
    expect(h.runAiTask).toHaveBeenCalledTimes(1);
    expect(h.runAiTask).toHaveBeenCalledWith("transcript_review", input);
  });

  it("falls back to the existing chat router when the dedicated task fails", async () => {
    const expected = { task: "chat", content: "fallback", provider: "groq", model: "gpt" };
    h.runAiTask
      .mockRejectedValueOnce(new Error("Nemotron unavailable"))
      .mockResolvedValueOnce(expected);

    await expect(runTranscriptReviewTask(input)).resolves.toBe(expected);
    expect(h.runAiTask).toHaveBeenNthCalledWith(1, "transcript_review", input);
    expect(h.runAiTask).toHaveBeenNthCalledWith(2, "chat", input);
  });

  it("propagates the chat failure so the route can keep the original transcript", async () => {
    h.runAiTask
      .mockRejectedValueOnce(new Error("Nemotron unavailable"))
      .mockRejectedValueOnce(new Error("chat unavailable"));

    await expect(runTranscriptReviewTask(input)).rejects.toThrow("chat unavailable");
  });
});

describe("transcript_review routing", () => {
  it("puts Nemotron first only for transcript review and excludes it from generic FreeAI fallback", async () => {
    const { TASK_MODEL_PREFERENCE } = await import("../routing");
    const { getModel } = await import("../models");

    expect(TASK_MODEL_PREFERENCE.transcript_review?.[0]).toBe(
      "cheaperinference/nemotron-3.5-lightning-free",
    );
    expect(getModel("cheaperinference/nemotron-3.5-lightning-free").fallbackPriority).toBe(-1);
    expect(TASK_MODEL_PREFERENCE.chat).not.toContain("cheaperinference/nemotron-3.5-lightning-free");

    const { isImplementedAiTask } = await import("../tasks/chat");
    expect(isImplementedAiTask("transcript_review")).toBe(false);
    expect(isImplementedAiTask("chat")).toBe(true);
  });

  it("routes transcript review as Nemotron then beam then glyph", async () => {
    process.env.FREEAI_API_KEY = "test-freeai-key";
    const { routeCandidates } = await import("../routing");

    expect(routeCandidates("transcript_review").slice(0, 3)).toEqual([
      { provider: "freeai", model: "cheaperinference/nemotron-3.5-lightning-free" },
      { provider: "freeai", model: "cheaperinference/beam-contributor" },
      { provider: "freeai", model: "cheaperinference/glyph-cluster" },
    ]);
  });
});
