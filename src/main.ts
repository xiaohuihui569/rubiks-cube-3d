import { AudioEngine } from './audio/AudioEngine';
import { Cube3D, type HighlightRule } from './cube/Cube3D';
import { SolverClient } from './cube/SolverClient';
import {
  FACES, FACE_LABEL, formatMoves, invertMove, invertSequence, parseMoves, parseSetupMoves,
  turn4Notation, type Face, type LayerMode4, type Move, type SetupMove, type Suffix,
} from './cube/notation';
import { CubeGame } from './game/CubeGame';
import { PyramidGame } from './game/PyramidGame';
import { PyraminxSolverClient } from './cube/PyraminxSolverClient';
import { P_FACES, type PFace } from './cube/pyraminxLogic';
import { loadSettings, SettingsPanel, type GameSettings } from './ui/Settings';
import { TutorialPanel, type TutorialStep } from './ui/Tutorial';
import { $, fmtTime, setButtonsEnabled, toast } from './ui/dom';

const audio = new AudioEngine();
const solver = new SolverClient();
/** 三角魔方求解器：独立 Worker + 预计算最优解距离表 */
const pyraminxTableUrl = new URL('pyraminx-dist.bin', document.baseURI).href;
const pSolver = new PyraminxSolverClient(pyraminxTableUrl);
let settings: GameSettings = loadSettings();

/** 当前模式：三阶 / 二阶 / 三角（Pyraminx）/ 四阶 */
type ModeId = '3' | '2' | 'p' | '4';
let activeMode: ModeId = '3';
/** 四阶当前选择的层数模式：决定面按钮 / 拖动默认转几层 */
let layerMode4: LayerMode4 = 'outer';
/** 教程演示用独立魔方：和玩家当前的魔方完全隔离，怎么看演示都不动主魔方 */
let demoCube: Cube3D | null = null;
/** 进入教程演示前暂存玩家三阶的计时，退出演示后接着算（演示期间不计时） */
let timerPaused: { start: number | null; end: number | null; at: number } | null = null;

const FACE_HINT: Record<Face, string> = {
  U: 'U（上层）', D: 'D（下层）', L: 'L（左面）',
  R: 'R（右面）', F: 'F（前面）', B: 'B（后面）',
};

interface DemoState {
  title: string;
  pendingTip: string;
  pendingHighlight: HighlightRule;
  setup: SetupMove[];
  moves: Move[];
  index: number;
  playing: boolean;
  pausePending: boolean;
  focus: boolean;
  busy: boolean;
  /** 镜头聚焦的目标面：应聚焦预期色块要达到的位置（成果面），不是转动面 */
  focusFace: Face;
  resultFace: Face | null;
  resultHighlight: HighlightRule;
  resultTitle: string;
  resultDesc: string;
  resultFocused: boolean;
  token: number;
}
let demo: DemoState | null = null;
let demoToken = 0;
let demoLoop = 0;
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/* ---------- 最佳成绩（按模式分别保存） ---------- */

const RECORD_KEY = 'rubik-records-v1';
interface RecordEntry { time: number; moves: number }
type RecordBook = Partial<Record<ModeId, RecordEntry>>;

function loadRecords(): RecordBook {
  try {
    const raw = localStorage.getItem(RECORD_KEY);
    return raw ? (JSON.parse(raw) as RecordBook) : {};
  } catch {
    return {};
  }
}

function renderRecords(): void {
  const book = loadRecords();
  for (const mode of ['3', '2', 'p', '4'] as const) {
    const el = document.getElementById(`record-${mode}`);
    if (!el) continue;
    const rec = book[mode];
    el.textContent = rec
      ? `最佳成绩 ${fmtTime(rec.time)} · ${rec.moves} 步`
      : '暂无最佳成绩，去创造第一个吧';
  }
}

function saveRecord(mode: ModeId, timeMs: number, moves: number): void {
  const book = loadRecords();
  const key: ModeId = mode;
  const cur = book[key];
  if (!cur || timeMs < cur.time) {
    book[key] = { time: timeMs, moves };
    try {
      localStorage.setItem(RECORD_KEY, JSON.stringify(book));
    } catch { /* ignore quota errors */ }
  }
  renderRecords();
}

