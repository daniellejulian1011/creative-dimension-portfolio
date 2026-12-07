// Ending selection. MUST stay identical to narrative-tools/Simulation/EndingEvaluator.cs —
// both are checked against tests/fixtures/ending-cases.json.
import type { GameStateData, Rules } from './state.ts';

export interface EndingInputs {
  playerDead: boolean; leftEarly: boolean; leftAfter: boolean; accused: string; accusedPublic: boolean; wrongRetracted: boolean;
  marisolFate: string; simonAlive: boolean; juneAlive: boolean; caseStrength: number; community: number; allies: number;
  theoTestifies: boolean; toldGarrow: boolean; warnedSimon: boolean; warnedJune: boolean;
}

export const ALL_ENDINGS = [
  'daylight', 'on_record', 'together', 'still_standing', 'afterward',
  'forwarding_address', 'open_case', 'unfinished', 'for_sale', 'somewhere_else',
  'another_name', 'wrong_person', 'too_late', 'unbelieved', 'business_as_usual',
] as const;
export type EndingId = (typeof ALL_ENDINGS)[number];

export function evaluateEnding(i: EndingInputs): EndingId {
  if (i.playerDead) return 'another_name';
  if (i.leftEarly) return 'forwarding_address';
  if (i.accusedPublic && i.accused !== 'C01' && i.accused !== 'none' && !i.wrongRetracted) return 'wrong_person';
  if (i.accused === 'C01') {
    if (i.marisolFate === 'dead') return 'unfinished';
    if (!i.simonAlive || !i.juneAlive) return 'too_late';
    if (i.caseStrength <= 2 && i.community <= 2) return 'unbelieved';
    if (i.caseStrength <= 2) return 'open_case';
    if (i.caseStrength >= 6 && i.theoTestifies && i.community >= 4) return 'afterward';
    if (i.caseStrength >= 6 && i.toldGarrow) return 'on_record';
    if (i.community >= 4 && i.allies >= 4) return 'together';
    if (i.warnedSimon && i.warnedJune) return 'still_standing';
    return 'daylight';
  }
  if (i.leftAfter) return 'somewhere_else';
  if (i.community <= 1) return 'for_sale';
  return 'business_as_usual';
}

export function endingInputs(s: GameStateData, r: Rules): EndingInputs {
  const b = (n: string) => r.get(s, n) === 'true';
  const n = (k: string) => Math.trunc(Number(r.get(s, k)));
  return {
    playerDead: b('playerDead'), leftEarly: b('leftEarly'), leftAfter: b('leftAfter'), accused: r.get(s, 'accused'),
    accusedPublic: b('accusedPublic'), wrongRetracted: b('wrongRetracted'), marisolFate: r.get(s, 'marisolFate'),
    simonAlive: b('simonAlive') && !s.dead.includes('C06'), juneAlive: b('juneAlive') && !s.dead.includes('C05'),
    caseStrength: r.caseStrength(s), community: n('community'), allies: r.allies(s),
    theoTestifies: b('theoTestifies'), toldGarrow: b('toldGarrow'), warnedSimon: b('warnedSimon'), warnedJune: b('warnedJune'),
  };
}
