import type { PyraminxSolveResponse } from './pyraminx.worker';

/** 三角魔方求解客户端：在独立 Worker 里加载最优解距离表并返回整面解 + 尖角修正 */
export class PyraminxSolverClient {
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, { resolve: (moves: string[]) => void; reject: (e: Error) => void }>();

  constructor(tableUrl: string) {
    this.worker = new Worker(new URL('./pyraminx.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<PyraminxSolveResponse>) => {
      const data = event.data;
      if (!data || typeof data.id !== 'number') return;
      const item = this.pending.get(data.id);
      if (!item) return;
      this.pending.delete(data.id);
      if (data.ok) item.resolve(data.moves);
      else item.reject(new Error(data.error));
    };
    this.worker.onerror = (e) => {
      for (const item of this.pending.values()) item.reject(new Error(e.message || '三角魔方求解器异常'));
      this.pending.clear();
    };
    this.worker.postMessage({ type: 'init', tableUrl });
  }

  solve(state: string): Promise<string[]> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, state });
    });
  }

  dispose(): void {
    this.worker.terminate();
  }
}
