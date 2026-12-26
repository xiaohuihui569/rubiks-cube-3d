import { AudioEngine } from './audio/AudioEngine';
import { Cube3D, type CubeOrder, type HighlightRule } from './cube/Cube3D';
import { SolverClient } from './cube/SolverClient';
import {
  FACES, FACE_LABEL, formatMoves, invertMove, invertSequence, parseMoves, parseSetupMoves,
  type Face, type Move, type SetupMove,
} from './cube/notation';
import { CubeGame } from './game/CubeGame';
import { loadSettings, SettingsPanel, type GameSettings } from './ui/Settings';
import { TutorialPanel, type TutorialStep } from './ui/Tutorial';
import { $, fmtTime, setButtonsEnabled, toast } from './ui/dom';

const audio = new AudioEngine();
const solver = new SolverClient();
let settings: GameSettings = loadSettings();

let activeOrder: CubeOrder = 3;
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
type RecordBook = Partial<Record<'2' | '3', RecordEntry>>;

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
  for (const order of ['2', '3'] as const) {
    const el = document.getElementById(`record-${order}`);
    if (!el) continue;
    const rec = book[order];
    el.textContent = rec
      ? `最佳成绩 ${fmtTime(rec.time)} · ${rec.moves} 步`
      : '暂无最佳成绩，去创造第一个吧';
  }
}

function saveRecord(order: CubeOrder, timeMs: number, moves: number): void {
  const book = loadRecords();
  const key = String(order) as '2' | '3';
  const cur = book[key];
  if (!cur || timeMs < cur.time) {
    book[key] = { time: timeMs, moves };
    try {
      localStorage.setItem(RECORD_KEY, JSON.stringify(book));
    } catch { /* ignore quota errors */ }
  }
  renderRecords();
}

/* ---------- 三阶 / 二阶 对局实例 ---------- */

const game3 = new CubeGame({
  order: 3,
  host: $('canvas-host-3'),
  audio,
  solver,
  getSettings: () => settings,
  isActive: () => activeOrder === 3 && document.body.dataset.view === 'game',
  onRecord: (time, moves) => saveRecord(3, time, moves),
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
  isActive: () => activeOrder === 2 && document.body.dataset.view === 'game',
  onRecord: (time, moves) => saveRecord(2, time, moves),
});

const gameByOrder: Record<CubeOrder, CubeGame> = { 2: game2, 3: game3 };
const activeGame = (): CubeGame => gameByOrder[activeOrder];

function applySettings(s: GameSettings): void {
  settings = s;
  document.body.dataset.theme = s.theme;
  for (const g of [game3, game2]) {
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

const MODE_META: Record<CubeOrder, { icon: string; title: string; subtitle: string }> = {
  3: {
    icon: '3³',
    title: '三阶魔方',
    subtitle: '右键拖拽转视角 · 左键在魔方上滑动拧层',
  },
  2: {
    icon: '2²',
    title: '二阶魔方',
    subtitle: '6 面 24 块 · 右键拖拽转视角 · 左键在魔方上滑动拧层',
  },
};

function applyViewClass(): void {
  $('canvas-host-3').classList.toggle('active', activeOrder === 3);
  $('canvas-host-2').classList.toggle('active', activeOrder === 2);
  const meta = MODE_META[activeOrder];
  $('brand-icon').textContent = meta.icon;
  $('game-title').textContent = meta.title;
  $('game-subtitle').textContent = meta.subtitle;
  const tut = $('btn-tutorial');
  tut.style.display = activeOrder === 3 ? '' : 'none';
}

function showHome(): void {
  if (demo) stopDemo(true);
  closeModals();
  audio.playClick();
  $('toast').classList.remove('show');
  document.body.dataset.view = 'home';
  renderRecords();
}

function startMode(order: CubeOrder): void {
  if (demo) stopDemo(true);
  closeModals();
  audio.playClick();
  activeOrder = order;
  document.body.dataset.view = 'game';
  applyViewClass();
  // 界面显示出来之后再适配一次画布尺寸
  const g = activeGame();
  g.cube.resize();
  g.updateHud();
  setButtonsEnabled(g.mode === 'idle');
}

function buildMovePad(): void {
  const pad = $('move-pad');
  pad.innerHTML = '';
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
      btn.addEventListener('click', () => void activeGame().onManualMove(move));
      pad.appendChild(btn);
    }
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
  if (activeOrder !== 3 || document.body.dataset.view !== 'game') {
    // 教程入口只在三阶游戏界面里，这里兜底切回三阶
    activeOrder = 3;
    document.body.dataset.view = 'game';
    applyViewClass();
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
  const order = Number(card.dataset.mode) as CubeOrder;
  const enter = () => startMode(order);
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
    if (e.key === '3' || e.key === '2') startMode(Number(e.key) as CubeOrder);
    return;
  }
  if (e.key === 'Escape' && demo) { stopDemo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    void activeGame().undo();
    return;
  }
  if (e.ctrlKey || e.metaKey) return;
  const face = e.key.toUpperCase();
  if (!FACES.includes(face as typeof FACES[number])) return;
  e.preventDefault();
  const suffix = e.altKey ? '2' : e.shiftKey ? "'" : '';
  void activeGame().onManualMove(`${face}${suffix}` as Move);
});

buildMovePad();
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
  get activeGame() { return activeGame(); },
  get activeOrder() { return activeOrder; },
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
