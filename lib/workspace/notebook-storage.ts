import type { PodcastPlayerSegment } from "@/components/workspace/PodcastPlayer";
import type { NotebookCitation } from "./notebook-core";

export interface StoredChatMessage {
  role: "user" | "assistant";
  content: string;
  model?: string;
  sources?: string[];
  citations?: NotebookCitation[];
  usedCitationIndices?: number[];
  retrievalMode?: "semantic" | "hybrid" | "keyword" | "overview";
  totalChunksScanned?: number;
  createdAt?: string;
}

export interface StudioArtifact {
  id: string;
  kind: string;
  title: string;
  text: string;
  audio?: PodcastPlayerSegment[];
  cost?: { ai: number; tts: number; total: number };
  sourceTitles: string[];
  createdAt: string;
}

const MAX_CHAT_MESSAGES = 40;
const MAX_STUDIO_ARTIFACTS = 20;

export function notebookStorageKey(
  kind: "chat" | "artifacts",
  userId: string,
  subjectFilter: string,
): string {
  const scope = subjectFilter.trim() || "__all__";
  return `magicly:ws:${kind}:v1:${userId}:${scope}`;
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // التخزين ممتلئ أو مقفول — نكمّل من غير تعطيل الواجهة.
  }
}

export function loadNotebookChat(userId: string, subjectFilter: string): StoredChatMessage[] {
  const data = readJson<unknown>(notebookStorageKey("chat", userId, subjectFilter), []);
  if (!Array.isArray(data)) return [];
  return data
    .filter(
      (item): item is StoredChatMessage =>
        typeof item === "object" &&
        item !== null &&
        ((item as StoredChatMessage).role === "user" || (item as StoredChatMessage).role === "assistant") &&
        typeof (item as StoredChatMessage).content === "string",
    )
    .slice(-MAX_CHAT_MESSAGES);
}

export function saveNotebookChat(
  userId: string,
  subjectFilter: string,
  messages: StoredChatMessage[],
): void {
  writeJson(notebookStorageKey("chat", userId, subjectFilter), messages.slice(-MAX_CHAT_MESSAGES));
}

export function clearNotebookChat(userId: string, subjectFilter: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(notebookStorageKey("chat", userId, subjectFilter));
  } catch {
    // best-effort
  }
}

export function loadStudioArtifacts(userId: string, subjectFilter: string): StudioArtifact[] {
  const data = readJson<unknown>(notebookStorageKey("artifacts", userId, subjectFilter), []);
  if (!Array.isArray(data)) return [];
  return data
    .filter(
      (item): item is StudioArtifact =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as StudioArtifact).id === "string" &&
        typeof (item as StudioArtifact).title === "string" &&
        typeof (item as StudioArtifact).text === "string",
    )
    .slice(0, MAX_STUDIO_ARTIFACTS);
}

export function saveStudioArtifacts(
  userId: string,
  subjectFilter: string,
  artifacts: StudioArtifact[],
): void {
  writeJson(notebookStorageKey("artifacts", userId, subjectFilter), artifacts.slice(0, MAX_STUDIO_ARTIFACTS));
}
