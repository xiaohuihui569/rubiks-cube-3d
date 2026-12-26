import type { HighlightRule } from '../cube/Cube3D';
import type { Face } from '../cube/notation';

export interface TutorialStep {
  title: string;
  /** 起始局面还差什么（绿色边框标出的就是这些块） */
  pendingTip: string;
  /** 起始局面高亮规则 */
  pendingHighlight: HighlightRule;
  desc: string;
  /** 静态摆出的起始局面 */
  setup: string;
  formula: string;
  tip: string;
  /** 演示完成后镜头聚焦的目标面；null 表示回到默认视角 */
  resultFace: Face | null;
  /** 演示完成后高亮完整成果（含中心块） */
  resultHighlight: HighlightRule;
  resultTitle: string;
  resultDesc: string;
}

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: '1. 底层白十字',
    pendingTip: '底面已有 3 条白棱和白色中心，只差最后 1 条白棱（绿色边框的那块，就在顶面前方）',
    pendingHighlight: 'pending-white-edge',
    desc: '这一步只差最后一块白棱：让白色朝上、侧面颜色对准同色中心，再把这一面转 180°（演示转 F2）。已经落好的 3 条白棱不会被转乱。',
    setup: "F U F' U' U F U' F' B U B' U' U R U' R' U F U' F' R U R' U' U L U' L' U R U' R' L U L' U' F2",
    formula: 'F2',
    tip: '自己练时：缺哪条白棱，就把它转到顶层对准同色中心，再转那一面 180°。',
    resultFace: 'D',
    resultHighlight: 'bottom-cross',
    resultTitle: '底层白十字成形',
    resultDesc: '高亮的就是完整白十字：白色中心块 + 4 条白棱，5 格连成十字',
  },
  {
    title: '2. 底层四个角',
    pendingTip: '底层白十字已完成，4 个白角已有 3 个归位，只差最后 1 个白角（绿色边框的那块）',
    pendingHighlight: 'pending-white-corner',
    desc: '把高亮的白角放到它目标位置的正上方，重复「上勾下回」R U R\' U\'，直到白色朝下、角块归位；演示里对同一个角连做 3 遍。',
    setup: "U2 B U B' U' R U R' U' R U R' U' B U B' U' R U R' U'",
    formula: "R U R' U' R U R' U' R U R' U'",
    tip: '做 1 遍或 3 遍都能归位，白面朝下就停，别继续转到把角块转出去。',
    resultFace: 'D',
    resultHighlight: 'bottom-face',
    resultTitle: '底层整面变白',
    resultDesc: '底面 9 格全白：白色中心 + 4 条白棱 + 4 个白角，底层完整',
  },
  {
    title: '3. 中层四个棱',
    pendingTip: '底层已全部完成，中层 4 个棱已有 3 个归位，只差最后 1 个棱（绿色边框的那块，还在顶层）',
    pendingHighlight: 'pending-middle-edge',
    desc: '看高亮棱块侧面的颜色，转动顶层让它对准同色中心，再用右手插入公式 U R U\' R\' U\' F\' U F 把它塞进目标槽位。',
    setup: "R U2 R' U' R U' R' U' R U2 R' U' R U' R' F' U' F U R U R' U'",
    formula: "U R U' R' U' F' U F",
    tip: '目标槽位在左边时用镜像公式：U L\' U\' L U F U\' F\'。',
    resultFace: 'F',
    resultHighlight: 'middle-edges',
    resultTitle: '中层四棱归位',
    resultDesc: '中层 4 个棱块全部插入到位（高亮 4 个棱的 8 张侧面贴纸），前两层完成',
  },
  {
    title: '4. 顶层黄十字',
    pendingTip: '前两层已完成，顶面黄色中心 + 2 条黄棱朝上排成「一字」，还差 2 条黄棱没翻上来（紫色边框）',
    pendingHighlight: 'pending-yellow-edges',
    desc: '把「一字」横着放，做公式 F R U R\' U\' F\'，把剩下的 2 条黄棱翻到顶面，和黄色中心连成十字。',
    setup: "R U R' U R U2 R U R U R' U' R' U' R' U R' U' F U R U' R' F'",
    formula: "F R U R' U' F'",
    tip: '「L 形」把拐角放左后方做同一个公式；只有一个黄点时，先做一次变成 L 形再做。',
    resultFace: 'U',
    resultHighlight: 'top-cross',
    resultTitle: '顶层黄十字成形',
    resultDesc: '高亮的就是完整黄十字：黄色中心块 + 4 条黄棱，5 格连成十字；四个黄角下一步再翻',
  },
  {
    title: '5. 顶面全黄',
    pendingTip: '黄十字已完成，顶面已有 1 个黄角朝上（鱼头），只差最后 3 个黄角翻正（紫色边框）',
    pendingHighlight: 'pending-yellow-corners',
    desc: '把唯一朝上的黄角放在右前上方，做「小鱼」公式 R U R\' U R U2 R\'，3 个黄角翻正后顶面就全黄了。',
    setup: "R' F R' B2 R F' R' B2 R2 U R U' R U R U R U' R' U' R' U' R U R U R U' R' U' R' U2 R' U' R U' R'",
    formula: "R U R' U R U2 R'",
    tip: '角块朝向是 1 个黄角朝上（小鱼）时直接按演示做；其他朝向先做一遍并转动顶层，凑成只有一个黄角朝上再继续。',
    resultFace: 'U',
    resultHighlight: 'top-face',
    resultTitle: '顶面全部变黄',
    resultDesc: '顶面 9 格全黄（黄色中心 + 4 黄棱 + 4 黄角），接下来只差角块和棱块的位置',
  },
  {
    title: '6. 顶层角块归位',
    pendingTip: '顶面已全黄，四个角里只有 1 个位置正确，剩下 3 个角要轮换（紫色边框＝既缺位又占错的角块）',
    pendingHighlight: 'pending-top-corners',
    desc: '用换角公式 R\' F R\' B2 R F\' R\' B2 R2 把 3 个错位的黄角轮换到正确位置，四个角的侧面颜色就能对上同色中心。',
    setup: "R U R' U R U2 R' U' R2 U R U R' U' R' U' R' U R' U R U2 R' U' R U' R B2 R F R' B2 R F' R",
    formula: "R' F R' B2 R F' R' B2 R2",
    tip: '先找已经对齐的那 1 个角，它不动，公式一次调整另外 3 个角的位置。',
    resultFace: 'U',
    resultHighlight: 'top-corners',
    resultTitle: '顶层四角归位',
    resultDesc: '高亮 4 个黄角整块（12 张贴纸），全部对上同色中心；只剩顶层 4 条棱',
  },
  {
    title: '7. 顶层棱块归位',
    pendingTip: '四个角已归位、顶面全黄，顶层 4 条棱已有 1 条归位，只差最后 3 条棱轮换（紫色边框＝既缺位又占错的棱块）',
    pendingHighlight: 'pending-top-edges',
    desc: '用换棱公式 R U\' R U R U R U\' R\' U\' R2 把 3 条错位的棱轮换到正确位置，整颗魔方就复原啦。',
    setup: "R2 U R U R' U' R' U' R' U R'",
    formula: "R U' R U R U R U' R' U' R2",
    tip: '已经归位的那条棱放在后面做参考，公式一次把另外 3 条棱轮换到位。',
    resultFace: null,
    resultHighlight: 'top-edges',
    resultTitle: '整颗魔方复原完成',
    resultDesc: '6 个面全部对齐，顶层 4 条棱整块（8 张贴纸）的侧面颜色也都对上中心，层先法走完啦',
  },
];

