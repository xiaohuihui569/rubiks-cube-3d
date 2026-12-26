import { AudioEngine } from './audio/AudioEngine';
import { Cube3D, type HighlightRule } from './cube/Cube3D';
import { SolverClient } from './cube/SolverClient';
import { FACES, FACE_LABEL, formatMoves, generateScramble, invertMove, invertSequence, parseMoves, parseSetupMoves, type Face, type Move, type SetupMove } from './cube/notation';
import { loadSettings, SettingsPanel, type GameSettings } from './ui/Settings';
import { TutorialPanel, type TutorialStep } from './ui/Tutorial';

type Mode = 'idle' | 'scrambling' | 'solving' | 'demo';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvasHost = $('canvas-host');
const demoLayer = $('demo-layer');
const cube = new Cube3D(canvasHost);
cube.onLayerTurn = (move) => void onManualMove(move);
/** 教程演示用独立魔方：和玩家当前的魔方完全隔离，怎么看演示都不动主魔方 */
let demoCube: Cube3D | null = null;
function ensureDemoCube(): Cube3D {
  canvasHost.classList.add('demo-on');
  if (!demoCube) {
    demoCube = new Cube3D(demoLayer);
    demoCube.setAutoRotate(false);
  }
  demoCube.setSpeed(settings.speed);
  demoCube.resize();
  return demoCube;
}
const audio = new AudioEngine();
const solver = new SolverClient();
let settings: GameSettings = loadSettings();

let mode: Mode = 'idle';
let scrambleMoves: Move[] = [];
let manualMoves: Move[] = [];
let timerStart: number | null = null;
let timerEnd: number | null = null;
let toastTimer = 0;
/** 进入教程演示前暂存玩家的计时，退出演示后接着算（演示期间不计时） */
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

function applySettings(s: GameSettings): void {
  settings = s;
  document.body.dataset.theme = s.theme;
  cube.setSpeed(s.speed);
  cube.setAutoRotate(s.autoRotate);
  demoCube?.setSpeed(s.speed);
  audio.applySettings(s);
}

function toast(msg: string, ms = 2200): void {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
}

function fmtTime(ms: number): string {
  const total = Math.max(0, ms) / 1000;
  const m = Math.floor(total / 60);
  const s = Math.floor(total % 60);
  const d = Math.floor((total * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

function updateHud(): void {
  $('stat-time').textContent = fmtTime(
    timerEnd !== null ? timerEnd - (timerStart ?? timerEnd) : timerStart !== null ? performance.now() - timerStart : 0,
  );
  $('stat-moves').textContent = String(manualMoves.length);
  const undoBtn = $('btn-undo') as HTMLButtonElement | null;
  if (undoBtn) undoBtn.disabled = mode !== 'idle' || manualMoves.length === 0;
  $('stat-status').textContent =
    mode === 'scrambling' ? '打乱中' :
    mode === 'solving' ? '求解中' :
    mode === 'demo' ? (demo && demo.index >= demo.moves.length
      ? '演示完成'
      : demo && (demo.playing || demo.busy) ? '演示中'
      : demo && demo.index === 0 ? '待开始' : '已暂停') :
    cube.isBusy ? '转动中' : cube.isSolved() ? '已复原' : '已打乱';
  const recorded = [...scrambleMoves, ...manualMoves];
  $('log-moves').textContent = recorded.length ? formatMoves(recorded) : '暂无';
}

function setButtonsEnabled(enabled: boolean): void {
  document.querySelectorAll<HTMLButtonElement>('.actions .btn, .move-btn').forEach((b) => {
    if (b.id === 'btn-tutorial') {
      b.disabled = false;
      return;
    }
    b.disabled = !enabled;
  });
}

function unlockAudioOnce(): void {
  audio.unlock();
  window.removeEventListener('pointerdown', unlockAudioOnce);
  window.removeEventListener('keydown', unlockAudioOnce);
}
window.addEventListener('pointerdown', unlockAudioOnce);
window.addEventListener('keydown', unlockAudioOnce);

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
      btn.addEventListener('click', () => onManualMove(move));
      pad.appendChild(btn);
    }
  }
}

async function onManualMove(move: Move): Promise<void> {
  if (mode !== 'idle' || cube.isBusy) return;
  audio.playClick();
  // 复原后又继续拧，取消结算继续计时
  if (timerEnd !== null) timerEnd = null;
  if (timerStart === null) timerStart = performance.now();
  manualMoves.push(move);
  updateHud();
  await cube.enqueue([move], () => audio.playTurn());
  updateHud();
  if (cube.isSolved()) {
    timerEnd = performance.now();
    audio.playWin();
    toast('复原成功！太厉害啦');
    updateHud();
  }
}

/** 撤销上一步手动操作（支持连点连续后退，自动排队转回逆操作） */
async function doUndo(): Promise<void> {
  if (mode !== 'idle' || manualMoves.length === 0) return;
  const last = manualMoves.pop()!;
  audio.playClick();
  updateHud();
  // 处理中允许继续点撤销：逆操作按顺序接在转动队列后面
  await cube.enqueue([invertMove(last)], () => audio.playTurn());
  if (timerEnd !== null) timerEnd = null;
  if (manualMoves.length === 0) {
    timerStart = null;
    timerEnd = null;
  } else if (cube.isSolved()) {
    timerEnd = performance.now();
  }
  updateHud();
}

