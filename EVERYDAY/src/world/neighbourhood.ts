// Deterministic neighbourhood simulation: who is where, from authored weekly routines plus the
// story state (deaths, departures). No randomness: the same save always shows the same street.
import type { AmbientLine, NarrativeData, Overheard, Phase } from '../narrative/types.ts';
import type { GameStateData } from '../narrative/state.ts';

export interface Placement { who: string; place: string; anchor?: string }

export function dayType(data: NarrativeData, day: string): string {
  const name = day.split(' ')[0] ?? '';
  return data.schedules.dayTypes[name] ?? 'weekday';
}

/** Where every resident is at a given day and phase. Dead residents are nowhere; departed ones are 'away'. */
export function whereabouts(data: NarrativeData, s: GameStateData, day: string, phase: Phase): Placement[] {
  const dt = dayType(data, day);
  const out: Placement[] = [];
  for (const c of data.characters.characters) {
    if (s.dead.includes(c.id)) continue;
    if (s.departed.includes(c.id)) { out.push({ who: c.id, place: 'away' }); continue; }
    const place = data.schedules.characters[c.id]?.[dt]?.[phase] ?? 'home';
    if (place.startsWith('street:')) out.push({ who: c.id, place: 'street', anchor: place.slice(7) });
    else out.push({ who: c.id, place });
  }
  return out;
}

/** The residents visible on Juniper Way, at most `max`, never two on one anchor. */
export function onStreet(data: NarrativeData, s: GameStateData, day: string, phase: Phase, max = 4): Placement[] {
  const used = new Set<string>();
  const res: Placement[] = [];
  for (const p of whereabouts(data, s, day, phase)) {
    if (p.place !== 'street' || !p.anchor || used.has(p.anchor)) continue;
    used.add(p.anchor);
    res.push(p);
    if (res.length >= max) break;
  }
  return res;
}

/** The newest ambient line this resident has not said yet in this playthrough, or null. */
export function ambientLine(data: NarrativeData, s: GameStateData, who: string, episode: number, phase: Phase): { key: string; line: AmbientLine } | null {
  const lines = data.ambient.characters[who] ?? [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    const key = `${who}:${i}`;
    if (s.heard.includes(key)) continue;
    if (episode < l.from || episode > l.to) continue;
    if (l.phases && !l.phases.includes(phase)) continue;
    if (l.mem && s.vars['mem.' + l.mem] !== 'true') continue;
    return { key, line: l };
  }
  return null;
}

/** An overheard conversation whose residents are all around (on the street, or at home and able to step out). */
export function overheard(data: NarrativeData, s: GameStateData, available: string[], episode: number, phase: Phase): { key: string; conv: Overheard } | null {
  for (let i = 0; i < data.ambient.overheard.length; i++) {
    const o = data.ambient.overheard[i]!;
    const key = `overheard:${i}`;
    if (s.heard.includes(key)) continue;
    if (episode < o.from || episode > o.to || o.phase !== phase) continue;
    if (!o.cast.every((c) => available.includes(c))) continue;
    return { key, conv: o };
  }
  return null;
}

export function streetMood(data: NarrativeData, episode: number): string | null {
  return data.ambient.street.find((x) => episode >= x.from && episode <= x.to)?.text ?? null;
}