/* ---------- 三阶 / 二阶 / 三角 对局实例 ---------- */

const game3 = new CubeGame({
  order: 3,
  host: $('canvas-host-3'),
  audio,
  solver,
  getSettings: () => settings,
  isActive: () => activeMode === '3' && document.body.dataset.view === 'game',
  onRecord: (time, moves) => saveRecord('3', time, moves),
  demoStatus: () => {
    if (!demo) return '演示中';
    if (demo.index >= demo.moves.length) return '演示完成';
    if (demo.playing || demo.busy) return '演示中';
    return demo.index === 0 ? '待开始' : '已暂停';
  },
});

const game2 = new CubeGame({
  order: 2,
  host: $('canvas-host-2'),
  audio,
  solver,
  getSettings: () => settings,
  isActive: () => activeMode === '2' && document.body.dataset.view === 'game',
  onRecord: (time, moves) => saveRecord('2', time, moves),
});

const gameP = new PyramidGame({
  host: $('canvas-host-p'),
  audio,
  solver: pSolver,
  getSettings: () => settings,
  isActive: () => activeMode === 'p' && document.body.dataset.view === 'game',
  onRecord: (time, moves) => saveRecord('p', time, moves),
});

const game4 = new CubeGame({
  order: 4,
  host: $('canvas-host-4'),
  audio,
  solver,
  getSettings: () => settings,
  isActive: () => activeMode === '4' && document.body.dataset.view === 'game',
  onRecord: (time, moves) => saveRecord('4', time, moves),
});

type AnyGame = CubeGame | PyramidGame;
const gameByMode: Record<ModeId, AnyGame> = { '3': game3, '2': game2, p: gameP, '4': game4 };
const activeGame = (): AnyGame => gameByMode[activeMode];
/** 统一调用手动转动：按当前模式分发给对应类型 */
function callManualMove(move: string): void {
  void activeGame().onManualMove(move);
}

function applySettings(s: GameSettings): void {
  settings = s;
  document.body.dataset.theme = s.theme;
  for (const g of [game3, game2, gameP, game4]) {
    g.cube.setSpeed(s.speed);
    g.cube.setAutoRotate(s.autoRotate);
  }
  demoCube?.setSpeed(s.speed);
  audio.applySettings(s);
}

function unlockAudioOnce(): void {
  audio.unlock();
  window.removeEventListener('pointerdown', unlockAudioOnce);
  window.removeEventListener('keydown', unlockAudioOnce);
}
window.addEventListener('pointerdown', unlockAudioOnce);
window.addEventListener('keydown', unlockAudioOnce);

/* ---------- 主界面 / 游戏界面切换 ---------- */

const MODE_META: Record<ModeId, { icon: string; title: string; subtitle: string }> = {
  '3': {
    icon: '3³',
    title: '三阶魔方',
    subtitle: '右键拖拽转视角 · 左键在魔方上滑动拧层',
  },
  '2': {
    icon: '2²',
    title: '二阶魔方',
    subtitle: '6 面 24 块 · 右键拖拽转视角 · 左键在魔方上滑动拧层',
  },
  p: {
    icon: '△',
    title: '三角魔方',
    subtitle: '左键拖贴纸转魔方 · 拖空白处或右键转视角 · 滚轮缩放',
  },
  '4': {
    icon: '4⁴',
    title: '四阶魔方',
    subtitle: '选层数后点面转动 / 左键拖拽拧层，按住 Shift 拖 = 宽转两层',
  },
};

function applyViewClass(): void {
  $('canvas-host-3').classList.toggle('active', activeMode === '3');
  $('canvas-host-2').classList.toggle('active', activeMode === '2');
  $('canvas-host-p').classList.toggle('active', activeMode === 'p');
  $('canvas-host-4').classList.toggle('active', activeMode === '4');
  const meta = MODE_META[activeMode];
  $('brand-icon').textContent = meta.icon;
  $('game-title').textContent = meta.title;
  $('game-subtitle').textContent = meta.subtitle;
  const tut = $('btn-tutorial');
  tut.style.display = activeMode === '3' ? '' : 'none';
  $('btn-solve').style.display = activeMode === '4' ? 'none' : '';
  $('layer-bar').classList.toggle('hidden', activeMode !== '4');
  const hint = $('pad-hint');
  if (hint) {
    hint.textContent = activeMode === 'p'
      ? '按住贴纸拖动 · 也可点按钮或按键'
      : activeMode === '4'
        ? '先选转几层 · 拖拽默认拧单层，Shift 拖宽转'
        : '左键滑魔方 · 按键备用';
  }
}

