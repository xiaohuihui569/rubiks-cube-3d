import type { AudioEngine } from '../audio/AudioEngine';
import { Cube3D } from '../cube/Cube3D';
import type { SolverClient } from '../cube/SolverClient';
import { formatMoves, generateScramble, generateScramble4, invertTurn, type Move } from '../cube/notation';
import { embed2x2As3x3 } from '../cube/twoByTwo';
import type { GameSettings } from '../ui/Settings';
import { $, fmtTime, setButtonsEnabled, toast } from '../ui/dom';

export type GameMode = 'idle' | 'scrambling' | 'solving' | 'demo';

export interface CubeGameOptions {
  order: 2 | 3 | 4;
  host: HTMLElement;
  audio: AudioEngine;
  solver: SolverClient;
  getSettings: () => GameSettings;
  /** 当前是否正显示在游戏界面里：只有激活中的对局才更新 HUD */
  isActive: () => boolean;
  /** 手动复原（打乱后靠自己拧回来）时上报成绩 */
  onRecord?: (timeMs: number, moves: number) => void;
  /** 教程演示期间由主流程提供状态栏文案 */
  demoStatus?: () => string;
}

/**
 * 一局魔方游戏（三阶或二阶）的完整状态与玩法：
 * 打乱、手动转动、撤销、重置、自动复原、计时与步数。
 * 三阶的公式教程演示由主流程单独驱动，这里只负责把 mode 让出来（'demo'）。
 */
export class CubeGame {
  readonly order: 2 | 3 | 4;
  readonly cube: Cube3D;
  mode: GameMode = 'idle';
  scrambleMoves: string[] = [];
  manualMoves: string[] = [];
  timerStart: number | null = null;
  timerEnd: number | null = null;
  /** 本局最近一次自动复原的解法记录（切换对局时随 HUD 一起切回） */
  solutionText = '暂无';
  private readonly opts: CubeGameOptions;

  constructor(opts: CubeGameOptions) {
    this.opts = opts;
    this.order = opts.order;
    this.cube = new Cube3D(opts.host, { order: opts.order });
    this.cube.onLayerTurn = (move) => void this.onManualMove(move);
  }

  private get audio(): AudioEngine {
    return this.opts.audio;
  }

  private get solver(): SolverClient {
    return this.opts.solver;
  }

  clearProgress(): void {
    this.scrambleMoves = [];
    this.manualMoves = [];
    this.timerStart = null;
    this.timerEnd = null;
  }

  updateHud(): void {
    if (!this.opts.isActive()) return;
    const elapsed =
      this.timerEnd !== null
        ? this.timerEnd - (this.timerStart ?? this.timerEnd)
        : this.timerStart !== null
          ? performance.now() - this.timerStart
          : 0;
    $('stat-time').textContent = fmtTime(elapsed);
    $('stat-moves').textContent = String(this.manualMoves.length);
    const undoBtn = $<HTMLButtonElement>('btn-undo');
    if (undoBtn) undoBtn.disabled = this.mode !== 'idle' || this.manualMoves.length === 0;
    $('stat-status').textContent =
      this.mode === 'scrambling' ? '打乱中' :
      this.mode === 'solving' ? '求解中' :
      this.mode === 'demo' ? (this.opts.demoStatus?.() ?? '演示中') :
      this.cube.isBusy ? '转动中' : this.cube.isSolved() ? '已复原' : '已打乱';
    const recorded = [...this.scrambleMoves, ...this.manualMoves];
    $('log-moves').textContent = recorded.length ? formatMoves(recorded) : '暂无';
    $('log-solution').textContent = this.solutionText;
  }