async function doScramble(): Promise<void> {
  if (mode !== 'idle' || cube.isBusy) return;
  mode = 'scrambling';
  setButtonsEnabled(false);
  cube.clearHighlight();
  cube.reset();
  audio.playClick();
  scrambleMoves = generateScramble(settings.scrambleLength);
  manualMoves = [];
  timerStart = null;
  timerEnd = null;
  $('log-solution').textContent = '暂无';
  updateHud();
  await cube.enqueue(scrambleMoves, () => audio.playTurn());
  mode = 'idle';
  setButtonsEnabled(true);
  timerStart = performance.now();
  toast(`已打乱 ${scrambleMoves.length} 步，开始复原吧`);
  updateHud();
}

async function doSolve(): Promise<void> {
  if (mode !== 'idle' || cube.isBusy) return;
  if (cube.isSolved()) {
    toast('魔方已经复原啦');
    return;
  }
  mode = 'solving';
  setButtonsEnabled(false);
  audio.playClick();
  $('stat-status').textContent = '求解中…';
  let solution: Move[];
  try {
    solution = await solver.solve(cube.getFacelets());
  } catch (err) {
    mode = 'idle';
    setButtonsEnabled(true);
    toast(`求解失败：${err instanceof Error ? err.message : String(err)}`, 3500);
    updateHud();
    return;
  }
  $('log-solution').textContent = solution.length ? formatMoves(solution) : '已复原';
  if (solution.length) {
    await cube.enqueue(solution, () => audio.playTurn());
  }
  mode = 'idle';
  setButtonsEnabled(true);
  if (cube.isSolved()) {
    timerEnd = performance.now();
    audio.playWin();
    toast('自动复原完成');
  } else {
    toast('复原结果异常，请重试', 3500);
  }
  updateHud();
}

function doReset(): void {
  if (mode !== 'idle' || cube.isBusy) return;
  cube.clearHighlight();
  cube.reset();
  scrambleMoves = [];
  manualMoves = [];
  timerStart = null;
  timerEnd = null;
  $('log-solution').textContent = '暂无';
  audio.playClick();
  toast('已重置为复原状态');
  updateHud();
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
  canvasHost.classList.remove('demo-on');
  mode = 'idle';
  setButtonsEnabled(true);
  $('demo-bar').classList.add('hidden');
  $('btn-reset-view').style.display = '';
  // 恢复玩家的计时（把看演示的时间扣掉）
  if (timerPaused) {
    timerStart = timerPaused.start;
    timerEnd = timerPaused.end;
    if (timerStart !== null && timerEnd === null) {
      timerStart += performance.now() - timerPaused.at;
    }
    timerPaused = null;
  }
  if (msg) toast(msg);
  updateHud();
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
  updateHud();
  if (autoPlay) void holdThenPlay(d.token);
  else if (d.focus) void demoCube.focusFace(d.focusFace, () => !demo || demo.token !== d.token);
}

async function startDemo(step: TutorialStep): Promise<void> {
  if (cube.isBusy || mode === 'scrambling' || mode === 'solving') {
    toast('等当前这一步转完再看演示哦');
    return;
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
  mode = 'demo';
  // 演示期间暂停玩家计时，玩家当前魔方、步数、记录、状态全部原样保留
  timerPaused = { start: timerStart, end: timerEnd, at: performance.now() };
  if (timerStart !== null && timerEnd === null) {
    timerStart = null;
    timerEnd = null;
  }
  setButtonsEnabled(false);
  $('btn-reset-view').style.display = 'none';
  dc.resetView();
  dc.reset();
  dc.applyInstant(setup);
  dc.captureInitialMarks(step.pendingHighlight, step.resultHighlight);
  $('demo-bar').classList.remove('hidden');
  renderDemoBar();
  updateHud();
  // 先展示初始局面并聚焦目标面，停留 3.5 秒后自动开始演示
  void holdThenPlay(token);
}

function openModal(id: string): void {
  $(`${id}-modal`).classList.remove('hidden');
}
function closeModals(): void {
  $('settings-modal').classList.add('hidden');
  $('tutorial-modal').classList.add('hidden');
}

$('btn-scramble').addEventListener('click', () => void doScramble());
$('btn-solve').addEventListener('click', () => void doSolve());
$('btn-reset').addEventListener('click', doReset);
$('btn-undo').addEventListener('click', () => void doUndo());
$('btn-settings').addEventListener('click', () => { audio.playClick(); openModal('settings'); });
$('btn-tutorial').addEventListener('click', () => { audio.playClick(); openModal('tutorial'); });
$('btn-reset-view').addEventListener('click', () => { audio.playClick(); cube.resetView(); });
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
  if (e.key === 'Escape' && demo) { stopDemo(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    void doUndo();
    return;
  }
  if (e.ctrlKey || e.metaKey) return;
  const face = e.key.toUpperCase();
  if (!FACES.includes(face as typeof FACES[number])) return;
  e.preventDefault();
  const suffix = e.altKey ? '2' : e.shiftKey ? "'" : '';
  void onManualMove(`${face}${suffix}` as Move);
});

buildMovePad();
applySettings(settings);
new SettingsPanel($('settings-content'), settings, applySettings);
new TutorialPanel($('tutorial-content'), (step) => void startDemo(step));
setInterval(updateHud, 100);
updateHud();

// 便于调试与自动化测试
(window as unknown as Record<string, unknown>).__cubeApp = {
  cube,
  getDemoCube: () => demoCube,
  solver,
  doScramble,
  doSolve,
  doReset,
  startDemo,
  invertSequence,
  getFacelets: () => cube.getFacelets(),
  isSolved: () => cube.isSolved(),
  getDemo: () => demo ? { index: demo.index, total: demo.moves.length, playing: demo.playing, busy: demo.busy } : null,
};
