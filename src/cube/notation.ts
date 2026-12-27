export type Face = 'U' | 'D' | 'L' | 'R' | 'F' | 'B';
export type Suffix = '' | "'" | '2';
export type Move = `${Face}${Suffix}`;
/** 教程摆局面的内部转法，E2 为水平中层 180°，不开放给手动操作 */
export type SetupMove = Move | 'E2';

/**
 * 4 阶转动记法（字符串形式）：
 * - 外层：R / R' / R2
 * - 宽转（2 层一起）：Rw / Rw' / Rw2
 * - 三层宽转：3Rw / 3Rw' / 3Rw2
 * - 内层（靠该面一侧的中间层）：r / r' / r2
 */
export type Turn4 = string;
/** 通用转动：二阶 / 三阶的面转动，或 4 阶的层转动 */
export type AnyMove = Move | Turn4;

export const FACES: Face[] = ['U', 'D', 'L', 'R', 'F', 'B'];
export const SUFFIXES: Suffix[] = ['', "'", '2'];

export const FACE_LABEL: Record<Face, string> = {
  U: '上 U',
  D: '下 D',
  L: '左 L',
  R: '右 R',
  F: '前 F',
  B: '后 B',
};

const MOVE_RE = /([UDLRFB])(['2]?)/g;

export function parseMoves(input: string): Move[] {
  const moves: Move[] = [];
  for (const match of input.matchAll(MOVE_RE)) {
    const face = match[1] as Face;
    const suffix = (match[2] || '') as Suffix;
    moves.push(`${face}${suffix}` as Move);
  }
  return moves;
}

const SETUP_MOVE_RE = /([UDLRFB])(['2]?)|(E2)/g;

export function parseSetupMoves(input: string): SetupMove[] {
  const moves: SetupMove[] = [];
  for (const match of input.matchAll(SETUP_MOVE_RE)) {
    if (match[3]) moves.push('E2');
    else moves.push(`${match[1]}${match[2] || ''}` as Move);
  }
  return moves;
}

export function formatMoves(moves: readonly string[]): string {
  return moves.join(' ');
}

/** 通用逆操作：R → R'，R' → R，R2 → R2，Rw → Rw'，3Rw2 → 3Rw2 */
export function invertTurn(turn: string): string {
  if (turn.endsWith('2')) return turn;
  return turn.endsWith("'") ? turn.slice(0, -1) : `${turn}'`;
}

export function invertMove(move: Move): Move {
  return invertTurn(move) as Move;
}

export function invertSequence(moves: Move[]): Move[] {
  return [...moves].reverse().map(invertMove);
}

export function parseFace(move: Move): Face {
  return move[0] as Face;
}

export function parseSuffix(move: Move): Suffix {
  return move.slice(1) as Suffix;
}

const AXIS_GROUP: Record<Face, 'x' | 'y' | 'z'> = {
  R: 'x', L: 'x',
  U: 'y', D: 'y',
  F: 'z', B: 'z',
};

/** 各面位于坐标轴的正侧还是负侧 */
const SIDE_GROUP: Record<Face, 1 | -1> = {
  R: 1, L: -1,
  U: 1, D: -1,
  F: 1, B: -1,
};

export function generateScramble(length: number): Move[] {
  const moves: Move[] = [];
  let prevFace: Face | null = null;
  let prevAxis: 'x' | 'y' | 'z' | null = null;
  for (let i = 0; i < length; i++) {
    let face: Face;
    let tries = 0;
    do {
      face = FACES[Math.floor(Math.random() * FACES.length)];
      tries++;
    } while (
      tries < 20 &&
      (face === prevFace || (prevAxis !== null && AXIS_GROUP[face] === prevAxis && Math.random() < 0.7))
    );
    const suffix = SUFFIXES[Math.floor(Math.random() * SUFFIXES.length)];
    moves.push(`${face}${suffix}` as Move);
    prevFace = face;
    prevAxis = AXIS_GROUP[face];
  }
  return moves;
}

/* ---------- 4 阶：层转动解析 / 反推 / 打乱 ---------- */

export interface TurnSpec {
  axis: 'x' | 'y' | 'z';
  /** 该轴上一起转动的层坐标（4 阶：外层 ±1.5、内层 ±0.5） */
  layers: number[];
  /** 绕 +axis 的旋转角（弧度，带方向） */
  angle: number;
}

const TURN4_RE = /^(3)?([UDLRFBudlrfb])(w)?(['2]?)$/;

/**
 * 把 4 阶转动记法解析成「绕哪根轴、哪些层一起转、转多少度」。
 * 方向约定与三阶一致：正侧面（R/U/F）顺时针 = 绕 +轴负方向转 90°。
 */
export function parseTurn4(turn: string): TurnSpec {
  const m = TURN4_RE.exec(turn);
  if (!m) throw new Error(`无效的四阶转动：${turn}`);
  const [, three, rawFace, wide, suffix] = m;
  const upper = rawFace.toUpperCase() as Face;
  const inner = rawFace !== upper;
  const side = SIDE_GROUP[upper];
  const layers: number[] = [];
  if (three || wide) {
    // 宽转：外层 + 相邻内层（3Rw 再多带对面那一层内层）
    layers.push(side * 1.5, side * 0.5);
    if (three) layers.push(-side * 0.5);
  } else if (inner) {
    layers.push(side * 0.5);
  } else {
    layers.push(side * 1.5);
  }
  const dir = side === 1 ? -1 : 1;
  let angle = dir * (Math.PI / 2) * (suffix === "'" ? -1 : 1);
  if (suffix === '2') angle = dir * Math.PI;
  return { axis: AXIS_GROUP[upper], layers, angle };
}

/**
 * 由「轴 + 层坐标 + 绕 +轴正/负方向」反推 4 阶转动记法（鼠标拖拽用）。
 * wide=true 时把相邻的层也带上（外层↔内层成对，即 Rw / Lw 类宽转）。
 */
export function turn4FromLayer(axis: 'x' | 'y' | 'z', layer: number, angleSign: number, wide: boolean): Turn4 {
  const side: 1 | -1 = layer > 0 ? 1 : -1;
  const face = (Object.keys(AXIS_GROUP) as Face[]).find(
    (f) => AXIS_GROUP[f] === axis && SIDE_GROUP[f] === side,
  )!;
  const outer = Math.abs(layer) > 1;
  const dir = side === 1 ? -1 : 1;
  const base = wide ? `${face}w` : outer ? face : face.toLowerCase();
  return angleSign === dir ? base : `${base}'`;
}

export type LayerMode4 = 'outer' | 'wide2' | 'wide3' | 'inner';

/** 四阶层模式 → 转动记法（face 为大写面字母，mode 为层数模式） */
export function turn4Notation(face: Face, mode: LayerMode4, suffix: Suffix = ''): Turn4 {
  switch (mode) {
    case 'outer': return `${face}${suffix}`;
    case 'wide2': return `${face}w${suffix}`;
    case 'wide3': return `3${face}w${suffix}`;
    case 'inner': return `${face.toLowerCase()}${suffix}`;
  }
}

const FAMILIES4: LayerMode4[] = ['outer', 'wide2', 'wide3', 'inner'];

/** 4 阶打乱：外层 / 宽转 / 三层宽转 / 内层混着来，避免同面、少同轴连转 */
export function generateScramble4(length: number): Turn4[] {
  const moves: Turn4[] = [];
  let prevFace: Face | null = null;
  let prevAxis: 'x' | 'y' | 'z' | null = null;
  for (let i = 0; i < length; i++) {
    let face: Face;
    let tries = 0;
    do {
      face = FACES[Math.floor(Math.random() * FACES.length)];
      tries++;
    } while (
      tries < 20 &&
      (face === prevFace || (prevAxis !== null && AXIS_GROUP[face] === prevAxis && Math.random() < 0.75))
    );
    const mode = FAMILIES4[Math.floor(Math.random() * FAMILIES4.length)];
    const suffix = SUFFIXES[Math.floor(Math.random() * SUFFIXES.length)];
    moves.push(turn4Notation(face, mode, suffix));
    prevFace = face;
    prevAxis = AXIS_GROUP[face];
  }
  return moves;
}
