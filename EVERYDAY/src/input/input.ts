// Unified input: keyboard, mouse/touch (via the DOM), and gamepads through the standard Gamepad API
// mapping (DualSense: Cross, Circle, Square, Triangle, L1/R1, L2/R2, Create, Options, D-pad, sticks).
// Every action can be remapped. Only features the browser actually exposes are offered.

export const ACTIONS = ['confirm', 'back', 'up', 'down', 'left', 'right', 'menu', 'notebook', 'log', 'skip', 'auto', 'tabPrev', 'tabNext', 'quicksave', 'hint'] as const;
export type Action = (typeof ACTIONS)[number];

export const ACTION_LABELS: Record<Action, string> = {
  confirm: 'Confirm / advance', back: 'Back / cancel', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  menu: 'Pause menu', notebook: 'Notebook', log: 'Dialogue history', skip: 'Fast-forward (hold)', auto: 'Auto-advance',
  tabPrev: 'Previous tab', tabNext: 'Next tab', quicksave: 'Quick save', hint: 'Hint (in puzzles)',
};

export interface Bindings { keys: Record<Action, string[]>; buttons: Record<Action, number[]> }

export const DEFAULT_BINDINGS: Bindings = {
  keys: {
    confirm: ['Enter', 'Space'], back: ['Escape', 'Backspace'], up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'],
    left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'], menu: ['KeyP'], notebook: ['KeyN', 'Tab'], log: ['KeyL'],
    skip: ['ControlLeft', 'ControlRight'], auto: ['KeyO'], tabPrev: ['KeyQ'], tabNext: ['KeyE'], quicksave: ['F5'], hint: ['KeyH'],
  },
  // Standard mapping indices (DualSense names in brackets)
  buttons: {
    confirm: [0] /* Cross */, back: [1] /* Circle */, log: [2] /* Square */, notebook: [3] /* Triangle */,
    tabPrev: [4] /* L1 */, tabNext: [5] /* R1 */, skip: [6] /* L2 */, auto: [7] /* R2 */,
    quicksave: [8] /* Create */, menu: [9] /* Options */, hint: [10] /* L3 */,
    up: [12], down: [13], left: [14], right: [15],
  },
};

export const BUTTON_NAMES: Record<number, string> = {
  0: 'Cross', 1: 'Circle', 2: 'Square', 3: 'Triangle', 4: 'L1', 5: 'R1', 6: 'L2', 7: 'R2', 8: 'Create', 9: 'Options',
  10: 'L3', 11: 'R3', 12: 'D-pad Up', 13: 'D-pad Down', 14: 'D-pad Left', 15: 'D-pad Right', 16: 'PS', 17: 'Touchpad',
};

export function keyName(code: string): string {
  return code.replace(/^Key/, '').replace(/^Digit/, '').replace('Arrow', '').replace('Left', ' (L)').replace('Right', ' (R)');
}

export interface PadInfo { connected: boolean; id: string; standard: boolean; vibration: boolean; dualSense: boolean }

type Handler = (a: Action, repeat: boolean) => boolean | void;

export class Input {
  bindings: Bindings;
  deadZone = 0.35;
  vibrationEnabled = true;
  private handlers: Handler[] = [];
  private held = new Set<Action>();
  private padPrev: boolean[] = [];
  private stickDir: Action | null = null;
  private stickTime = 0;
  private capture: ((code: string | number) => void) | null = null;
  lastDevice: 'keyboard' | 'pointer' | 'gamepad' = 'pointer';
  onDevice?: (d: 'keyboard' | 'pointer' | 'gamepad') => void;

  constructor(bindings: Bindings) {
    this.bindings = bindings;
    addEventListener('keydown', (e) => this.onKey(e, true), { capture: true });
    addEventListener('keyup', (e) => this.onKey(e, false), { capture: true });
    addEventListener('pointerdown', () => this.device('pointer'), { capture: true });
    addEventListener('gamepadconnected', () => this.device('gamepad'));
  }

  private device(d: 'keyboard' | 'pointer' | 'gamepad') {
    if (this.lastDevice !== d) { this.lastDevice = d; this.onDevice?.(d); document.documentElement.dataset.input = d; }
  }

  push(h: Handler): () => void {
    this.handlers.push(h);
    return () => { this.handlers = this.handlers.filter((x) => x !== h); };
  }

  isHeld(a: Action): boolean { return this.held.has(a); }

  /** Next key or button press is reported to `f` instead of being dispatched (for remapping). */
  captureNext(f: (code: string | number) => void): void { this.capture = f; }

  private dispatch(a: Action, repeat: boolean): boolean {
    for (let i = this.handlers.length - 1; i >= 0; i--) {
      const r = this.handlers[i]!(a, repeat);
      if (r !== false) return true; // the top handler owns input unless it explicitly passes (returns false)
    }
    return false;
  }