const NOTATION_LEGEND: Array<[string, string]> = [
  ['U / D', '上层 / 下层'],
  ['L / R', '左面 / 右面'],
  ['F / B', '前面 / 后面'],
  ["字母后加 '", '逆时针转 90°'],
  ['字母后加 2', '转 180°'],
];

export class TutorialPanel {
  constructor(private root: HTMLElement, private onDemo: (step: TutorialStep) => void) {
    this.render();
  }

  private render(): void {
    const legend = NOTATION_LEGEND.map(
      ([k, v]) => `<span class="legend-item"><code>${k}</code> ${v}</span>`,
    ).join('');
    const cards = TUTORIAL_STEPS.map((s, i) => `
      <article class="tut-card">
        <div class="tut-head"><h3>${s.title}</h3><button class="btn btn-small btn-demo" data-demo="${i}">▶ 演示手法</button></div>
        <p class="tut-situation">本步还差：${s.pendingTip}</p>
        <p>${s.desc}</p>
        <div class="formula-box"><code>${s.formula}</code></div>
        <p class="tut-result">做完结果：${s.resultTitle} — ${s.resultDesc}</p>
        <p class="tut-tip">小提示：${s.tip}</p>
      </article>
    `).join('');
    this.root.innerHTML = `
      <div class="modal-head">
        <h2>公式教程 · 层先法</h2>
        <button class="icon-btn" data-close="tutorial" title="关闭">✕</button>
      </div>
      <div class="tutorial-body">
        <div class="legend">${legend}</div>
        <p class="tut-note">每一步都把魔方摆成「只差最后一块（或最后一步）」的局面：进入演示先停在初始状态并聚焦目标成果面（约 3 秒后自动开始，点「▶ 立即开始」可提前）——蓝框＝已经成型的部分，红框＝还空着的位置，绿框＝缺的那块色块现在在哪，紫框＝缺位和错块重合在同一块（边框不遮挡原色，穿透可见；被标记的面会提亮）；随后慢速转公式把它拼好，再蓝框高亮完整成果（十字包含中心块）。控制条一直保留，可暂停、上一步、下一步、回到起点反复看。</p>
        ${cards}
      </div>
    `;
    this.root.querySelectorAll<HTMLButtonElement>('[data-demo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.demo);
        this.onDemo(TUTORIAL_STEPS[idx]);
      });
    });
  }
}
