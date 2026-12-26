export interface AudioSettings {
  bgmEnabled: boolean;
  bgmVolume: number;
  sfxEnabled: boolean;
  sfxVolume: number;
}

const NOTE = {
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0,
  C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880.0, C6: 1046.5,
};

const MELODY = [
  NOTE.C5, NOTE.E5, NOTE.G5, NOTE.E5,
  NOTE.A4, NOTE.C5, NOTE.E5, NOTE.D5,
  NOTE.C5, NOTE.G4, NOTE.A4, NOTE.C5,
  NOTE.D5, NOTE.E5, NOTE.C5, 0,
];
const BASS = [NOTE.C4, NOTE.G4, NOTE.A4, NOTE.F4];
const STEP = 0.28;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private bgmGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private settings: AudioSettings = {
    bgmEnabled: true, bgmVolume: 0.35, sfxEnabled: true, sfxVolume: 0.7,
  };
  private timer: number | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;
  private unlocked = false;

  applySettings(s: AudioSettings): void {
    this.settings = { ...s };
    if (this.bgmGain && this.ctx) {
      this.bgmGain.gain.setTargetAtTime(s.bgmEnabled ? s.bgmVolume * 0.28 : 0, this.ctx.currentTime, 0.05);
    }
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(s.sfxEnabled ? s.sfxVolume : 0, this.ctx.currentTime, 0.02);
    }
    if (s.bgmEnabled && this.unlocked) this.startBgm();
    else if (!s.bgmEnabled) this.stopBgm();
  }

  unlock(): void {
    if (this.unlocked) return;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.bgmGain = this.ctx.createGain();
    this.sfxGain = this.ctx.createGain();
    this.bgmGain.gain.value = this.settings.bgmEnabled ? this.settings.bgmVolume * 0.28 : 0;
    this.sfxGain.gain.value = this.settings.sfxEnabled ? this.settings.sfxVolume : 0;
    this.bgmGain.connect(this.ctx.destination);
    this.sfxGain.connect(this.ctx.destination);

    const len = Math.floor(this.ctx.sampleRate * 0.08);
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this.unlocked = true;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (this.settings.bgmEnabled) this.startBgm();
  }

  private tone(freq: number, start: number, dur: number, type: OscillatorType, gain: number, dest: GainNode): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(env).connect(dest);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  private startBgm(): void {
    if (!this.ctx || this.timer !== null) return;
    this.nextStepTime = this.ctx.currentTime + 0.05;
    this.timer = window.setInterval(() => {
      if (!this.ctx || !this.bgmGain) return;
      while (this.nextStepTime < this.ctx.currentTime + 0.35) {
        const t = this.nextStepTime;
        const i = this.stepIndex % MELODY.length;
        const freq = MELODY[i];
        if (freq && this.bgmGain) {
          this.tone(freq, t, STEP * 1.4, 'triangle', 0.24, this.bgmGain);
        }
        if (i % 4 === 0) {
          this.tone(BASS[(i / 4) % BASS.length], t, STEP * 3.2, 'sine', 0.32, this.bgmGain);
        }
        this.nextStepTime += STEP;
        this.stepIndex++;
      }
    }, 120);
  }

  private stopBgm(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  playTurn(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || !this.settings.sfxEnabled) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1650 + Math.random() * 350;
    filter.Q.value = 2.2;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.42, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    src.connect(filter).connect(env).connect(this.sfxGain);
    src.start(t);
    this.tone(240, t, 0.055, 'triangle', 0.18, this.sfxGain);
  }

  playClick(): void {
    if (!this.ctx || !this.sfxGain || !this.settings.sfxEnabled) return;
    this.tone(680, this.ctx.currentTime, 0.045, 'sine', 0.13, this.sfxGain);
  }

  playWin(): void {
    if (!this.ctx || !this.sfxGain || !this.settings.sfxEnabled) return;
    const t = this.ctx.currentTime;
    [NOTE.C5, NOTE.E5, NOTE.G5, NOTE.C6, NOTE.E5, NOTE.G5].forEach((f, i) => {
      this.tone(f, t + i * 0.11, 0.42, 'triangle', 0.3, this.sfxGain!);
    });
  }
}
