// Time-of-day and weather grading. Each location has ONE painted state (street: day; living room
// and kitchen: night; bedroom: morning). Other times are produced here by colour grading the
// painting and re-lighting its windows and lamps, never by inventing new background art.
import type { LocationDef, Phase, Weather } from '../narrative/types.ts';

export interface Grade {
  paint(g: CanvasRenderingContext2D, loc: LocationDef): void;
  charTint: string | null;    // multiply colour for characters and their eyelids
  propFilter: string;         // CSS filter for props drawn into the scene
  key: string;
}

const NATIVE: Record<string, Phase> = { 'home.living': 'night', 'home.kitchen': 'night', 'home.bedroom': 'morning', street: 'afternoon' };

interface Look { mul: string | null; mulAlpha: number; add: string | null; addAlpha: number; windows: string | null; windowAlpha: number; lamps: boolean; vignette: number; tint: string | null; filter: string }

function look(locId: string, time: Phase, weather: Weather): Look {
  const L: Look = { mul: null, mulAlpha: 0, add: null, addAlpha: 0, windows: null, windowAlpha: 0, lamps: false, vignette: 0.25, tint: null, filter: 'none' };
  const native = NATIVE[locId];
  if (locId === 'street') {
    if (time === 'morning') Object.assign(L, { mul: '#f3e2c6', mulAlpha: 1, add: '#ffd9a0', addAlpha: 0.06, tint: '#fff1dc', filter: 'sepia(0.08) brightness(1.02)' });
    if (time === 'evening') Object.assign(L, { mul: '#c08a6a', mulAlpha: 1, add: '#ff9a50', addAlpha: 0.07, windows: '#ffcf7a', windowAlpha: 0.55, lamps: true, vignette: 0.42, tint: '#e0b294', filter: 'sepia(0.25) brightness(0.8)' });
    if (time === 'night') Object.assign(L, { mul: '#3a4566', mulAlpha: 1, windows: '#ffc46a', windowAlpha: 0.85, lamps: true, vignette: 0.6, tint: '#6d7898', filter: 'brightness(0.42) saturate(0.7) hue-rotate(-8deg)' });
  } else if (locId === 'home.bedroom') {
    if (time === 'afternoon') Object.assign(L, { mul: '#f2ece2', mulAlpha: 1, tint: '#f8f2e8', filter: 'brightness(0.98)' });
    if (time === 'evening') Object.assign(L, { mul: '#b9876e', mulAlpha: 1, add: '#ff9050', addAlpha: 0.05, windows: '#5c4a6e', windowAlpha: 0.45, vignette: 0.45, tint: '#d8a88e', filter: 'sepia(0.3) brightness(0.75)' });
    if (time === 'night') Object.assign(L, { mul: '#46506e', mulAlpha: 1, windows: '#1b2236', windowAlpha: 0.75, lamps: true, vignette: 0.65, tint: '#7c84a2', filter: 'brightness(0.45) saturate(0.6)' });
  } else if (native === 'night') {
    // living room / kitchen are painted at night; evening is slightly warmer and lighter
    if (time === 'evening') Object.assign(L, { add: '#ffb070', addAlpha: 0.07, windows: '#4c3d5a', windowAlpha: 0.35, tint: '#f2dccb', filter: 'sepia(0.15) brightness(0.92)', vignette: 0.3 });
    else Object.assign(L, { tint: '#d9cfc8', filter: 'brightness(0.85)', vignette: 0.35 });
  }
  if (weather === 'overcast') { L.add = '#9aa3ad'; L.addAlpha = Math.max(L.addAlpha, 0.08); L.filter += ' saturate(0.8)'; L.tint = L.tint ?? '#e6e8ea'; }
  if (weather === 'rain' || weather === 'storm') {
    L.mul = L.mul ?? '#aeb6c4'; L.mulAlpha = Math.max(L.mulAlpha, 0.75); L.vignette += 0.12;
    L.tint = L.tint ?? '#c6ccd8'; L.filter += ' saturate(0.75)';
    if (weather === 'storm') { L.vignette += 0.1; }
  }
  if (weather === 'fog') { L.add = '#d8d8de'; L.addAlpha = 0.14; L.tint = L.tint ?? '#e2e2e6'; L.filter += ' contrast(0.85)'; }
  return L;
}

export function gradeFor(loc: LocationDef, time: Phase, weather: Weather): Grade {
  const L = look(loc.id, time, weather);
  return {
    key: `${loc.id}|${time}|${weather}`,
    charTint: L.tint,
    propFilter: L.filter,
    paint(g, l) {
      const W = g.canvas.width, H = g.canvas.height;
      if (L.mul) { g.globalCompositeOperation = 'multiply'; g.globalAlpha = L.mulAlpha; g.fillStyle = L.mul; g.fillRect(0, 0, W, H); }
      g.globalAlpha = 1;
      if (L.add) { g.globalCompositeOperation = 'screen'; g.globalAlpha = L.addAlpha; g.fillStyle = L.add; g.fillRect(0, 0, W, H); }
      g.globalAlpha = 1;
      // windows: outdoors they glow (lit rooms); indoors they show the sky outside
      if (L.windows) {
        const outdoor = l.id === 'street';
        g.globalCompositeOperation = outdoor ? 'screen' : 'multiply';
        for (const p of l.windows) {
          g.globalAlpha = L.windowAlpha;
          g.fillStyle = L.windows;
          g.beginPath(); g.moveTo(p[0]!, p[1]!);
          for (let i = 2; i < p.length; i += 2) g.lineTo(p[i]!, p[i + 1]!);
          g.closePath(); g.fill();
          if (outdoor) {
            const cx = (p[0]! + p[2]!) / 2, cy = (p[1]! + p[5]!) / 2, r = Math.max(40, (p[2]! - p[0]!) * 1.6);
            const rg = g.createRadialGradient(cx, cy, 0, cx, cy, r);
            rg.addColorStop(0, 'rgba(255,190,110,0.28)'); rg.addColorStop(1, 'rgba(255,190,110,0)');
            g.globalAlpha = L.windowAlpha; g.fillStyle = rg; g.fillRect(cx - r, cy - r, r * 2, r * 2);
          }
        }
      }
      g.globalAlpha = 1;
      if (L.lamps && l.lamps) {
        g.globalCompositeOperation = 'screen';
        for (const [x, y, r] of l.lamps as [number, number, number][]) {
          const rg = g.createRadialGradient(x, y, 0, x, y, r * 2.2);
          rg.addColorStop(0, 'rgba(255,214,150,0.75)'); rg.addColorStop(0.25, 'rgba(255,190,120,0.3)'); rg.addColorStop(1, 'rgba(255,190,120,0)');
          g.fillStyle = rg; g.fillRect(x - r * 2.2, y - r * 2.2, r * 4.4, r * 4.4);
          // pool of light on the pavement below the lamp
          const py = Math.min(H - 20, y + r * 3.4);
          const pg = g.createRadialGradient(x, py, 0, x, py, r * 1.8);
          pg.addColorStop(0, 'rgba(255,200,130,0.22)'); pg.addColorStop(1, 'rgba(255,200,130,0)');
          g.save(); g.translate(x, py); g.scale(1, 0.35); g.translate(-x, -py); g.fillStyle = pg; g.beginPath(); g.arc(x, py, r * 1.8, 0, Math.PI * 2); g.fill(); g.restore();
        }
      }
      // vignette
      g.globalCompositeOperation = 'source-over';
      const vg = g.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.72);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, `rgba(8,4,8,${L.vignette})`);
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
    },
  };
}