  async onManualMove(move: Move | string): Promise<void> {
    if (this.mode !== 'idle' || this.cube.isBusy) return;
    this.audio.playClick();
    // 复原后又继续拧，取消结算继续计时
    if (this.timerEnd !== null) this.timerEnd = null;
    if (this.timerStart === null) this.timerStart = performance.now();
    this.manualMoves.push(move);
    this.updateHud();
    await this.cube.enqueue([move], () => this.audio.playTurn());
    this.updateHud();
    if (this.cube.isSolved()) {
      this.timerEnd = performance.now();
      this.audio.playWin();
      toast(this.order === 2 ? '二阶复原成功！好快呀' : this.order === 4 ? '四阶复原成功！太厉害了' : '复原成功！太厉害啦');
      if (this.scrambleMoves.length > 0 && this.timerStart !== null) {
        this.opts.onRecord?.(this.timerEnd - this.timerStart, this.manualMoves.length);
      }
      this.updateHud();
    }
  }

  /** 撤销上一步手动操作（支持连点连续后退，自动排队转回逆操作） */
  async undo(): Promise<void> {
    if (this.mode !== 'idle' || this.manualMoves.length === 0) return;
    const last = this.manualMoves.pop()!;
    this.audio.playClick();
    this.updateHud();
    // 处理中允许继续点撤销：逆操作按顺序接在转动队列后面
    await this.cube.enqueue([invertTurn(last)], () => this.audio.playTurn());
    if (this.timerEnd !== null) this.timerEnd = null;
    if (this.manualMoves.length === 0) {
      this.timerStart = null;
      this.timerEnd = null;
    } else if (this.cube.isSolved()) {
      this.timerEnd = performance.now();
    }
    this.updateHud();
  }

  async scramble(): Promise<void> {
    if (this.mode !== 'idle' || this.cube.isBusy) return;
    this.mode = 'scrambling';
    if (this.opts.isActive()) setButtonsEnabled(false);
    this.cube.clearHighlight();
    this.cube.reset();
    this.audio.playClick();
    this.scrambleMoves =
      this.order === 4
        ? generateScramble4(this.opts.getSettings().scrambleLength * 2)
        : generateScramble(this.opts.getSettings().scrambleLength);
    this.manualMoves = [];
    this.timerStart = null;
    this.timerEnd = null;
    this.solutionText = this.order === 4 ? '四阶暂不支持自动复原' : '暂无';
    this.updateHud();
    await this.cube.enqueue(this.scrambleMoves, () => this.audio.playTurn());
    this.mode = 'idle';
    if (this.opts.isActive()) setButtonsEnabled(true);
    this.timerStart = performance.now();
    toast(`已打乱 ${this.scrambleMoves.length} 步，开始复原吧`);
    this.updateHud();
  }

  async solve(): Promise<void> {
    if (this.order === 4) {
      toast('四阶魔方暂不支持自动复原，可以自己拧回来哦', 2600);
      return;
    }
    if (this.mode !== 'idle' || this.cube.isBusy) return;
    if (this.cube.isSolved()) {
      toast('魔方已经复原啦');
      return;
    }
    this.mode = 'solving';
    if (this.opts.isActive()) setButtonsEnabled(false);
    this.audio.playClick();
    if (this.opts.isActive()) $('stat-status').textContent = '求解中…';
    let solution: Move[];
    try {
      const facelets = this.cube.getFacelets();
      solution = await this.solver.solve(this.order === 2 ? embed2x2As3x3(facelets) : facelets);
    } catch (err) {
      this.mode = 'idle';
      if (this.opts.isActive()) setButtonsEnabled(true);
      toast(`求解失败：${err instanceof Error ? err.message : String(err)}`, 3500);
      this.updateHud();
      return;
    }
    this.solutionText = solution.length ? formatMoves(solution) : '已复原';
    if (solution.length) {
      await this.cube.enqueue(solution, () => this.audio.playTurn());
    }
    this.mode = 'idle';
    if (this.opts.isActive()) setButtonsEnabled(true);
    if (this.cube.isSolved()) {
      this.timerEnd = performance.now();
      this.audio.playWin();
      toast('自动复原完成');
    } else {
      toast('复原结果异常，请重试', 3500);
    }
    this.updateHud();
  }

  reset(): void {
    if (this.mode !== 'idle' || this.cube.isBusy) return;
    this.cube.clearHighlight();
    this.cube.reset();
    this.clearProgress();
    this.solutionText = '暂无';
    this.audio.playClick();
    toast('已重置为复原状态');
    this.updateHud();
  }
}
