export type Face = 'U' | 'D' | 'L' | 'R' | 'F' | 'B';
export type Suffix = '' | "'" | '2';
export type Move = `${Face}${Suffix}`;
/** 教程摆局面的内部转法，E2 为水平中层 180°，不开放给手动操作 */
export type SetupMove = Move | 'E2';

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

export function formatMoves(moves: Move[]): string {
  return moves.join(' ');
}

export function invertMove(move: Move): Move {
  const face = move[0] as Face;
  const suffix = move.slice(1) as Suffix;
  const inv: Suffix = suffix === "'" ? '' : suffix === '' ? "'" : '2';
  return `${face}${inv}` as Move;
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
