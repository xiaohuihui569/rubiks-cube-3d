import type { SolveResponse } from './solver.worker';
import { parseMoves, type Move } from './notation';

export class SolverClient {
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, { resolve: (m: Move[]) => void; reject: (e: Error) => void }>();

  constructor() {
    this.worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<SolveResponse | { type: 'ready' }>) => {
      const data = event.data;
      if ('type' in data) return;
      const item = this.pending.get(data.id);
      if (!item) return;
      this.pending.delete(data.id);
      if (data.ok) item.resolve(parseMoves(data.algorithm));
      else item.reject(new Error(data.error));
    };
    this.worker.onerror = (e) => {
      for (const item of this.pending.values()) item.reject(new Error(e.message || '求解器异常'));
      this.pending.clear();
    };
  }

  solve(facelets: string): Promise<Move[]> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, facelets });
    });
  }

  dispose(): void {
    this.worker.terminate();
  }
}
