/**
 * 三角魔方（Pyraminx，金字塔魔方）的纯逻辑模型：
 * 四面体几何、转动记法、状态编码、最优解距离表排名。
 * 不依赖 three.js / DOM，3D 渲染、求解 Worker 与离线距离表生成脚本共用这一份定义。
 */

export type PFace = 'U' | 'L' | 'R' | 'B';
export type PMove = string;

export const P_FACES: PFace[] = ['U', 'L', 'R', 'B'];
export const P_FACE_INDEX: Record<PFace, number> = { U: 0, L: 1, R: 2, B: 3 };

/** 四个面的颜色：顶面黄、左面绿、右面红、后面蓝 */
export const P_FACE_COLORS: Record<PFace, number> = {
  U: 0xffd53d,
  L: 0x2ec46b,
  R: 0xe63946,
  B: 0x2b7de9,
};

const SQRT2 = Math.SQRT2;
const N3 = Math.sqrt(2 / 3);

/**
 * 朝外的单位面法向：顶面 U 水平朝上，L / R / B 斜向下，组成正四面体。
 * 顶点 F 位于该面法向的反方向（即面 F 相对的那个顶点）。
 */
export const P_NORMALS: Record<PFace, [number, number, number]> = {
  U: [0, 1, 0],
  L: [-N3, -1 / 3, Math.sqrt(2) / 3],
  R: [N3, -1 / 3, Math.sqrt(2) / 3],
  B: [0, -1 / 3, (-2 * SQRT2) / 3],
};

/** 顶点位置（单位外接球半径），顶点 F 对面 F */
export const P_VERTICES: Record<PFace, [number, number, number]> = {
  U: neg(P_NORMALS.U),
  L: neg(P_NORMALS.L),
  R: neg(P_NORMALS.R),
  B: neg(P_NORMALS.B),
};

function neg(v: [number, number, number]): [number, number, number] {
  return [-v[0], -v[1], -v[2]];
}

export type Vec3 = [number, number, number];

export function pDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function pCross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

type Mat3 = number[][];

function matVec(m: Mat3, v: Vec3): Vec3 {
  return [pDot(m[0] as Vec3, v), pDot(m[1] as Vec3, v), pDot(m[2] as Vec3, v)];
}

function matMul(a: Mat3, b: Mat3): Mat3 {
  const r = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      for (let k = 0; k < 3; k++) r[i][j] += a[i][k] * b[k][j];
    }
  }
  return r;
}