function showHome(): void {
  if (demo) stopDemo(true);
  closeModals();
  audio.playClick();
  $('toast').classList.remove('show');
  document.body.dataset.view = 'home';
  renderRecords();
}

function startMode(mode: ModeId): void {
  if (demo) stopDemo(true);
  closeModals();
  audio.playClick();
  activeMode = mode;
  document.body.dataset.view = 'game';
  applyViewClass();
  buildMovePad(mode);
  // 界面显示出来之后再适配一次画布尺寸
  const g = activeGame();
  g.cube.resize();
  g.updateHud();
  setButtonsEnabled(g.mode === 'idle');
}

function buildMovePad(mode: ModeId): void {
  const pad = $('move-pad');
  pad.innerHTML = '';
  pad.classList.toggle('p-pad', mode === 'p');
  if (mode === '4') {
    buildLayerBar();
    const modes: Array<[LayerMode4, string, string]> = [
      ['outer', '1 层', '外层（R / U / F 等），单层转'],
      ['wide2', '2 层', '宽转：外层 + 相邻内层一起转（Rw / Uw 等）'],
      ['wide3', '3 层', '三层一起转（3Rw / 3Uw 等）'],
      ['inner', '内层', '只转靠这一面的中间层（r / u / f 等）'],
    ];
    const cur = modes.find(([m]) => m === layerMode4)!;
    const curSuffix = (f: Face) => turn4Notation(f, layerMode4);
    for (const face of FACES) {
      const variants: Array<[Suffix, string]> = [
        ['', '顺时针'],
        ["'", '逆时针'],
        ['2', '180°'],
      ];
      for (const [suffix, label] of variants) {
        const move = `${curSuffix(face)}${suffix}`;
        const btn = document.createElement('button');
        btn.className = 'move-btn';
        btn.innerHTML = `${move}<small>${label}</small>`;
        btn.title = `四阶 ${cur[2]}：${FACE_LABEL[face]} ${label}（${move}）`;
        btn.addEventListener('click', () => callManualMove(move));
        pad.appendChild(btn);
      }
    }
    return;
  }
  if (mode === 'p') {
    // 三角魔方：整角 / 角尖都只能顺/逆时针转 120°
    for (const face of P_FACES) {
      const variants: Array<[string, string]> = [
        [face, '整角顺'],
        [`${face}'`, '整角逆'],
      ];
      for (const [move, label] of variants) {
        const btn = document.createElement('button');
        btn.className = 'move-btn';
        btn.innerHTML = `${move}<small>${label}</small>`;
        btn.title = `绕 ${face} 顶点整角${label === '整角顺' ? '顺时针' : '逆时针'}转 120°，角尖、轴心块和 3 个棱块一起转（快捷键 ${face}${label === '整角顺' ? '' : '，Shift+' + face}）`;
        btn.addEventListener('click', () => callManualMove(move));
        pad.appendChild(btn);
      }
    }
    const tipPos: Record<PFace, string> = { U: '底角', L: '右后角', R: '左后角', B: '前顶角' };
    P_FACES.forEach((face, idx) => {
      const lower = face.toLowerCase();
      const variants: Array<[string, string, string]> = [
        [lower, '尖角顺', ''],
        [`${lower}'`, '尖角逆', ' + Shift'],
      ];
      for (const [move, label, keySuffix] of variants) {
        const btn = document.createElement('button');
        btn.className = 'move-btn p-tip';
        btn.innerHTML = `${move}<small>${label}</small>`;
        btn.title = `${tipPos[face]}尖角（${face} 轴）${label === '尖角顺' ? '顺时针' : '逆时针'} 120°（快捷键 ${idx + 1}${keySuffix}）`;
        btn.addEventListener('click', () => callManualMove(move));
        pad.appendChild(btn);
      }
    });
    return;
  }
  for (const face of FACES) {
    const variants: Array<[Move, string]> = [
      [`${face}`, '顺时针'],
      [`${face}'`, '逆时针'],
      [`${face}2`, '180°'],
    ];
    for (const [move, label] of variants) {
      const btn = document.createElement('button');
      btn.className = 'move-btn';
      btn.innerHTML = `${move}<small>${label}</small>`;
      btn.title = `${FACE_LABEL[face]} ${label}（快捷键 ${move}）`;
      btn.addEventListener('click', () => callManualMove(move));
      pad.appendChild(btn);
    }
  }
}

