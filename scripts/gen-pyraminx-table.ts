/**
 * 生成三角魔方（Pyraminx）的最优解距离表：
 * 从复原态出发，对 8 个整面转动（U/U' L/L' R/R' B/B'）做 BFS，覆盖全部 933,120 个状态。
 * 输出 src/public/pyraminx-dist.bin：下标 = 中心朝向排名 × 46080 + 棱块状态下标，值 = 最少步数（255 = 不可达）。
 * 运行：npm run gen:pyraminx
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  P_FACE_MOVES, EDGE_STATE_COUNT, CENTER_STATE_COUNT, DIST_TABLE_SIZE,
  applyPMove, centersFromRank, edgeStateFromIndex, edgeStateIndex,
  createSolvedPState, rankPState, pStateToKey, generatePScramble, isPSolved, formatPMoves, solveTipMoves,
} from '../src/cube/pyraminxLogic';

const centerNext: Int32Array[] = [];
for (let mi = 0; mi < 8; mi++) {
  const arr = new Int32Array(CENTER_STATE_COUNT);
  for (let c = 0; c < CENTER_STATE_COUNT; c++) {
    const s = createSolvedPState();
    s.centers = centersFromRank(c);
    applyPMove(s, P_FACE_MOVES[mi]);
    arr[c] = s.centers[0] + 3 * s.centers[1] + 9 * s.centers[2] + 27 * s.centers[3];
  }
  centerNext.push(arr);
}

const edgeNext: Int32Array[] = [];
for (let mi = 0; mi < 8; mi++) {
  const arr = new Int32Array(EDGE_STATE_COUNT);
  for (let e = 0; e < EDGE_STATE_COUNT; e++) {
    const { perm, ori } = edgeStateFromIndex(e);
    const s = createSolvedPState();
    s.perm = perm;
    s.ori = ori;
    applyPMove(s, P_FACE_MOVES[mi]);
    arr[e] = edgeStateIndex(s.perm, s.ori);
  }
  edgeNext.push(arr);
}

const dist = new Uint8Array(DIST_TABLE_SIZE).fill(255);
const start = rankPState(createSolvedPState());
dist[start] = 0;
const queue = new Int32Array(933120);
let head = 0;
let tail = 0;
queue[tail++] = start;
let maxd = 0;
const t0 = Date.now();
while (head < tail) {
  const rank = queue[head++];
  const d = dist[rank];
  if (d > maxd) maxd = d;
  const c = Math.floor(rank / EDGE_STATE_COUNT);
  const e = rank % EDGE_STATE_COUNT;
  for (let mi = 0; mi < 8; mi++) {
    const nr = centerNext[mi][c] * EDGE_STATE_COUNT + edgeNext[mi][e];
    if (dist[nr] === 255) {
      dist[nr] = d + 1;
      queue[tail++] = nr;
    }
  }
}
console.log(`BFS 完成：${tail} 个状态，最大步数 ${maxd}，耗时 ${Date.now() - t0} ms`);
const hist = new Array(maxd + 1).fill(0);
for (let i = 0; i < DIST_TABLE_SIZE; i++) if (dist[i] !== 255) hist[dist[i]]++;
console.log('步数分布', hist.join(' '));

// 自检：随机打乱后用表贪心求解
function solve(s: ReturnType<typeof createSolvedPState>): string[] {
  const sol: string[] = [];
  let cur = s;
  let d = dist[rankPState(cur)];
  if (d === 255) throw new Error('状态不可达');
  let guard = 0;
  while (d > 0 && guard++ < 30) {
    let ok = false;
    for (let mi = 0; mi < 8; mi++) {
      const next = { ...cur, centers: cur.centers.slice(), perm: cur.perm.slice(), ori: cur.ori.slice(), tips: cur.tips.slice() };
      applyPMove(next, P_FACE_MOVES[mi]);
      if (dist[rankPState(next)] === d - 1) {
        sol.push(P_FACE_MOVES[mi]);
        cur = next;
        d--;
        ok = true;
        break;
      }
    }
    if (!ok) throw new Error('贪心求解失败');
  }
  sol.push(...solveTipMoves(cur.tips));
  return sol;
}

for (let i = 0; i < 5; i++) {
  const scr = generatePScramble(20);
  const s = createSolvedPState();
  for (const m of scr) applyPMove(s, m);
  const sol = solve(s);
  const after = { ...s, centers: s.centers.slice(), perm: s.perm.slice(), ori: s.ori.slice(), tips: s.tips.slice() };
  for (const m of sol) applyPMove(after, m);
  if (!isPSolved(after)) throw new Error('求解验证失败 ' + pStateToKey(s));
  console.log('验证', scr.length, '步打乱 →', formatPMoves(sol));
}

fs.mkdirSync(path.resolve('src/public'), { recursive: true });
fs.writeFileSync(path.resolve('src/public/pyraminx-dist.bin'), Buffer.from(dist));
console.log('已写入 src/public/pyraminx-dist.bin', fs.statSync(path.resolve('src/public/pyraminx-dist.bin')).size, 'bytes');