/** 绕单位轴 n 旋转 ang（右手定则）的旋转矩阵 */
function rotAxis(n: Vec3, ang: number): Mat3 {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const [x, y, z] = n;
  return [
    [c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
    [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
    [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)],
  ];
}

/** 顺时针（从面外侧看）转动 120°：绕外法向转 -120° */
const CW_ANGLE = (-2 * Math.PI) / 3;
const ROT_CW: Record<PFace, Mat3> = {
  U: rotAxis(P_NORMALS.U, CW_ANGLE),
  L: rotAxis(P_NORMALS.L, CW_ANGLE),
  R: rotAxis(P_NORMALS.R, CW_ANGLE),
  B: rotAxis(P_NORMALS.B, CW_ANGLE),
};
const ROT_CCW: Record<PFace, Mat3> = {
  U: rotAxis(P_NORMALS.U, -CW_ANGLE),
  L: rotAxis(P_NORMALS.L, -CW_ANGLE),
  R: rotAxis(P_NORMALS.R, -CW_ANGLE),
  B: rotAxis(P_NORMALS.B, -CW_ANGLE),
};

const MAT_KEY = (m: Mat3) =>
  m
    .map((row) => row.map((x) => `${Math.round(x * 1000) / 1000 + 0}`).join(','))
    .join(';');

/** 四面体转动群（12 个纯旋转），用于 3D 转动后把姿态吸附回精确值 */
export const TETRA_GROUP: Mat3[] = (() => {
  const group: Mat3[] = [];
  const seen = new Set<string>();
  const add = (m: Mat3) => {
    const k = MAT_KEY(m);
    if (seen.has(k)) return;
    seen.add(k);
    group.push(m);
  };
  add([
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]);
  for (let i = 0; i < group.length; i++) {
    for (const f of P_FACES) add(matMul(ROT_CW[f], group[i]));
  }
  return group;
})();

function mapFace(m: Mat3, f: PFace): PFace {
  const v = matVec(m, P_NORMALS[f]);
  let best: PFace = 'U';
  let bd = -2;
  for (const k of P_FACES) {
    const d = pDot(v, P_NORMALS[k]);
    if (d > bd) {
      bd = d;
      best = k;
    }
  }
  return best;
}

/* ---------- 块与槽位 ---------- */

/** 6 个棱块槽位，按两面贴纸所在的面命名（顺序固定） */
export const P_EDGES: [PFace, PFace][] = [
  ['U', 'L'],
  ['U', 'R'],
  ['U', 'B'],
  ['L', 'R'],
  ['L', 'B'],
  ['R', 'B'],
];

export function edgeSlotIndex(a: PFace, b: PFace): number {
  const ia = P_FACE_INDEX[a];
  const ib = P_FACE_INDEX[b];
  const lo = ia < ib ? a : b;
  const hi = ia < ib ? b : a;
  return P_EDGES.findIndex(([x, y]) => x === lo && y === hi);
}

export const P_FACE_MOVES: PMove[] = [
  'U', "U'", 'L', "L'", 'R', "R'", 'B', "B'",
];

const FACE_OF_MOVE: Record<string, PFace> = {
  U: 'U', L: 'L', R: 'R', B: 'B',
  u: 'U', l: 'L', r: 'R', b: 'B',
};

export interface ParsedPMove {
  kind: 'face' | 'tip';
  face: PFace;
  prime: boolean;
}

export function parsePMove(move: PMove): ParsedPMove {
  const ch = move[0];
  const kind = ch === ch.toUpperCase() ? 'face' : 'tip';
  return { kind, face: FACE_OF_MOVE[ch], prime: move.includes("'") };
}

export function invertPMove(move: PMove): PMove {
  const ch = move[0];
  return move.includes("'") ? ch : `${ch}'`;
}

export function invertPSequence(moves: PMove[]): PMove[] {
  return [...moves].reverse().map(invertPMove);
}

export function formatPMoves(moves: PMove[]): string {
  return moves.join(' ');
}

/* ---------- 转动对棱块与中心/尖角朝向的影响（由几何推出） ---------- */

interface EdgeEffect {
  to: number;
  flip: number;
}

/** EDGE_EFFECT[moveIndex][slot] */
const EDGE_EFFECT: EdgeEffect[][] = P_FACE_MOVES.map((mv) => {
  const { face, prime } = parsePMove(mv);
  const m = prime ? ROT_CCW[face] : ROT_CW[face];
  return P_EDGES.map(([a, b], s) => {
    // 只有贴纸在转动面上的 3 条棱会随之移动
    if (a !== face && b !== face) return { to: s, flip: 0 };
    const ma = mapFace(m, a);
    const mb = mapFace(m, b);
    const [n0, n1] = P_FACE_INDEX[ma] < P_FACE_INDEX[mb] ? [ma, mb] : [mb, ma];
    const to = edgeSlotIndex(n0, n1);
    const flip = ma === n0 ? 0 : 1;
    return { to, flip };
  });
});

/** 中心块 / 尖角块的 3 个贴纸所在面（升序） */
export function vertexFaces(v: PFace): PFace[] {
  return P_FACES.filter((f) => f !== v);
}

/** 面 F 顺时针或因逆时针转动时：中心 F / 尖角 F 的朝向偏移量（0/1/2） */
const CENTER_SHIFT: Record<PFace, { cw: number; ccw: number }> = (() => {
  const out = {} as Record<PFace, { cw: number; ccw: number }>;
  for (const f of P_FACES) {
    const faces = vertexFaces(f);
    const shiftOf = (m: Mat3) => faces.indexOf(mapFace(m, faces[0]));
    out[f] = { cw: shiftOf(ROT_CW[f]), ccw: shiftOf(ROT_CCW[f]) };
  }
  return out;
})();

/* ---------- 状态 ---------- */

export interface PState {
  /** 4 个中心块朝向（0/1/2），中心块不换位，只原地转 */
  centers: number[];
  /** perm[slot] = 该槽位上的棱块编号（0..5，编号 = 初始槽位） */
  perm: number[];
  /** ori[slot] = 该槽位上棱块是否翻转（0/1） */
  ori: number[];
  /** 4 个尖角的朝向（0/1/2），尖角不换位 */
  tips: number[];
}

export function createSolvedPState(): PState {
  return {
    centers: [0, 0, 0, 0],
    perm: [0, 1, 2, 3, 4, 5],
    ori: [0, 0, 0, 0, 0, 0],
    tips: [0, 0, 0, 0],
  };
}

export function clonePState(s: PState): PState {
  return {
    centers: s.centers.slice(),
    perm: s.perm.slice(),
    ori: s.ori.slice(),
    tips: s.tips.slice(),
  };
}

function mod3(x: number): number {
  return ((x % 3) + 3) % 3;
}

/** 原地对状态应用一步（改变传入对象） */
export function applyPMove(s: PState, move: PMove): void {
  const { kind, face, prime } = parsePMove(move);
  const fi = P_FACE_INDEX[face];
  if (kind === 'tip') {
    const shift = prime ? CENTER_SHIFT[face].ccw : CENTER_SHIFT[face].cw;
    s.tips[fi] = mod3(s.tips[fi] + shift);
    return;
  }
  const mi = P_FACE_MOVES.indexOf(prime ? `${face}'` : face);
  const eff = EDGE_EFFECT[mi];
  const perm = new Array<number>(6);
  const ori = new Array<number>(6);
  for (let slot = 0; slot < 6; slot++) {
    const e = eff[slot];
    perm[e.to] = s.perm[slot];
    ori[e.to] = s.ori[slot] ^ e.flip;
  }
  s.perm = perm;
  s.ori = ori;
  const shift = prime ? CENTER_SHIFT[face].ccw : CENTER_SHIFT[face].cw;
  s.centers[fi] = mod3(s.centers[fi] + shift);
}

export function applyPMoves(s: PState, moves: PMove[]): PState {
  const out = clonePState(s);
  for (const m of moves) applyPMove(out, m);
  return out;
}

export function isPSolved(s: PState): boolean {
  for (let i = 0; i < 4; i++) {
    if (s.centers[i] !== 0 || s.tips[i] !== 0) return false;
  }
  for (let i = 0; i < 6; i++) {
    if (s.perm[i] !== i || s.ori[i] !== 0) return false;
  }
  return true;
}

/** 序列化状态给求解 Worker：中心 4 位 + 棱块排列 6 位 + 棱块朝向 6 位 + 尖角 4 位 */
export function pStateToKey(s: PState): string {
  return (
    s.centers.join('') + s.perm.join('') + s.ori.join('') + s.tips.join('')
  );
}

export function pStateFromKey(key: string): PState {
  const d = key.split('').map((c) => Number(c));
  if (d.length !== 20 || d.some((x) => Number.isNaN(x))) {
    throw new Error('三角魔方状态格式不正确');
  }
  return {
    centers: d.slice(0, 4),
    perm: d.slice(4, 10),
    ori: d.slice(10, 16),
    tips: d.slice(16, 20),
  };
}

/* ---------- 求解距离表排名 ---------- */

const FACT = [1, 1, 2, 6, 24, 120, 720];

export function permRank(perm: number[]): number {
  let rank = 0;
  for (let i = 0; i < perm.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < perm.length; j++) if (perm[j] < perm[i]) smaller++;
    rank += smaller * FACT[perm.length - 1 - i];
  }
  return rank;
}

