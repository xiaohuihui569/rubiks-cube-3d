import { cubeFromFaces, formatAlgorithm, parseFaceletString, prepare, solve } from '@turnwise/cube-solver';

export interface SolveRequest {
  id: number;
  facelets: string;
}

export type SolveResponse =
  | { id: number; ok: true; algorithm: string }
  | { id: number; ok: false; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

prepare();
ctx.postMessage({ type: 'ready' });

ctx.onmessage = (event: MessageEvent<SolveRequest>) => {
  const { id, facelets } = event.data;
  try {
    const cube = cubeFromFaces(parseFaceletString(facelets));
    const algorithm = formatAlgorithm(solve(cube));
    const res: SolveResponse = { id, ok: true, algorithm };
    ctx.postMessage(res);
  } catch (err) {
    const res: SolveResponse = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
    ctx.postMessage(res);
  }
};
