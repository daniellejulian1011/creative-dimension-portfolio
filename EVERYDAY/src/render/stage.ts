// The stage: one canvas in art coordinates (1672×941). Draws the graded location, props,
// characters (rigged) and occluders in depth order, then weather, lighting and camera effects.
import type { Anchor, LocationDef, NarrativeData, Phase, PropDef, Weather } from '../narrative/types.ts';
import { buildRig, EXPRESSIONS, POSES, type RigLandmarks, type RigLayers } from './rig.ts';
import { gradeFor, type Grade } from './grade.ts';

export const STAGE_W = 1672, STAGE_H = 941;

export class Images {
  private cache = new Map<string, Promise<HTMLImageElement>>();
  readonly base: string;
  constructor(base: string) { this.base = base; }
  load(path: string): Promise<HTMLImageElement> {
    let p = this.cache.get(path);
    if (!p) {
      p = new Promise((resolve, reject) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('could not load ' + path));
        img.src = this.base + path;
      });
      this.cache.set(path, p);
    }
    return p;
  }
}

interface Actor {
  id: string;
  img: HTMLImageElement;
  rig: RigLayers | null;
  rigKey: string;
  x: number; y: number; h: number;        // feet position and full height in stage px
  anchor: string;
  expr: string; pose: string; poseT: number;
  facing: 1 | -1;
  alpha: number; targetAlpha: number;
  route: { x: number; y: number; h: number }[];
  speed: number; walking: boolean; walkPhase: number;
  speaking: boolean; mouth: number; mouthTarget: number; syllT: number;
  blinkT: number; blink: number;
  seed: number; settleT: number;
  look: number;                            // -1 left, 1 right, 0 front (head yaw)
  onArrive?: () => void;
  onFaded?: () => void;
}

export interface Settings { reducedMotion: boolean; reducedFlicker: boolean; quality: 'low' | 'medium' | 'high' }

export class Stage {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private data: NarrativeData;
  private images: Images;
  private rigLm: Record<string, RigLandmarks>;
  loc: LocationDef | null = null;
  time: Phase = 'morning';
  weather: Weather = 'clear';
  private bgArt: HTMLImageElement | null = null;
  private graded: HTMLCanvasElement | null = null;
  private grade: Grade | null = null;
  actors = new Map<string, Actor>();
  props = new Set<string>();
  private propImgs = new Map<string, HTMLImageElement>();
  private rain: { x: number; y: number; l: number; s: number }[] = [];
  private t = 0;
  private flash = 0;
  private shake = 0;
  private zoom = 1; private zoomTarget = 1;
  light: 'on' | 'off' | 'flicker' | 'lamp' = 'on';
  private flicker = 1;
  private torch = { x: STAGE_W / 2, y: STAGE_H / 2 };
  fade = 0; fadeTarget = 0;
  settings: Settings = { reducedMotion: false, reducedFlicker: false, quality: 'high' };