/** 四阶层数选择条：切一次，面按钮和键盘就按「1 层 / 2 层 / 3 层 / 内层」的模式转 */
const LAYER_MODES: Array<{ id: LayerMode4; label: string; desc: string }> = [
  { id: 'outer', label: '1 层', desc: '外层单层（R / U / F 等）' },
  { id: 'wide2', label: '2 层', desc: '外两层宽转（Rw / Uw 等）' },
  { id: 'wide3', label: '3 层', desc: '外三层一起转（3Rw / 3Uw 等）' },
  { id: 'inner', label: '内层', desc: '只转靠该面的中间层（r / u / f 等）' },
];

function buildLayerBar(): void {
  const bar = $('layer-bar');
  bar.innerHTML = '';
  for (const m of LAYER_MODES) {
    const btn = document.createElement('button');
    btn.className = `layer-btn${m.id === layerMode4 ? ' active' : ''}`;
    btn.textContent = m.label;
    btn.title = `四阶：${m.desc}`;
    btn.dataset.layer = m.id;
    btn.addEventListener('click', () => {
      if (layerMode4 === m.id) return;
      layerMode4 = m.id;
      audio.playClick();
      buildMovePad('4');
      toast(`四阶已切换为 ${m.label}：${m.desc}`, 1800);
    });
    bar.appendChild(btn);
  }
}

/* ---------- 公式教程演示（仅三阶） ---------- */

function ensureDemoCube(): Cube3D {
  $('stage').classList.add('demo-on');
  if (!demoCube) {
    demoCube = new Cube3D($('demo-layer'), { order: 3 });
    demoCube.setAutoRotate(false);
  }
  demoCube.setSpeed(settings.speed);
  demoCube.resize();
  return demoCube;
}

function renderDemoBar(): void {
  const d = demo;
  if (!d) return;
  const finished = d.index >= d.moves.length;
  const initial = d.index === 0 && !d.playing && !d.busy;
  const currentFace = finished ? null : FACE_HINT[d.moves[d.index][0] as Face];
  $('demo-bar').classList.toggle('result', finished);
  $('demo-title').textContent = finished
    ? `✅ ${d.resultTitle}`
    : initial
      ? `${d.title} · 初始状态（约 3 秒后自动开始）`
      : `${d.title} · 第 ${d.index + 1} / ${d.moves.length} 步 · 转 ${currentFace}${d.playing ? '' : '（已暂停）'}`;
  $('demo-situation').textContent = finished
    ? `结果：${d.resultDesc}`
    : `还差：${d.pendingTip}`;
  $('demo-formula').innerHTML = d.moves
    .map((m, i) => `<span class="${i < d.index ? 'done' : i === d.index ? 'current' : ''}">${m}</span>`)
    .join('');
  $('demo-toggle').textContent = d.pausePending
    ? '⏸ 暂停中…'
    : d.playing ? '⏸ 暂停' : finished ? '↺ 重播' : initial ? '▶ 立即开始' : '▶ 继续';
  ($('demo-prev') as HTMLButtonElement).disabled = d.busy || d.index === 0;
  ($('demo-step') as HTMLButtonElement).disabled = d.busy || finished;
  ($('demo-toggle') as HTMLButtonElement).disabled = false;
  // 演示中：初始局面显示 蓝=已成型 / 红=缺的空位 / 绿=缺的色块现在的位置；转动时绿色跟着目标块走；完成后显示完整成果
  const dc = demoCube;
  if (!dc) return;
  $('demo-legend').classList.toggle('hidden', !initial || finished);
  if (finished) {
    dc.highlightRule(d.resultHighlight);
  } else if (initial) {
    dc.applyInitialMarks();
  } else {
    dc.applyPinnedHighlight();
  }
  if (finished && d.focus && !d.resultFocused) {
    d.resultFocused = true;
    if (d.resultFace) {
      void dc.focusFace(d.resultFace, () => !demo || demo.token !== d.token);
    } else {
      dc.resetView();
    }
  }
  if (!finished) d.resultFocused = false;
}