  private onKey(e: KeyboardEvent, down: boolean) {
    if (down && this.capture && !e.repeat) {
      e.preventDefault(); e.stopPropagation();
      const f = this.capture; this.capture = null; f(e.code); return;
    }
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && (t as HTMLInputElement).type !== 'range' && e.code !== 'Escape' && e.code !== 'Enter') return;
    for (const a of ACTIONS) {
      if (!this.bindings.keys[a].includes(e.code)) continue;
      this.device('keyboard');
      if (down) {
        this.held.add(a);
        // Let native buttons handle Enter/Space themselves (no double activation)
        const isButton = t && (t.tagName === 'BUTTON' || t.tagName === 'SELECT' || t.tagName === 'A') && (e.code === 'Enter' || e.code === 'Space');
        if (isButton && a === 'confirm') return;
        if (this.dispatch(a, e.repeat)) e.preventDefault();
      } else this.held.delete(a);
      return;
    }
  }

  /** Called every animation frame. */
  poll(dt: number): void {
    const pads = navigator.getGamepads?.() ?? [];
    const pad = [...pads].find((p) => p && p.connected);
    if (!pad) return;
    const now: boolean[] = pad.buttons.map((b) => b.pressed || b.value > 0.5);
    if (this.capture) {
      const i = now.findIndex((v, k) => v && !this.padPrev[k]);
      if (i >= 0) { const f = this.capture; this.capture = null; f(i); this.padPrev = now; return; }
    }
    for (const a of ACTIONS) {
      const btns = this.bindings.buttons[a] ?? [];
      const isDown = btns.some((b) => now[b]);
      const wasDown = btns.some((b) => this.padPrev[b]);
      if (isDown && !wasDown) { this.device('gamepad'); this.held.add(a); this.dispatch(a, false); }
      if (!isDown && wasDown) this.held.delete(a);
    }
    this.padPrev = now;
    // Left stick → directions, with dead zone and auto-repeat.
    const x = pad.axes[0] ?? 0, y = pad.axes[1] ?? 0;
    let dir: Action | null = null;
    if (Math.hypot(x, y) > this.deadZone) dir = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up');
    if (dir !== this.stickDir) { this.stickDir = dir; this.stickTime = 0; if (dir) { this.device('gamepad'); this.dispatch(dir, false); } }
    else if (dir) { this.stickTime += dt; if (this.stickTime > 0.42) { this.stickTime = 0.3; this.dispatch(dir, true); } }
  }

  padInfo(): PadInfo {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected);
    if (!pad) return { connected: false, id: '', standard: false, vibration: false, dualSense: false };
    const id = pad.id;
    return {
      connected: true, id, standard: pad.mapping === 'standard',
      vibration: !!(pad as any).vibrationActuator,
      dualSense: /dualsense|054c.*0ce6|0ce6.*054c|wireless controller/i.test(id),
    };
  }

  /** Rumble, only if the browser exposes it for the connected pad and the player allows it. */
  rumble(strong: number, weak: number, ms: number): boolean {
    if (!this.vibrationEnabled) return false;
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected) as any;
    const act = pad?.vibrationActuator;
    if (!act?.playEffect) return false;
    act.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
    return true;
  }
}

/** Moves focus to the nearest focusable element in a direction inside `root` (spatial navigation). */
export function moveFocus(root: HTMLElement, dir: 'up' | 'down' | 'left' | 'right'): boolean {
  const els = [...root.querySelectorAll<HTMLElement>('button:not([disabled]),[tabindex="0"],input,select,a[href]')]
    .filter((e) => e.offsetParent !== null || e === document.activeElement);
  if (els.length === 0) return false;
  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !root.contains(cur)) { els[0]!.focus(); return true; }
  const r0 = cur.getBoundingClientRect();
  const cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
  let best: HTMLElement | null = null, bestScore = Infinity;
  for (const e of els) {
    if (e === cur) continue;
    const r = e.getBoundingClientRect();
    const x = r.left + r.width / 2 - cx, y = r.top + r.height / 2 - cy;
    const along = dir === 'up' ? -y : dir === 'down' ? y : dir === 'left' ? -x : x;
    const across = dir === 'up' || dir === 'down' ? Math.abs(x) : Math.abs(y);
    if (along <= 2) continue;
    const score = along + across * 2.2;
    if (score < bestScore) { bestScore = score; best = e; }
  }
  if (!best) {
    // wrap within a vertical list
    const i = els.indexOf(cur);
    if (dir === 'down' || dir === 'right') best = els[(i + 1) % els.length]!;
    else best = els[(i - 1 + els.length) % els.length]!;
  }
  best.focus();
  return true;
}
