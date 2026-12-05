import { chooseAiMove, type Difficulty, type Personality } from "./ai";
import type { AiWorkerRequest, AiWorkerResponse } from "./ai.worker";
import type { GameState, Move } from "./engine";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (move: Move | null) => void>();

function getWorker(): Worker | null {
  if (typeof window === "undefined" || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./ai.worker.ts", import.meta.url));
    worker.onmessage = (event: MessageEvent<AiWorkerResponse>) => {
      const resolve = pending.get(event.data.id);
      if (resolve) {
        pending.delete(event.data.id);
        resolve(event.data.move);
      }
    };
    worker.onerror = () => {
      // لو حصل خطأ في الـ Worker بنصفّي المعلّق ونرجع للمحرك المباشر
      resetAiWorker();
    };
    return worker;
  } catch {
    return null;
  }
}

/** إلغاء أي حساب جاري (مثلاً عند إعادة المباراة أو التراجع) */
export function resetAiWorker(): void {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  for (const resolve of pending.values()) resolve(null);
  pending.clear();
}

/** تشغيل نقلة الـ AI في خلفية المتصفح من غير تجميد الواجهة */
export function computeAiMoveAsync(
  state: GameState,
  difficulty: Difficulty,
  personality: Personality = "default",
): Promise<Move | null> {
  const w = getWorker();
  if (!w) {
    return new Promise((resolve) => {
      setTimeout(() => resolve(chooseAiMove(state, difficulty, personality)), 40);
    });
  }
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    const req: AiWorkerRequest = { id, state, difficulty, personality };
    w.postMessage(req);
  });
}
