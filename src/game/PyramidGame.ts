import type { AudioEngine } from '../audio/AudioEngine';
import { Pyraminx3D } from '../cube/Pyraminx3D';
import type { PyraminxSolverClient } from '../cube/PyraminxSolverClient';
import {
  formatPMoves,
  generatePScramble,
  invertPMove,
  type PMove,
} from '../cube/pyraminxLogic';
import type { GameSettings } from '../ui/Settings';
import { $, fmtTime, setButtonsEnabled, toast } from '../ui/dom';
import type { GameMode } from './CubeGame';

export interface PyramidGameOptions {
  host: HTMLElement;
  audio: AudioEngine;
  solver: PyraminxSolverClient;
  getSettings: () => GameSettings;
  isActive: () => boolean;
  onRecord?: (timeMs: number, moves: number) => void;
}

/**
 * 三角魔方（Pyraminx）单局对局：整角转动 + 角尖转动、打乱、撤销、重置、自动复原、计时与记录。
 * 与 CubeGame 保持相同的方法与属性命名，主流程可以按同一套接口调度。
 */
export class PyramidGame {
  readonly cube: Pyraminx3D;
  mode: GameMode = 'idle';
  scrambleMoves: PMove[] = [];
  manualMoves: PMove[] = [];
  timerStart: number | null = null;
  timerEnd: number | null = null;
  solutionText = '暂无';
  private readonly opts: PyramidGameOptions;

  constructor(opts: PyramidGameOptions) {
    this.opts = opts;
    this.cube = new Pyraminx3D(opts.host);
    this.cube.onLayerTurn = (move) => void this.onManualMove(move);
  }

  private get audio(): AudioEngine {
    return this.opts.audio;
  }

  private get solver(): PyraminxSolverClient {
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
      this.mode === 'demo' ? '演示中' :
      this.cube.isBusy ? '转动中' : this.cube.isSolved() ? '已复原' : '已打乱';
    const recorded = [...this.scrambleMoves, ...this.manualMoves];
    $('log-moves').textContent = recorded.length ? formatPMoves(recorded) : '暂无';
    $('log-solution').textContent = this.solutionText;
  }

  private checkSolved(): void {
    if (!this.cube.isSolved()) {
      this.updateHud();
      return;
    }
    this.timerEnd = performance.now();
    this.audio.playWin();
    toast('三角魔方复原成功！尖角也没落下呀');
    if (this.scrambleMoves.length > 0 && this.timerStart !== null) {
      this.opts.onRecord?.(this.timerEnd - this.timerStart, this.manualMoves.length);
    }
    this.updateHud();
  }

  async onManualMove(move: PMove): Promise<void> {
    // 转动动画还没播完时允许继续输入，这一步会排到队列后面，不会被丢掉
    if (this.mode !== 'idle' || this.cube.isDragging) return;
    this.audio.playClick();
    if (this.timerEnd !== null) this.timerEnd = null;
    if (this.timerStart === null) this.timerStart = performance.now();
    this.manualMoves.push(move);
    this.updateHud();
    await this.cube.enqueue([move], () => this.audio.playTurn());
    if (this.mode !== 'idle') return;
    // 后面还有排队的转动时，交给最后一步统一判定是否复原
    if (this.cube.isBusy) {
      this.updateHud();
      return;
    }
    this.checkSolved();
  }

  async undo(): Promise<void> {
    if (this.mode !== 'idle' || this.manualMoves.length === 0) return;
    const last = this.manualMoves.pop()!;
    this.audio.playClick();
    this.updateHud();
    await this.cube.enqueue([invertPMove(last)], () => this.audio.playTurn());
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
    this.cube.reset();
    this.audio.playClick();
    const faceCount = Math.max(7, Math.min(13, Math.round(this.opts.getSettings().scrambleLength * 0.6)));
    this.scrambleMoves = generatePScramble(faceCount);
    this.manualMoves = [];
    this.timerStart = null;
    this.timerEnd = null;
    this.solutionText = '暂无';
    this.updateHud();
    await this.cube.enqueue(this.scrambleMoves, () => this.audio.playTurn());
    this.mode = 'idle';
    if (this.opts.isActive()) setButtonsEnabled(true);
    this.timerStart = performance.now();
    toast(`已打乱 ${this.scrambleMoves.length} 步，开始复原吧`);
    this.updateHud();
  }

  async solve(): Promise<void> {
    if (this.mode !== 'idle' || this.cube.isBusy) return;
    if (this.cube.isSolved()) {
      toast('魔方已经复原啦');
      return;
    }
    this.mode = 'solving';
    if (this.opts.isActive()) setButtonsEnabled(false);
    this.audio.playClick();
    if (this.opts.isActive()) $('stat-status').textContent = '求解中…';
    let solution: string[];
    try {
      solution = await this.solver.solve(this.cube.getStateKey());
    } catch (err) {
      this.mode = 'idle';
      if (this.opts.isActive()) setButtonsEnabled(true);
      toast(`求解失败：${err instanceof Error ? err.message : String(err)}`, 3500);
      this.updateHud();
      return;
    }
    this.solutionText = solution.length ? formatPMoves(solution) : '已复原';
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
    this.cube.reset();
    this.clearProgress();
    this.solutionText = '暂无';
    this.audio.playClick();
    toast('已重置为复原状态');
    this.updateHud();
  }
}