/** 执行一步转动：delta=1 前进，delta=-1 倒退（转回逆操作） */
async function runStep(delta: 1 | -1, token: number): Promise<boolean> {
  const d = demo;
  if (!d || d.token !== token || d.busy) return false;
  const target = d.index + delta;
  if (target < 0 || target > d.moves.length) return false;
  d.busy = true;
  renderDemoBar();
  const dc = demoCube!;
  try {
    if (d.focus) {
      // 始终聚焦目标色块要去到的成果面，而不是当前转动的面
      await dc.focusFace(d.focusFace, () => !demo || demo.token !== token);
      if (!demo || demo.token !== token) return false;
    }
    const move = delta === 1 ? d.moves[target - 1] : invertMove(d.moves[target]);
    await sleep(220);
    if (!demo || demo.token !== token) return false;
    audio.playTurn();
    await dc.turn(move, { slow: true });
    if (!demo || demo.token !== token) return false;
    d.index = target;
    renderDemoBar();
    return true;
  } finally {
    if (demo && demo.token === token) {
      d.busy = false;
      d.pausePending = false;
      renderDemoBar();
    }
  }
}

async function runDemo(token: number): Promise<void> {
  const loop = ++demoLoop;
  while (demo && demo.token === token && loop === demoLoop && demo.index < demo.moves.length) {
    if (!demo.playing) {
      await sleep(80);
      continue;
    }
    const ok = await runStep(1, token);
    if (!ok || loop !== demoLoop || !demo || demo.token !== token) return;
    if (demo.playing && demo.index < demo.moves.length) await sleep(260);
  }
  if (demo && demo.token === token && loop === demoLoop) {
    demo.playing = false;
    renderDemoBar();
    toast(`✅ 结果：${demo.resultTitle}`, 3000);
  }
}

/** 初始状态至少停留展示的时长（含镜头转到目标面之后） */
const INITIAL_HOLD_MS = 3500;

/** 初始局面：先聚焦到目标成果面，停留 3 秒以上再自动开始；期间点「立即开始」可提前 */
async function holdThenPlay(token: number): Promise<void> {
  if (!demo || demo.token !== token) return;
  if (demo.focus) {
    await demoCube!.focusFace(demo.focusFace, () => !demo || demo.token !== token);
  }
  if (!demo || demo.token !== token || demo.playing || demo.busy || demo.index !== 0) return;
  const start = performance.now();
  while (performance.now() - start < INITIAL_HOLD_MS) {
    await sleep(50);
    if (!demo || demo.token !== token || demo.playing || demo.busy || demo.index !== 0) return;
  }
  if (demo && demo.token === token && demo.index === 0 && !demo.playing && !demo.busy) {
    demo.playing = true;
    renderDemoBar();
    void runDemo(token);
  }
}

function cleanupDemoUI(msg: string): void {
  demo = null;
  demoCube?.clearHighlight();
  $('stage').classList.remove('demo-on');
  game3.mode = 'idle';
  setButtonsEnabled(true);
  $('demo-bar').classList.add('hidden');
  $('btn-reset-view').style.display = '';
  // 恢复玩家三阶的计时（把看演示的时间扣掉）
  if (timerPaused) {
    game3.timerStart = timerPaused.start;
    game3.timerEnd = timerPaused.end;
    if (game3.timerStart !== null && game3.timerEnd === null) {
      game3.timerStart += performance.now() - timerPaused.at;
    }
    timerPaused = null;
  }
  if (msg) toast(msg);
  game3.updateHud();
}

function stopDemo(silent = false): void {
  if (!demo) return;
  demoLoop++;
  demoToken++;
  cleanupDemoUI(silent ? '' : '已结束演示');
}