  constructor(canvas: HTMLCanvasElement, data: NarrativeData, images: Images, rig: Record<string, RigLandmarks>) {
    this.canvas = canvas; this.data = data; this.images = images; this.rigLm = rig;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.setQuality('high');
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      this.torch = { x: ((e.clientX - r.left) / r.width) * STAGE_W, y: ((e.clientY - r.top) / r.height) * STAGE_H };
    });
  }

  /** Quality changes real work: canvas resolution, rain particle count and rig strip count. */
  setQuality(q: Settings['quality']): void {
    this.settings.quality = q;
    const s = q === 'low' ? 0.55 : q === 'medium' ? 0.8 : Math.min(1.25, Math.max(1, globalThis.devicePixelRatio || 1));
    this.canvas.width = Math.round(STAGE_W * s); this.canvas.height = Math.round(STAGE_H * s);
    this.ctx.imageSmoothingQuality = q === 'low' ? 'low' : 'high';
    this.makeRain();
    this.regrade();
  }
  private get strips(): number { return this.settings.quality === 'low' ? 10 : this.settings.quality === 'medium' ? 18 : 28; }

  private makeRain(): void {
    const n = this.settings.quality === 'low' ? 120 : this.settings.quality === 'medium' ? 260 : 420;
    this.rain = Array.from({ length: n }, (_, i) => ({ x: (i * 397) % STAGE_W, y: (i * 211) % STAGE_H, l: 14 + (i % 7) * 4, s: 900 + (i % 5) * 160 }));
  }

  location(id: string): LocationDef {
    const l = this.data.locations.locations.find((x) => x.id === id);
    if (!l) throw new Error('unknown location ' + id);
    return l;
  }

  async setScene(locId: string, time: Phase, weather: Weather): Promise<void> {
    const loc = this.location(locId);
    const art = await this.images.load(`assets/loc/${loc.art.replace('loc_', '').replace(/_(day|night|morning)$/, '')}.webp`);
    this.loc = loc; this.time = time; this.weather = weather; this.bgArt = art;
    this.actors.clear(); this.props.clear();
    this.regrade();
  }

  setTime(time: Phase): void { this.time = time; this.regrade(); for (const a of this.actors.values()) a.rigKey = ''; }

  private regrade(): void {
    if (!this.bgArt || !this.loc) return;
    this.grade = gradeFor(this.loc, this.time, this.weather);
    const c = this.graded ?? document.createElement('canvas');
    c.width = STAGE_W; c.height = STAGE_H;
    const g = c.getContext('2d')!;
    g.globalCompositeOperation = 'source-over';
    g.drawImage(this.bgArt, 0, 0, STAGE_W, STAGE_H);
    this.grade.paint(g, this.loc);
    this.graded = c;
    for (const a of this.actors.values()) a.rigKey = '';
  }

  // ------------------------------------------------------------------------------------- actors
  async enter(id: string, anchorId: string, style: string, expr = 'neutral'): Promise<void> {
    const loc = this.loc!;
    const anchor = loc.anchors[anchorId];
    if (!anchor) throw new Error(`${loc.id} has no anchor ${anchorId}`);
    const img = await this.images.load(`assets/char/${id}.webp`);
    const a: Actor = {
      id, img, rig: null, rigKey: '', x: anchor.x, y: anchor.y, h: anchor.h, anchor: anchorId, expr, pose: 'idle', poseT: 0,
      facing: 1, alpha: style === 'appear' ? 1 : 0, targetAlpha: 1, route: [], speed: 0, walking: false, walkPhase: 0,
      speaking: false, mouth: 0, mouthTarget: 0, syllT: 0, blinkT: 1 + (id.charCodeAt(2) % 3), blink: 0,
      seed: id.charCodeAt(1) * 7 + id.charCodeAt(2) * 13, settleT: 0, look: 0,
    };
    this.actors.set(id, a);
    if (style === 'walk' || style === 'door') {
      const from = this.entryPoint(anchorId, style === 'door');
      a.x = from.x; a.y = from.y; a.h = from.h;
      await new Promise<void>((res) => this.walkTo(a, [{ x: anchor.x, y: anchor.y, h: anchor.h }], res));
    } else {
      await new Promise<void>((res) => { a.onFaded = res; });
    }
  }

  /** Where someone walks in from: the doorway anchor for interiors, the nearest screen edge outdoors. */
  private entryPoint(anchorId: string, door: boolean): Anchor {
    const loc = this.loc!;
    const target = loc.anchors[anchorId]!;
    const doorway = loc.anchors['doorway'];
    if (doorway && anchorId !== 'doorway' && (door || loc.id.startsWith('home.'))) return doorway;
    if (anchorId === 'doorway' && loc.anchors['hall_far']) return loc.anchors['hall_far'];
    const left = target.x < STAGE_W / 2;
    return { x: left ? -target.h * 0.25 : STAGE_W + target.h * 0.25, y: target.y, h: target.h };
  }

  private walkTo(a: Actor, route: { x: number; y: number; h: number }[], done: () => void): void {
    a.route = route; a.walking = true; a.targetAlpha = 1; a.speed = 0; a.onArrive = done;
    if (this.settings.reducedMotion) { const last = route[route.length - 1]!; a.x = last.x; a.y = last.y; a.h = last.h; a.alpha = 1; a.route = []; a.walking = false; done(); }
  }

  async move(id: string, anchorId: string): Promise<void> {
    const a = this.actors.get(id); if (!a) return;
    const loc = this.loc!;
    const path = routeBetween(loc, a.anchor, anchorId).map((k) => loc.anchors[k]!);
    a.anchor = anchorId;
    await new Promise<void>((res) => this.walkTo(a, path.length ? path : [loc.anchors[anchorId]!], res));
  }

  async exit(id: string, style: string): Promise<void> {
    const a = this.actors.get(id); if (!a) return;
    if (style === 'walk' || style === 'door') {
      const to = this.entryPoint(a.anchor, style === 'door');
      await new Promise<void>((res) => this.walkTo(a, [to], res));
    }
    a.targetAlpha = 0;
    await new Promise<void>((res) => { a.onFaded = res; });
    this.actors.delete(id);
  }

  remove(id: string): void { this.actors.delete(id); }
  setExpr(id: string, expr: string): void { const a = this.actors.get(id); if (a) a.expr = expr; }
  setPose(id: string, pose: string): void { const a = this.actors.get(id); if (a) { a.pose = pose; a.poseT = 0; a.settleT = POSES[pose]?.settle ? 0.9 : 0; } }
  setLook(id: string, target: string): void {
    const a = this.actors.get(id); if (!a) return;
    if (target === 'player') a.look = 0;
    else if (target === 'away') a.look = a.x < STAGE_W / 2 ? -1 : 1;
    else { const b = this.actors.get(target); a.look = b ? Math.sign(b.x - a.x) : 0; }
  }
  speak(id: string | null, text = ''): void {
    for (const a of this.actors.values()) {
      const on = a.id === id;
      a.speaking = on;
      if (on) { a.syllT = 0; (a as any).text = text; (a as any).textPos = 0; }
    }
  }
  /** Lip sync from the text currently being revealed: vowels open, consonants and pauses close. */
  mouthFor(id: string, ch: string): void {
    const a = this.actors.get(id); if (!a) return;
    if (/[aeiouyáéíóú]/i.test(ch)) a.mouthTarget = /[ao]/i.test(ch) ? 1 : 0.7;
    else if (/[mbp]/i.test(ch)) a.mouthTarget = 0;
    else if (/[\s,.;:!?—-]/.test(ch)) a.mouthTarget = 0;
    else a.mouthTarget = 0.35;
  }
  stopSpeaking(): void { for (const a of this.actors.values()) { a.speaking = false; a.mouthTarget = 0; } }

  setProp(id: string, on: boolean): void {
    if (on) { this.props.add(id); const p = this.data.locations.props[id]; if (p && !this.propImgs.has(p.object)) void this.images.load(`assets/obj/${p.object}.webp`).then((i) => this.propImgs.set(p.object, i)); }
    else this.props.delete(id);
  }

  flashLightning(): void { if (!this.settings.reducedFlicker) this.flash = 1; else this.flash = 0.25; }
  cameraShake(amount = 1): void { if (!this.settings.reducedMotion) this.shake = Math.min(1.5, amount); }
  cameraZoom(z: number): void { this.zoomTarget = this.settings.reducedMotion ? 1 : z; }

  /** Screen-space rectangle of an actor (for clickable residents during roaming). */
  actorBox(id: string): [number, number, number, number] | null {
    const a = this.actors.get(id); if (!a) return null;
    const w = a.h * (a.img.width / a.img.height);
    return [a.x - w / 2, a.y - a.h, a.x + w / 2, a.y];
  }

  snapshotCast(): { who: string; anchor: string; expr: string; pose: string }[] {
    return [...this.actors.values()].filter((a) => a.targetAlpha > 0).map((a) => ({ who: a.id, anchor: a.anchor, expr: a.expr, pose: a.pose }));
  }

  // ------------------------------------------------------------------------------------- frame
  update(dt: number): void {
    this.t += dt;
    for (const a of this.actors.values()) {
      // walking along the route; scale follows the anchors (perspective) so feet stay on the ground
      if (a.route.length) {
        const tgt = a.route[0]!;
        const dx = tgt.x - a.x, dy = tgt.y - a.y;
        const dist = Math.hypot(dx, dy);
        a.speed = Math.min(a.speed + dt * 600, 150 * (a.h / 600) + 40);
        const stepLen = a.speed * dt;
        if (Math.abs(dx) > 1) a.facing = dx > 0 ? 1 : -1;
        if (dist <= stepLen) {
          a.x = tgt.x; a.y = tgt.y; a.h = tgt.h; a.route.shift();
        } else {
          const f = stepLen / dist;
          a.x += dx * f; a.y += dy * f; a.h += (tgt.h - a.h) * f;
        }
        a.walkPhase += dt * 6.5 * (a.speed / 160);
        if (!a.route.length) { a.walking = false; a.settleT = 0.6; const cb = a.onArrive; a.onArrive = undefined; cb?.(); }
      }
      // fades
      const fa = a.targetAlpha > a.alpha ? 1 : -1;
      if (a.alpha !== a.targetAlpha) {
        a.alpha = Math.max(0, Math.min(1, a.alpha + fa * dt * 2.6));
        if (Math.abs(a.alpha - a.targetAlpha) < 0.01) { a.alpha = a.targetAlpha; const cb = a.onFaded; a.onFaded = undefined; cb?.(); }
      } else if (a.onFaded) { const cb = a.onFaded; a.onFaded = undefined; cb(); }
      // blinking (random but deterministic per resident)
      const m = this.data.characters.characters.find((c) => c.id === a.id)!.motion;
      const ex = EXPRESSIONS[a.expr] ?? EXPRESSIONS.neutral!;
      a.blinkT -= dt * ex.blinkMul;
      if (a.blinkT <= 0) { a.blink = 1; a.blinkT = m.blinkMin + hash(a.seed + Math.floor(this.t)) * (m.blinkMax - m.blinkMin); }
      a.blink = Math.max(0, a.blink - dt * 7);
      // mouth easing
      if (!a.speaking) a.mouthTarget = 0;
      a.mouth += (a.mouthTarget - a.mouth) * Math.min(1, dt * 22);
      a.poseT += dt; a.settleT = Math.max(0, a.settleT - dt);
    }
    this.flash = Math.max(0, this.flash - dt * 2.2);
    this.shake = Math.max(0, this.shake - dt * 1.8);
    this.zoom += (this.zoomTarget - this.zoom) * Math.min(1, dt * 0.8);
    if (this.weather === 'storm' && Math.random() < dt * 0.05) this.flashLightning();
    if (this.light === 'flicker') this.flicker = this.settings.reducedFlicker ? 0.85 : 0.65 + 0.35 * Math.abs(Math.sin(this.t * 13) * Math.sin(this.t * 3.1 + 1));
    else this.flicker = 1;
    this.fade += (this.fadeTarget - this.fade) * Math.min(1, dt * 4);
  }

  draw(): void {
    const ctx = this.ctx;
    const s = this.canvas.width / STAGE_W;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.graded || !this.loc) return;
    const sh = this.shake * 9;
    const ox = sh ? (hash(this.t * 60) - 0.5) * sh : 0, oy = sh ? (hash(this.t * 60 + 7) - 0.5) * sh : 0;
    const z = this.zoom;
    ctx.setTransform(s * z, 0, 0, s * z, s * (ox - (z - 1) * STAGE_W / 2), s * (oy - (z - 1) * STAGE_H / 2));
    ctx.drawImage(this.graded, 0, 0);

    // depth-sorted drawables: actors by feet y, props by base y, occluders by baseY
    type D = { y: number; draw: () => void };
    const list: D[] = [];
    for (const a of this.actors.values()) if (a.alpha > 0.001) list.push({ y: a.y, draw: () => this.drawActor(a) });
    for (const id of this.props) {
      const p = this.data.locations.props[id];
      if (p && p.location === this.loc.id) list.push({ y: p.y, draw: () => this.drawProp(p) });
    }
    for (const o of this.loc.occluders) list.push({ y: o.baseY + 0.5, draw: () => this.drawOccluder(o.poly) });
    list.sort((p, q) => p.y - q.y);
    for (const d of list) d.draw();

    this.drawWeather(ctx);
    this.drawLight(ctx);
    if (this.flash > 0) { ctx.fillStyle = `rgba(220,230,255,${this.flash * (this.settings.reducedFlicker ? 0.25 : 0.65)})`; ctx.fillRect(0, 0, STAGE_W, STAGE_H); }
    if (this.fade > 0.003) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = `rgba(0,0,0,${this.fade})`; ctx.fillRect(0, 0, this.canvas.width, this.canvas.height); }
  }

  private drawOccluder(poly: number[]): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(poly[0]!, poly[1]!);
    for (let i = 2; i < poly.length; i += 2) ctx.lineTo(poly[i]!, poly[i + 1]!);
    ctx.closePath(); ctx.clip();
    ctx.drawImage(this.graded!, 0, 0);
    ctx.restore();
  }

  private drawProp(p: PropDef): void {
    const img = this.propImgs.get(p.object); if (!img) return;
    const h = p.w * (img.height / img.width);
    const ctx = this.ctx;
    ctx.save();
    if (this.grade) ctx.filter = this.grade.propFilter;
    this.contactShadow(p.x, p.y, p.w * 0.9, 0.5);
    ctx.drawImage(img, p.x - p.w / 2, p.y - h, p.w, h);
    ctx.restore();
  }

  private contactShadow(x: number, y: number, w: number, a: number): void {
    const ctx = this.ctx;
    const g = ctx.createRadialGradient(x, y, 0, x, y, w / 2);
    g.addColorStop(0, `rgba(10,6,8,${0.42 * a})`); g.addColorStop(1, 'rgba(10,6,8,0)');
    ctx.save(); ctx.translate(x, y); ctx.scale(1, 0.16); ctx.translate(-x, -y);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, w / 2, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }

  private drawActor(a: Actor): void {
    const tint = this.grade?.charTint ?? null;
    const key = a.id + '|' + tint;
    if (a.rigKey !== key) { a.rig = buildRig(a.img, this.rigLm[a.id]!, 1, tint); a.rigKey = key; }
    const r = a.rig!;
    const ctx = this.ctx;
    const motion = this.data.characters.characters.find((c) => c.id === a.id)!.motion;
    const ex = EXPRESSIONS[a.expr] ?? EXPRESSIONS.neutral!;
    const pose = POSES[a.walking ? 'walk' : a.pose] ?? POSES.idle!;
    const k = a.h / r.feetY;                     // stage px per sprite px (feet-to-top height)
    const rm = this.settings.reducedMotion ? 0.35 : 1;
    const t = this.t + a.seed;

    // breathing: chest strips rise; sway: lateral offset growing from the feet upward
    const breath = Math.sin(t * 2 * Math.PI * motion.breath * pose.breathRate) * pose.breath * rm;
    const swayAmp = motion.sway * pose.sway * rm;
    const sway = Math.sin(t * 0.9 * pose.swayRate) * swayAmp + Math.sin(t * 2.3 * pose.swayRate + 1) * swayAmp * 0.3;
    const shift = pose.shift ? Math.sin(t * 0.6 * motion.nervousRate) * pose.shift * rm : 0;
    const tremble = ex.tremble ? (hash(t * 40) - 0.5) * ex.tremble * 1.6 * rm : 0;
    const settle = a.settleT > 0 ? Math.sin(a.settleT * 14) * a.settleT * 3 * rm : 0;
    const bounce = a.walking ? Math.abs(Math.sin(a.walkPhase)) * 5 * rm : pose.bounce ? Math.max(0, Math.sin(a.poseT * 9)) * pose.bounce * 3 * Math.max(0, 1 - a.poseT) * rm : 0;
    const lean = (pose.lean + (a.walking ? 1.6 * a.facing : 0)) * rm;

    ctx.save();
    ctx.globalAlpha = a.alpha;
    this.contactShadow(a.x, a.y, a.h * (r.w / r.h) * 0.9, a.alpha);
    ctx.translate(a.x, a.y - bounce);
    ctx.scale(k, k);
    ctx.translate(-r.w / 2, -r.feetY);
    // strip-warped body
    const n = this.strips;
    const top = 0, bottom = r.feetY;
    const offsetAt = (y: number) => {
      const u = 1 - (y - top) / (bottom - top);   // 1 at the top, 0 at the feet
      return (sway + shift + tremble) * u * u + lean * u * 6 + settle * u;
    };
    const chestTop = r.neckY, chestBot = r.neckY + (r.feetY - r.neckY) * 0.32;
    const rise = (y: number) => (y <= chestBot ? breath * 1.2 * Math.min(1, Math.max(0, (chestBot - y) / (chestBot - chestTop))) : 0);
    for (let i = 0; i < n; i++) {
      const y0 = (r.h / n) * i, y1 = (r.h / n) * (i + 1);
      const dx = offsetAt((y0 + y1) / 2);
      const dy0 = -rise(y0), dy1 = -rise(y1);
      ctx.drawImage(r.body, 0, y0, r.w, y1 - y0 + 0.6, dx, y0 + dy0, r.w, y1 - y0 + 0.6 + (dy1 - dy0));
    }
    // head: follows the neck point of the warped body, tilts/nods/turns about the pivot
    const neckDx = offsetAt(r.neckY), neckDy = -rise(r.neckY);
    const speakNod = a.speaking ? Math.sin(t * 5.3) * 0.9 * rm : 0;
    const listenTilt = a.pose === 'listening' ? 2.5 : 0;
    const tilt = (ex.tilt + listenTilt + Math.sin(t * 0.7) * motion.headTilt * 0.6 * rm + speakNod) * Math.PI / 180;
    const yaw = (a.look !== 0 ? a.look : pose.headYaw) * 1;
    ctx.save();
    ctx.translate(r.pivotX + neckDx + yaw * 2.2, r.pivotY + neckDy + ex.lift * 0.4 + (a.pose === 'greet' ? Math.max(0, Math.sin(a.poseT * 6)) * 2 * Math.max(0, 1 - a.poseT) : 0));
    ctx.rotate(tilt);
    if (yaw) ctx.scale(1 - Math.abs(yaw) * 0.035, 1);
    ctx.translate(-r.pivotX, -r.pivotY);
    ctx.drawImage(r.head, 0, 0);
    this.drawFace(a, r, ex);
    ctx.restore();
    ctx.restore();
  }

  private drawFace(a: Actor, r: RigLayers, ex: (typeof EXPRESSIONS)[string]): void {
    const ctx = this.ctx;
    // blush / pallor / tears
    if (ex.blush > 0) {
      for (const e of r.eyes) {
        const g = ctx.createRadialGradient(e.x, e.y + e.h * 2.6, 0, e.x, e.y + e.h * 2.6, e.w * 1.3);
        g.addColorStop(0, `rgba(214,92,96,${0.32 * ex.blush})`); g.addColorStop(1, 'rgba(214,92,96,0)');
        ctx.fillStyle = g; ctx.fillRect(e.x - e.w * 1.5, e.y, e.w * 3, e.h * 5);
      }
    }
    // eyelids: base openness from the expression, plus blink
    const lid = Math.max(0, Math.min(1, ex.lid + a.blink * (1 - ex.lid)));
    if (lid > 0.02) {
      for (const e of r.eyes) {
        ctx.fillStyle = e.lid;
        const hh = (e.h + 2) * lid;
        ctx.beginPath();
        ctx.ellipse(e.x, e.y - e.h / 2 - 1 + hh / 2, e.w / 2 + 1.2, Math.max(0.6, hh / 2 + 0.6), 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (ex.tears > 0) {
      ctx.strokeStyle = 'rgba(210,230,245,0.55)'; ctx.lineWidth = 0.9;
      for (const e of r.eyes) { ctx.beginPath(); ctx.moveTo(e.x + e.w * 0.2, e.y + e.h * 0.6); ctx.lineTo(e.x + e.w * 0.25, e.y + e.h * 3.5); ctx.stroke(); }
    }
    // mouth parting (speech and open expressions)
    const open = Math.max(a.mouth, ex.mouthRest);
    if (open > 0.04) {
      const m = r.mouth;
      ctx.fillStyle = 'rgb(105,48,44)';
      ctx.beginPath();
      ctx.ellipse(m.x, m.y + m.w * 0.12 * open, m.w * 0.28, Math.max(0.5, m.w * 0.2 * open), 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawWeather(ctx: CanvasRenderingContext2D): void {
    const w = this.weather;
    const outdoor = this.loc?.id === 'street';
    if (w === 'rain' || w === 'storm') {
      ctx.save();
      const a = outdoor ? (w === 'storm' ? 0.42 : 0.3) : 0.16;
      ctx.strokeStyle = `rgba(200,210,230,${a})`; ctx.lineWidth = outdoor ? 1.4 : 1;
      ctx.beginPath();
      for (const d of this.rain) {
        const y = (d.y + this.t * d.s) % (STAGE_H + 40) - 20;
        const x = (d.x + this.t * d.s * 0.18) % STAGE_W;
        if (!outdoor && !this.inWindow(x, y)) continue;
        ctx.moveTo(x, y); ctx.lineTo(x - d.l * 0.18, y - d.l);
      }
      ctx.stroke(); ctx.restore();
    }
    if (w === 'fog') {
      const g = ctx.createLinearGradient(0, STAGE_H * 0.3, 0, STAGE_H);
      g.addColorStop(0, 'rgba(215,215,220,0.05)'); g.addColorStop(0.6, 'rgba(215,215,220,0.32)'); g.addColorStop(1, 'rgba(215,215,220,0.18)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    }
  }

  private inWindow(x: number, y: number): boolean {
    for (const p of this.loc!.windows) if (x >= p[0]! && x <= p[2]! && y >= p[1]! && y <= p[5]!) return true;
    return false;
  }

  private drawLight(ctx: CanvasRenderingContext2D): void {
    if (this.light === 'on' && this.flicker === 1) return;
    if (this.light === 'off' || this.light === 'lamp') {
      // power cut: near-black, a torch circle that follows the pointer (or centre)
      ctx.save();
      ctx.fillStyle = 'rgba(4,5,10,0.86)';
      ctx.beginPath(); ctx.rect(0, 0, STAGE_W, STAGE_H);
      ctx.arc(this.torch.x, this.torch.y, this.light === 'lamp' ? 420 : 210, 0, Math.PI * 2, true);
      ctx.fill('evenodd');
      const g = ctx.createRadialGradient(this.torch.x, this.torch.y, 60, this.torch.x, this.torch.y, this.light === 'lamp' ? 420 : 210);
      g.addColorStop(0, 'rgba(4,5,10,0)'); g.addColorStop(1, 'rgba(4,5,10,0.86)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(this.torch.x, this.torch.y, this.light === 'lamp' ? 421 : 211, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    } else if (this.flicker < 1) {
      ctx.fillStyle = `rgba(0,0,0,${1 - this.flicker})`; ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    }
  }
}

/** Shortest route along the location's walk paths (anchor graph); empty if there is none. */
export function routeBetween(loc: LocationDef, from: string, to: string): string[] {
  if (from === to) return [];
  const adj = new Map<string, string[]>();
  for (const [p, q] of loc.paths as [string, string][]) {
    adj.set(p, [...(adj.get(p) ?? []), q]); adj.set(q, [...(adj.get(q) ?? []), p]);
  }
  const prev = new Map<string, string>([[from, '']]);
  const queue = [from];
  while (queue.length) {
    const c = queue.shift()!;
    if (c === to) break;
    for (const n of adj.get(c) ?? []) if (!prev.has(n)) { prev.set(n, c); queue.push(n); }
  }
  if (!prev.has(to)) return [to];
  const path: string[] = [];
  for (let c = to; c !== from; c = prev.get(c)!) path.unshift(c);
  return path;
}

function hash(n: number): number { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); }
