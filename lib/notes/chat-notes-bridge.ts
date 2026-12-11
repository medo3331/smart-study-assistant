"use client";

// lib/notes/chat-notes-bridge.ts
//
// 📓 جسر النوتات للشات — قراءة best-effort من مفكرة الطالب المحلية.
// أي فشل (لا IndexedDB، لا هوية، لا قفل) ⇒ null والشات يمشي عادي بدون نوتات.

import { createNoteRepository } from "@/lib/notes/factory";
import { buildNotesChatContext } from "@/lib/notes/chat-context";
import { buildSearchIndex } from "@/lib/notes/global-search";

export async function getNotesContextForPrompt(prompt: string): Promise<string | null> {
  try {
    if (typeof window === "undefined") return null;
    const repo = await createNoteRepository();
    const index = await buildSearchIndex(repo);
    return buildNotesChatContext(index, prompt);
  } catch {
    return null;
  }
}