function replayDemo(autoPlay: boolean): void {
  const d = demo;
  if (!d || d.busy || !demoCube) return;
  demoLoop++;
  d.token = ++demoToken;
  d.index = 0;
  // 交给 holdThenPlay 在 3.5 秒初始展示后自动开播，不能先置 playing=true
  d.playing = false;
  d.resultFocused = false;
  demoCube.resetView();
  demoCube.reset();
  demoCube.applyInstant(d.setup);
  demoCube.captureInitialMarks(d.pendingHighlight, d.resultHighlight);
  renderDemoBar();
  game3.updateHud();
  if (autoPlay) void holdThenPlay(d.token);
  else if (d.focus) void demoCube.focusFace(d.focusFace, () => !demo || demo.token !== d.token);
}

async function startDemo(step: TutorialStep): Promise<void> {
  if (game3.cube.isBusy || game3.mode === 'scrambling' || game3.mode === 'solving') {
    toast('等当前这一步转完再看演示哦');
    return;
  }
  if (activeMode !== '3' || document.body.dataset.view !== 'game') {
    // 教程入口只在三阶游戏界面里，这里兜底切回三阶
    activeMode = '3';
    document.body.dataset.view = 'game';
    applyViewClass();
    buildMovePad('3');
    game3.cube.resize();
  }
  if (demo) stopDemo(true);
  const setup = parseSetupMoves(step.setup);
  const moves = parseMoves(step.formula);
  if (!moves.length) return;
  closeModals();
  $('toast').classList.remove('show');
  audio.playClick();
  const token = ++demoToken;
  const dc = ensureDemoCube();
  demo = {
    title: step.title,
    pendingTip: step.pendingTip,
    pendingHighlight: step.pendingHighlight,
    setup,
    moves,
    index: 0,
    playing: false,
    pausePending: false,
    focus: ($('demo-focus') as HTMLInputElement).checked,
    busy: false,
    focusFace: step.resultFace ?? 'U',
    resultFace: step.resultFace,
    resultHighlight: step.resultHighlight,
    resultTitle: step.resultTitle,
    resultDesc: step.resultDesc,
    resultFocused: false,
    token,
  };
  game3.mode = 'demo';
  // 演示期间暂停玩家三阶计时，玩家当前魔方、步数、记录、状态全部原样保留
  timerPaused = { start: game3.timerStart, end: game3.timerEnd, at: performance.now() };
  if (game3.timerStart !== null && game3.timerEnd === null) {
    game3.timerStart = null;
    game3.timerEnd = null;
  }
  setButtonsEnabled(false);
  $('btn-reset-view').style.display = 'none';
  dc.resetView();
  dc.reset();
  dc.applyInstant(setup);
  dc.captureInitialMarks(step.pendingHighlight, step.resultHighlight);
  $('demo-bar').classList.remove('hidden');
  renderDemoBar();
  game3.updateHud();
  // 先展示初始局面并聚焦目标面，停留 3.5 秒后自动开始演示
  void holdThenPlay(token);
}

/* ---------- 弹窗与事件 ---------- */

function openModal(id: string): void {
  $(`${id}-modal`).classList.remove('hidden');
}
function closeModals(): void {
  $('settings-modal').classList.add('hidden');
  $('tutorial-modal').classList.add('hidden');
}

$('btn-home').addEventListener('click', showHome);
$('home-settings').addEventListener('click', () => { audio.playClick(); openModal('settings'); });
document.querySelectorAll<HTMLElement>('.mode-card').forEach((card) => {
  const mode = card.dataset.mode as ModeId;
  const enter = () => startMode(mode);
  card.addEventListener('click', enter);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      enter();
    }
  });
});

