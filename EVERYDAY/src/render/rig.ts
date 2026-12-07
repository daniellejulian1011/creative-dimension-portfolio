// Character rig built from one cleaned full-body cutout per resident.
//
// What the art supports, and therefore what this rig does:
//   * body and head are separated at the neck with a soft (feathered) seam, so the head can tilt,
//     nod and turn slightly about a neck pivot without a visible cut;
//   * the body is drawn in horizontal strips so breathing (chest rise) and weight shift (sway that
//     is zero at the feet) deform it continuously, keeping the feet planted;
//   * eyelids and the parted mouth are drawn procedurally at landmark positions measured on each
//     sprite (assets-src/characters/rig-landmarks.json), so blinking and lip sync line up with the
//     painted face.
// What the art does NOT support (documented in docs/DEVLOG.md): separate arms, hands and legs.
// Poses that need limbs (waving, sitting, walking legs, crossed arms) are expressed through body
// motion only; nothing is faked with invented limbs.

export interface RigLandmarks {
  eyes: { x: number; y: number; w: number; h: number; lid: [number, number, number] }[];
  mouth: { x: number; y: number; w: number; lip: [number, number, number] };
  size: [number, number];
  feetY: number;
}

export interface RigLayers {
  w: number; h: number; feetY: number;
  body: HTMLCanvasElement; head: HTMLCanvasElement;
  pivotX: number; pivotY: number; neckY: number;
  eyes: { x: number; y: number; w: number; h: number; lid: string }[];
  mouth: { x: number; y: number; w: number };
}

