/**
 * 二阶魔方没有现成的专用求解库，这里把二阶局面「嵌入」成合法的三阶局面，
 * 复用已有的 Kociemba 求解器（@turnwise/cube-solver）求角块还原步骤：
 * - 三阶中心块与棱块先填成已复原（每面全填本色）；
 * - 二阶的 24 张贴纸填到三阶八个角的位置；
 * - 三阶要求「角块排列奇偶性 = 棱块排列奇偶性」，角块是奇排列时把两条顶层棱对调一下补奇偶；
 * - 求解器给出的步骤作用在二阶上即可还原全部角块（棱块本来就不存在）。
 */

const FACE_ORDER = 'URFDLB';

/** 8 个角位在 3x3 面贴串（U R F D L B，每面 9 格，0 基）里的三张贴纸下标与本色组合 */
const CORNERS: Array<{ idx: [number, number, number]; colors: string }> = [
  { idx: [0 * 9 + 8, 1 * 9 + 0, 2 * 9 + 2], colors: 'URF' }, // URF
  { idx: [0 * 9 + 6, 2 * 9 + 0, 4 * 9 + 2], colors: 'UFL' }, // UFL
  { idx: [0 * 9 + 0, 4 * 9 + 0, 5 * 9 + 2], colors: 'ULB' }, // ULB
  { idx: [0 * 9 + 2, 5 * 9 + 0, 1 * 9 + 2], colors: 'UBR' }, // UBR
  { idx: [3 * 9 + 2, 2 * 9 + 8, 1 * 9 + 6], colors: 'DFR' }, // DFR
  { idx: [3 * 9 + 0, 4 * 9 + 8, 2 * 9 + 6], colors: 'DLF' }, // DLF
  { idx: [3 * 9 + 6, 5 * 9 + 8, 4 * 9 + 6], colors: 'DBL' }, // DBL
  { idx: [3 * 9 + 8, 1 * 9 + 8, 5 * 9 + 6], colors: 'DRB' }, // DRB
];

function sortedColors(s: string): string {
  return s.split('').sort().join('');
}

/** 角块排列的奇偶性：0 偶、1 奇 */
function cornerParity(g: string[]): 0 | 1 {
  const home = CORNERS.map((c) => sortedColors(c.colors));
  const perm = CORNERS.map((c) => {
    const got = sortedColors(c.idx.map((i) => g[i]).join(''));
    const id = home.indexOf(got);
    if (id < 0) throw new Error('二阶局面无效：无法识别的角块');
    return id;
  });
  if (new Set(perm).size !== 8) throw new Error('二阶局面无效：角块重复');
  let inversions = 0;
  for (let i = 0; i < 8; i++) {
    for (let j = i + 1; j < 8; j++) {
      if (perm[i] > perm[j]) inversions++;
    }
  }
  return (inversions % 2) as 0 | 1;
}

/** 把 24 位二阶面贴串（U R F D L B，每面 2x2）转成合法的 54 位三阶面贴串 */
export function embed2x2As3x3(facelets: string): string {
  if (facelets.length !== 24) throw new Error('二阶面贴数据长度异常');
  const g: string[] = [];
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 9; i++) g.push(FACE_ORDER[f]);
  }
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        // 2x2 的四个角对应 3x3 每面的 0 / 2 / 6 / 8 号位
        g[f * 9 + r * 2 * 3 + c * 2] = facelets[f * 4 + r * 2 + c];
      }
    }
  }
  if (cornerParity(g) === 1) {
    // 对调 UR 与 UF 两条棱（U 色都在 U 面，方向合法），让棱块排列也变成奇排列
    const tmpU = g[0 * 9 + 5];
    g[0 * 9 + 5] = g[0 * 9 + 7];
    g[0 * 9 + 7] = tmpU;
    const tmpSide = g[1 * 9 + 1];
    g[1 * 9 + 1] = g[2 * 9 + 1];
    g[2 * 9 + 1] = tmpSide;
  }
  return g.join('');
}

/** 二阶是否已复原：六个面各自同色 */
export function is2x2Solved(facelets: string): boolean {
  if (facelets.length !== 24) return false;
  for (let f = 0; f < 6; f++) {
    const a = facelets[f * 4];
    for (let i = 1; i < 4; i++) {
      if (facelets[f * 4 + i] !== a) return false;
    }
  }
  return true;
}