$('btn-scramble').addEventListener('click', () => void activeGame().scramble());
$('btn-solve').addEventListener('click', () => void activeGame().solve());
$('btn-reset').addEventListener('click', () => activeGame().reset());
$('btn-undo').addEventListener('click', () => void activeGame().undo());
$('btn-settings').addEventListener('click', () => { audio.playClick(); openModal('settings'); });
$('btn-tutorial').addEventListener('click', () => { audio.playClick(); openModal('tutorial'); });
$('btn-reset-view').addEventListener('click', () => { audio.playClick(); activeGame().cube.resetView(); });
$('demo-prev').addEventListener('click', () => {
  const d = demo;
  if (!d || d.busy || d.index === 0) return;
  d.playing = false;
  void runStep(-1, d.token);
});
$('demo-step').addEventListener('click', () => {
  const d = demo;
  if (!d || d.busy || d.index >= d.moves.length) return;
  d.playing = false;
  void runStep(1, d.token);
});
$('demo-toggle').addEventListener('click', () => {
  const d = demo;
  if (!d) return;
  if (d.index >= d.moves.length) { replayDemo(true); return; }
  if (d.playing) {
    d.playing = false;
    d.pausePending = d.busy;
  } else {
    d.playing = true;
    d.pausePending = false;
    if (!d.busy) void runDemo(d.token);
  }
  renderDemoBar();
});
$('demo-replay').addEventListener('click', () => replayDemo(false));
$('demo-close').addEventListener('click', () => stopDemo());
$('demo-focus').addEventListener('change', (e) => {
  if (demo) demo.focus = (e.target as HTMLInputElement).checked;
});

document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('[data-close]')) closeModals();
});
['settings-modal', 'tutorial-modal'].forEach((id) => {
  $(id).addEventListener('click', (e) => {
    if (e.target === $(id)) closeModals();
  });
});

window.addEventListener('keydown', (e) => {
  if (!$('settings-modal').classList.contains('hidden') || !$('tutorial-modal').classList.contains('hidden')) {
    if (e.key === 'Escape') closeModals();
    return;
  }
  if (document.body.dataset.view === 'home') {
    if (e.key === '3' || e.key === '2' || e.key === '4') startMode(e.key as ModeId);
    else if (e.key.toLowerCase() === 'p') startMode('p');
    return;
  }
  if (e.key === 'Escape' && demo) { stopDemo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    void activeGame().undo();
    return;
  }
  if (e.ctrlKey || e.metaKey) return;
  if (activeMode === 'p') {
    const face = e.key.toUpperCase();
    if (P_FACES.includes(face as PFace)) {
      e.preventDefault();
      callManualMove(e.shiftKey ? `${face}'` : face);
      return;
    }
    const digit = /^Digit([1-4])$/.exec(e.code);
    if (digit) {
      e.preventDefault();
      const tip = P_FACES[Number(digit[1]) - 1].toLowerCase();
      callManualMove(e.shiftKey ? `${tip}'` : tip);
    }
    return;
  }
  const face = e.key.toUpperCase();
  if (!FACES.includes(face as typeof FACES[number])) return;
  e.preventDefault();
  const suffix: Suffix = e.altKey ? '2' : e.shiftKey ? "'" : '';
  if (activeMode === '4') {
    callManualMove(turn4Notation(face as Face, layerMode4, suffix));
    return;
  }
  callManualMove(`${face}${suffix}`);
});

buildMovePad('3');
applySettings(settings);
new SettingsPanel($('settings-content'), settings, applySettings);
new TutorialPanel($('tutorial-content'), (step) => void startDemo(step));
document.body.dataset.view = 'home';
renderRecords();
applyViewClass();
setInterval(() => activeGame().updateHud(), 100);

// 便于调试与自动化测试
(window as unknown as Record<string, unknown>).__cubeApp = {
  cube: game3.cube,
  game3,
  game2,
  gameP,
  game4,
  get activeGame() { return activeGame(); },
  get activeMode() { return activeMode; },
  get activeOrder() { return activeMode === 'p' ? undefined : Number(activeMode); },
  get layerMode4() { return layerMode4; },
  setLayerMode4: (m: LayerMode4) => { layerMode4 = m; if (activeMode === '4') buildMovePad('4'); },
  pSolver,
  solver,
  showHome,
  startMode,
  doScramble: () => game3.scramble(),
  doSolve: () => game3.solve(),
  doReset: () => game3.reset(),
  startDemo,
  invertSequence,
  formatMoves,
  getFacelets: () => game3.cube.getFacelets(),
  isSolved: () => game3.cube.isSolved(),
  getDemo: () => demo ? { index: demo.index, total: demo.moves.length, playing: demo.playing, busy: demo.busy } : null,
};
