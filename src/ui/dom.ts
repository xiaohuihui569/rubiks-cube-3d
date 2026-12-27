export const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

let toastTimer = 0;

export function toast(msg: string, ms = 2200): void {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
}

export function fmtTime(ms: number): string {
  const total = Math.max(0, ms) / 1000;
  const m = Math.floor(total / 60);
  const s = Math.floor(total % 60);
  const d = Math.floor((total * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

/** 统一开关操作区按钮（「公式教程」始终可点，方便演示中切换步骤） */
export function setButtonsEnabled(enabled: boolean): void {
  document.querySelectorAll<HTMLButtonElement>('.actions .btn, .move-btn, .layer-btn').forEach((b) => {
    if (b.id === 'btn-tutorial') {
      b.disabled = false;
      return;
    }
    b.disabled = !enabled;
  });
}
