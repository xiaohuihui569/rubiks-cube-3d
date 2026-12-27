import {
  DIST_TABLE_SIZE,
  P_FACE_MOVES,
  applyPMove,
  clonePState,
  formatPMoves,
  pStateFromKey,
  rankPState,
  solveTipMoves,
  type PState,
} from './pyraminxLogic';

export type PyraminxWorkerInit = { type: 'init'; tableUrl: string };
export type PyraminxSolveRequest = { id: number; state: string };
export type PyraminxWorkerRequest = PyraminxWorkerInit | PyraminxSolveRequest;
export type PyraminxSolveResponse =
  | { id: number; ok: true; moves: string[]; algorithm: string }
  | { id: number; ok: false; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let dist: Uint8Array | null = null;
let loading: Promise<void> | null = null;

function ensureTable(url: string): Promise<void> {
  if (dist) return Promise.resolve();
  if (!loading) {
    loading = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`距离表加载失败（${res.status}）`);
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (buf.byteLength !== DIST_TABLE_SIZE) {
          throw new Error(`距离表大小异常：${buf.byteLength}`);
        }
        dist = new Uint8Array(buf);
      })
      .catch((err) => {
        loading = null;
        throw err;
      });
  }
  return loading;
}

function solveState(state: PState): string[] {
  if (!dist) throw new Error('求解表尚未就绪');
  let cur = clonePState(state);
  let d = dist[rankPState(cur)];
  if (d === 255) throw new Error('这个局面无法由正常转动得到');
  const moves: string[] = [];
  let guard = 0;
  while (d > 0 && guard++ < 30) {
    let advanced = false;
    for (const mv of P_FACE_MOVES) {
      const next = clonePState(cur);
      applyPMove(next, mv);
      if (dist[rankPState(next)] === d - 1) {
        moves.push(mv);
        cur = next;
        d--;
        advanced = true;
        break;
      }
    }
    if (!advanced) throw new Error('求解搜索未收敛');
  }
  moves.push(...solveTipMoves(cur.tips));
  return moves;
}

ctx.onmessage = async (event: MessageEvent<PyraminxWorkerRequest>) => {
  const data = event.data;
  if ('type' in data && data.type === 'init') {
    try {
      await ensureTable(data.tableUrl);
    } catch (err) {
      console.error(err);
    }
    return;
  }
  const req = data as PyraminxSolveRequest;
  try {
    const moves = solveState(pStateFromKey(req.state));
    const res: PyraminxSolveResponse = { id: req.id, ok: true, moves, algorithm: formatPMoves(moves) };
    ctx.postMessage(res);
  } catch (err) {
    const res: PyraminxSolveResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(res);
  }
};