export function buildRig(img: CanvasImageSource & { width: number; height: number }, lm: RigLandmarks, scale: number, tint: string | null): RigLayers {
  const w = img.width, h = img.height;
  const k = w / lm.size[0]; // landmark → image pixels (the runtime sprites are upscaled)
  const eyeY = (lm.eyes[0]!.y + lm.eyes[1]!.y) / 2;
  const span = lm.mouth.y - eyeY;
  const chin = lm.mouth.y + span * 0.62;
  const neckY = (chin + span * 0.45) * k;
  const feather = 7 * k;

  const base = document.createElement('canvas'); base.width = w; base.height = h;
  const b = base.getContext('2d')!;
  b.drawImage(img, 0, 0);
  if (tint) {
    // light the sprite like the scene: multiply by the grade colour, then restore alpha
    b.globalCompositeOperation = 'multiply'; b.fillStyle = tint; b.fillRect(0, 0, w, h);
    b.globalCompositeOperation = 'destination-in'; b.drawImage(img, 0, 0);
    b.globalCompositeOperation = 'source-over';
  }

  const head = document.createElement('canvas'); head.width = w; head.height = Math.ceil(neckY + feather + 2);
  const hc = head.getContext('2d')!;
  hc.drawImage(base, 0, 0);
  const g1 = hc.createLinearGradient(0, neckY - feather, 0, neckY + feather);
  g1.addColorStop(0, 'rgba(0,0,0,1)'); g1.addColorStop(1, 'rgba(0,0,0,0)');
  hc.globalCompositeOperation = 'destination-in'; hc.fillStyle = g1; hc.fillRect(0, 0, w, head.height);

  const body = document.createElement('canvas'); body.width = w; body.height = h;
  const bc = body.getContext('2d')!;
  bc.drawImage(base, 0, 0);
  const g2 = bc.createLinearGradient(0, neckY - feather, 0, neckY + feather);
  g2.addColorStop(0, 'rgba(0,0,0,1)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
  bc.globalCompositeOperation = 'destination-out'; bc.fillStyle = g2; bc.fillRect(0, 0, w, neckY + feather);

  const lidCol = (c: [number, number, number]) => tint ? mixMultiply(c, tint) : `rgb(${c[0]},${c[1]},${c[2]})`;
  return {
    w, h, feetY: lm.feetY * k, body, head,
    pivotX: lm.mouth.x * k, pivotY: neckY, neckY,
    eyes: lm.eyes.map((e) => ({ x: e.x * k, y: e.y * k, w: e.w * k, h: e.h * k, lid: lidCol(e.lid) })),
    mouth: { x: lm.mouth.x * k, y: lm.mouth.y * k, w: lm.mouth.w * k },
  };
  void scale;
}

function mixMultiply(c: [number, number, number], tint: string): string {
  const m = /#(..)(..)(..)/.exec(tint);
  if (!m) return `rgb(${c.join(',')})`;
  const t = [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
  return `rgb(${Math.round(c[0] * t[0]! / 255)},${Math.round(c[1] * t[1]! / 255)},${Math.round(c[2] * t[2]! / 255)})`;
}

// ------------------------------------------------------------------------------------------------
// Expressions and poses as motion parameters.

export interface ExprParams { lid: number; blinkMul: number; mouthRest: number; tilt: number; lift: number; tremble: number; blush: number; tears: number; pallor: number }
const E = (p: Partial<ExprParams>): ExprParams => ({ lid: 0, blinkMul: 1, mouthRest: 0, tilt: 0, lift: 0, tremble: 0, blush: 0, tears: 0, pallor: 0, ...p });
export const EXPRESSIONS: Record<string, ExprParams> = {
  neutral: E({}),
  happy: E({ mouthRest: 0.18, lift: -1, tilt: 1.2 }),
  gentle_smile: E({ lid: 0.12, tilt: 1.5 }),
  forced_smile: E({ mouthRest: 0.1, blinkMul: 1.6, tilt: -0.5 }),
  amused: E({ lid: 0.18, mouthRest: 0.12, tilt: 2.2 }),
  confused: E({ tilt: 4.2, blinkMul: 1.3 }),
  skeptical: E({ lid: 0.3, tilt: -2.4 }),
  embarrassed: E({ lid: 0.25, blush: 0.55, tilt: -2.5, lift: 1.5, blinkMul: 1.5 }),
  worried: E({ lid: 0.1, blinkMul: 1.7, tilt: -1.5 }),
  irritated: E({ lid: 0.28, blinkMul: 0.7 }),
  angry: E({ lid: 0.34, blinkMul: 0.5, lift: 1.5, tilt: -0.8 }),
  sad: E({ lid: 0.38, lift: 2.2, tilt: -2 }),
  crying: E({ lid: 0.52, lift: 3, tears: 1, blush: 0.25, tremble: 0.35 }),
  shocked: E({ lid: -0.1, mouthRest: 0.4, lift: -2.5, blinkMul: 0.3 }),
  frightened: E({ lid: -0.05, mouthRest: 0.2, tremble: 0.5, blinkMul: 1.8, pallor: 0.2 }),
  terrified: E({ lid: -0.1, mouthRest: 0.45, tremble: 1, pallor: 0.35, lift: -1.5, blinkMul: 0.4 }),
  suspicious: E({ lid: 0.42, tilt: 2.8, blinkMul: 0.6 }),
  withdrawn: E({ lid: 0.4, lift: 3, tilt: -3, blinkMul: 0.8 }),
  relieved: E({ lid: 0.2, mouthRest: 0.08, lift: 0.5 }),
  exhausted: E({ lid: 0.5, lift: 2.5, blinkMul: 1.4, pallor: 0.12 }),
};

export interface PoseParams { breath: number; breathRate: number; sway: number; swayRate: number; lean: number; bounce: number; shift: number; headYaw: number; settle: boolean }
const P = (p: Partial<PoseParams>): PoseParams => ({ breath: 1, breathRate: 1, sway: 1, swayRate: 1, lean: 0, bounce: 0, shift: 0, headYaw: 0, settle: false, ...p });
export const POSES: Record<string, PoseParams> = {
  idle: P({}), relaxed: P({ breathRate: 0.8, sway: 1.3, swayRate: 0.7 }), nervous: P({ breathRate: 1.7, sway: 0.6, swayRate: 2.6, shift: 1.6 }),
  listening: P({ sway: 0.7, lean: 0.6 }), speaking: P({ breath: 1.2 }), look_away: P({ headYaw: -1 }), look_player: P({ headYaw: 0 }),
  turn_head: P({ headYaw: 0.6 }), greet: P({ bounce: 1, settle: true }), wave: P({ bounce: 0.6, sway: 2.2, swayRate: 2.2, settle: true }),
  walk: P({ bounce: 1.2 }), stop: P({ settle: true }), sit: P({ breathRate: 0.8, sway: 0.4 }), stand: P({ settle: true }),
  arms_crossed: P({ sway: 0.4, breath: 0.8, lean: -0.6 }), hold: P({ sway: 0.6 }), startled: P({ lean: -2.4, settle: true, breathRate: 2.2 }),
  distress: P({ breathRate: 2.4, breath: 1.6, sway: 0.5, swayRate: 3.2, shift: 1 }), enter: P({}), leave: P({}),
};
