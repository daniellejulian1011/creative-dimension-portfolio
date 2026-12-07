// Player state and its rules. The semantics MUST match narrative-tools/Simulation/SimState.cs
// (values are strings, like in the simulator, so comparisons behave identically on both sides).
import type { Effect, Expr, NarrativeData } from './types.ts';

export interface GameStateData {
  vars: Record<string, string>;
  evidence: string[];
  dead: string[];
  departed: string[];
  memory: Record<string, string>;   // key → the line the player can review in the notebook
  heard: string[];                   // ambient lines already heard ("C01:3")
  endingsSeen?: string[];
}

export function emptyState(): GameStateData {
  return { vars: {}, evidence: [], dead: [], departed: [], memory: {}, heard: [] };
}

export class Rules {
  readonly data: NarrativeData;
  private readonly concl: Map<string, string[]>;
  private readonly charIds: string[];
  constructor(data: NarrativeData) {
    this.data = data;
    this.concl = new Map(data.evidence.conclusions.map((c) => [c.id, c.requires]));
    this.charIds = data.characters.characters.map((c) => c.id);
  }

  get(s: GameStateData, name: string): string {
    if (name in s.vars) return s.vars[name]!;
    const def = this.data.variables.variables[name];
    if (def) return lit(def.init);
    if (name.startsWith('rel.')) return '0';
    if (/^(flag|mem|puz|vis)\./.test(name)) return 'false';
    switch (name) {
      case 'caseStrength': return String(this.caseStrength(s));
      case 'allies': return String(this.allies(s));
      case 'evidenceCount': return String(s.evidence.length);
      default: return name; // enum literal
    }
  }

  caseStrength(s: GameStateData): number {
    let n = 0;
    for (const req of this.concl.values()) if (req.every((r) => s.evidence.includes(r))) n++;
    return n;
  }

  conclusions(s: GameStateData): string[] {
    return [...this.concl.entries()].filter(([, req]) => req.every((r) => s.evidence.includes(r))).map(([id]) => id);
  }

  corroborations(s: GameStateData): string[] {
    return this.data.evidence.corroborations.filter((c) => c.facts.every((f) => s.evidence.includes(f))).map((c) => c.id);
  }

  allies(s: GameStateData): number {
    return this.charIds.filter((c) => c !== 'C01' && !s.dead.includes(c) && Number(this.get(s, 'rel.' + c)) >= 2).length;
  }

  assign(s: GameStateData, target: string, op: string, value: string): void {
    let result = value;
    if (op !== '=') {
      const cur = Number(this.get(s, target));
      const d = Number(value);
      result = fmt(op === '+=' ? cur + d : cur - d);
    }
    if (target.startsWith('rel.')) {
      const r = this.data.variables.relationship;
      result = fmt(clamp(Number(result), r.min, r.max));
    } else {
      const def = this.data.variables.variables[target];
      if (def?.type === 'int') result = fmt(clamp(Number(result), def.min!, def.max!));
    }
    s.vars[target] = result;
  }

  apply(s: GameStateData, effects: Effect[] | undefined): void {
    if (!effects) return;
    for (const e of effects) this.assign(s, e.target, e.op, this.eval(s, e.value));
  }

  eval(s: GameStateData, e: Expr): string {
    switch (e.t) {
      case 'num': return fmt(e.v);
      case 'str': return e.v;
      case 'bool': return e.v ? 'true' : 'false';
      case 'var': return this.get(s, e.name);
      case 'not': return truthy(this.eval(s, e.a)) ? 'false' : 'true';
      case 'bin':
        return e.op === '&&'
          ? (truthy(this.eval(s, e.a)) && truthy(this.eval(s, e.b)) ? 'true' : 'false')
          : (truthy(this.eval(s, e.a)) || truthy(this.eval(s, e.b)) ? 'true' : 'false');
      case 'cmp': {
        const a = this.eval(s, e.a), b = this.eval(s, e.b);
        const x = num(a), y = num(b);
        const n = x !== null && y !== null;
        let r = false;
        switch (e.op) {
          case '==': r = n ? x === y : a === b; break;
          case '!=': r = n ? x !== y : a !== b; break;
          case '>=': r = n && x! >= y!; break;
          case '<=': r = n && x! <= y!; break;
          case '>': r = n && x! > y!; break;
          case '<': r = n && x! < y!; break;
        }
        return r ? 'true' : 'false';
      }
      case 'fn': {
        const arg = e.args[0]!;
        let r = false;
        switch (e.name) {
          case 'has': r = s.evidence.includes(arg); break;
          case 'concl': r = (this.concl.get(arg) ?? ['?']).every((x) => s.evidence.includes(x)); break;
          case 'alive': r = !s.dead.includes(arg); break;
          case 'puzzle': r = this.get(s, 'puz.' + arg) === 'true'; break;
          case 'visited': r = this.get(s, 'vis.' + arg) === 'true'; break;
          case 'episodeDone': r = true; break;
          case 'corroborated': r = this.data.evidence.corroborations.some((c) => c.id === arg && c.facts.every((f) => s.evidence.includes(f))); break;
        }
        return r ? 'true' : 'false';
      }
    }
  }

  test(s: GameStateData, e: Expr | undefined): boolean {
    return e === undefined || truthy(this.eval(s, e));
  }
}

export function truthy(v: string): boolean {
  return !(v === 'false' || v === '0' || v === 'none' || v === '');
}

function lit(v: string | number | boolean): string {
  return typeof v === 'boolean' ? (v ? 'true' : 'false') : typeof v === 'number' ? fmt(v) : v;
}
function clamp(v: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, v)); }
// Matches .NET's double.ToString(InvariantCulture) for the integers the scripts use.
function fmt(n: number): string { return Number.isInteger(n) ? String(n) : String(+n.toFixed(6)); }
function num(s: string): number | null {
  if (s.trim() === '' || !/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s.trim())) return null;
  return Number(s);
}
