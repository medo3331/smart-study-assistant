import { chooseAiMove, type Difficulty, type Personality } from "./ai";
import type { GameState, Move } from "./engine";

export type AiWorkerRequest = {
  id: number;
  state: GameState;
  difficulty: Difficulty;
  personality: Personality;
};

export type AiWorkerResponse = {
  id: number;
  move: Move | null;
};

self.onmessage = (event: MessageEvent<AiWorkerRequest>) => {
  const { id, state, difficulty, personality } = event.data;
  const move = chooseAiMove(state, difficulty, personality);
  const reply: AiWorkerResponse = { id, move };
  self.postMessage(reply);
};
