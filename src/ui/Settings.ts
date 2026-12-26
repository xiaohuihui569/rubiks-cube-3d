import type { AudioSettings } from '../audio/AudioEngine';

export interface GameSettings extends AudioSettings {
  speed: number;
  scrambleLength: number;
  theme: 'light' | 'dark';
  autoRotate: boolean;
}

const KEY = 'rubik-settings-v1';

export const DEFAULT_SETTINGS: GameSettings = {
  bgmEnabled: true,
  bgmVolume: 0.35,
  sfxEnabled: true,
  sfxVolume: 0.7,
  speed: 1,
  scrambleLength: 20,
  theme: 'light',
  autoRotate: false,
};

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: GameSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch { /* ignore quota errors */ }
}

export class SettingsPanel {
  private root: HTMLElement;
  private current: GameSettings;

  constructor(root: HTMLElement, initial: GameSettings, private onChange: (s: GameSettings) => void) {
    this.root = root;
    this.current = { ...initial };
    this.render();
    this.bind();
  }

  get value(): GameSettings {
    return { ...this.current };
  }

  private render(): void {
    const s = this.current;
    this.root.innerHTML = `
      <div class="modal-head">
        <h2>设置</h2>
        <button class="icon-btn" data-close="settings" title="关闭">✕</button>
      </div>
      <div class="settings-body">
        <section>
          <h3>声音</h3>
          <label class="row"><span>背景音乐</span><input type="checkbox" id="set-bgm" ${s.bgmEnabled ? 'checked' : ''}></label>
          <label class="row"><span>音乐音量</span><input type="range" id="set-bgm-vol" min="0" max="1" step="0.05" value="${s.bgmVolume}"><em id="val-bgm-vol">${Math.round(s.bgmVolume * 100)}%</em></label>
          <label class="row"><span>转动音效</span><input type="checkbox" id="set-sfx" ${s.sfxEnabled ? 'checked' : ''}></label>
          <label class="row"><span>音效音量</span><input type="range" id="set-sfx-vol" min="0" max="1" step="0.05" value="${s.sfxVolume}"><em id="val-sfx-vol">${Math.round(s.sfxVolume * 100)}%</em></label>
        </section>
        <section>
          <h3>玩法</h3>
          <label class="row"><span>转动速度</span><input type="range" id="set-speed" min="0.5" max="2.5" step="0.1" value="${s.speed}"><em id="val-speed">${s.speed.toFixed(1)}×</em></label>
          <label class="row"><span>打乱步数</span><input type="range" id="set-scramble" min="5" max="35" step="1" value="${s.scrambleLength}"><em id="val-scramble">${s.scrambleLength} 步</em></label>
          <label class="row"><span>自动旋转视角</span><input type="checkbox" id="set-autorotate" ${s.autoRotate ? 'checked' : ''}></label>
        </section>
        <section>
          <h3>外观</h3>
          <label class="row"><span>界面主题</span>
            <select id="set-theme">
              <option value="light" ${s.theme === 'light' ? 'selected' : ''}>浅色</option>
              <option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>深色</option>
            </select>
          </label>
        </section>
        <div class="settings-foot">
          <button class="btn btn-ghost" id="set-reset">恢复默认</button>
          <button class="btn btn-primary" data-close="settings">完成</button>
        </div>
      </div>
    `;
  }

  private bind(): void {
    const q = <T extends HTMLElement>(id: string) => this.root.querySelector<T>(`#${id}`)!;
    const emit = () => {
      saveSettings(this.current);
      this.onChange(this.value);
    };
    q<HTMLInputElement>('set-bgm').addEventListener('change', (e) => {
      this.current.bgmEnabled = (e.target as HTMLInputElement).checked; emit();
    });
    q<HTMLInputElement>('set-bgm-vol').addEventListener('input', (e) => {
      this.current.bgmVolume = Number((e.target as HTMLInputElement).value);
      q('val-bgm-vol').textContent = `${Math.round(this.current.bgmVolume * 100)}%`; emit();
    });
    q<HTMLInputElement>('set-sfx').addEventListener('change', (e) => {
      this.current.sfxEnabled = (e.target as HTMLInputElement).checked; emit();
    });
    q<HTMLInputElement>('set-sfx-vol').addEventListener('input', (e) => {
      this.current.sfxVolume = Number((e.target as HTMLInputElement).value);
      q('val-sfx-vol').textContent = `${Math.round(this.current.sfxVolume * 100)}%`; emit();
    });
    q<HTMLInputElement>('set-speed').addEventListener('input', (e) => {
      this.current.speed = Number((e.target as HTMLInputElement).value);
      q('val-speed').textContent = `${this.current.speed.toFixed(1)}×`; emit();
    });
    q<HTMLInputElement>('set-scramble').addEventListener('input', (e) => {
      this.current.scrambleLength = Number((e.target as HTMLInputElement).value);
      q('val-scramble').textContent = `${this.current.scrambleLength} 步`; emit();
    });
    q<HTMLInputElement>('set-autorotate').addEventListener('change', (e) => {
      this.current.autoRotate = (e.target as HTMLInputElement).checked; emit();
    });
    q<HTMLSelectElement>('set-theme').addEventListener('change', (e) => {
      this.current.theme = (e.target as HTMLSelectElement).value as 'light' | 'dark'; emit();
    });
    q('set-reset').addEventListener('click', () => {
      this.current = { ...DEFAULT_SETTINGS };
      saveSettings(this.current);
      this.render();
      this.bind();
      this.onChange(this.value);
    });
  }
}