export function permFromRank(rank: number, n = 6): number[] {
  const pool = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  let r = rank;
  for (let i = n - 1; i >= 0; i--) {
    const f = FACT[i];
    const idx = Math.floor(r / f);
    r %= f;
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}

export const EDGE_STATE_COUNT = 720 * 64; // 46080
export const CENTER_STATE_COUNT = 81;
export const DIST_TABLE_SIZE = EDGE_STATE_COUNT * CENTER_STATE_COUNT; // 3,732,480

export function centerRank(centers: number[]): number {
  return centers[0] + 3 * centers[1] + 9 * centers[2] + 27 * centers[3];
}

export function centersFromRank(rank: number): number[] {
  const out: number[] = [];
  let r = rank;
  for (let i = 0; i < 4; i++) {
    out.push(r % 3);
    r = Math.floor(r / 3);
  }
  return out;
}

export function edgeStateIndex(perm: number[], ori: number[]): number {
  let bits = 0;
  for (let i = 0; i < 6; i++) bits |= ori[i] << i;
  return permRank(perm) * 64 + bits;
}

export function edgeStateFromIndex(index: number): { perm: number[]; ori: number[] } {
  const perm = permFromRank(Math.floor(index / 64));
  const bits = index % 64;
  const ori = Array.from({ length: 6 }, (_, i) => (bits >> i) & 1);
  return { perm, ori };
}

/** 把四个尖角拧回正向所需的尖角转动（每个尖角至多一步） */
export function solveTipMoves(tips: number[]): PMove[] {
  const out: PMove[] = [];
  for (const f of P_FACES) {
    const t = tips[P_FACE_INDEX[f]];
    if (!t) continue;
    const ch = f.toLowerCase();
    if (mod3(t + CENTER_SHIFT[f].cw) === 0) out.push(ch);
    else out.push(`${ch}'`);
  }
  return out;
}

/** 距离表下标：中心 0..80 × 棱块 0..46079 */
export function rankPState(s: PState): number {
  return centerRank(s.centers) * EDGE_STATE_COUNT + edgeStateIndex(s.perm, s.ori);
}

/* ---------- 打乱 ---------- */

/** 随机打乱：整面转动 +（可选）随机尖角朝向，避免连续转同一面 */
export function generatePScramble(moveCount: number): PMove[] {
  const moves: PMove[] = [];
  let prevFace: PFace | null = null;
  for (let i = 0; i < moveCount; i++) {
    let face: PFace;
    do {
      face = P_FACES[Math.floor(Math.random() * P_FACES.length)];
    } while (face === prevFace);
    prevFace = face;
    moves.push(Math.random() < 0.5 ? face : `${face}'`);
  }
  for (const f of P_FACES) {
    const roll = Math.random();
    if (roll < 0.34) {
      moves.push(Math.random() < 0.5 ? f.toLowerCase() : `${f.toLowerCase()}'`);
    }
  }
  return moves;
}
