// The script VM: executes compiled episode instructions against the player state and a presenter.
// It never touches the DOM; the presenter (src/game.ts) decides how each instruction looks.
import type { EpisodeDef, Op, Phase, Weather } from './types.ts';
import type { GameStateData, Rules } from './state.ts';

export interface Presenter {
  scene(loc: string, time: Phase, weather: Weather): Promise<void>;
  line(kind: 'say' | 'narr' | 'think' | 'you' | 'voice', text: string, who?: string, expr?: string, pose?: string): Promise<void>;
  choice(prompt: string | undefined, options: { label: string; index: number }[]): Promise<number>;
  examine(prompt: string | undefined, spots: { spot: string; label: string; leave: boolean; index: number; seen: boolean }[]): Promise<number>;
  stageOp(op: Op): Promise<void>;         // enter / exit / move / pose / face / look / prop / light / camera / phone / time / kill / depart / return
  sound(op: Op): void;                    // music / ambience / sfx / jumpscare
  card(text: string, sub?: string): Promise<void>;
  wait(seconds: number): Promise<void>;
  inspect(ref: string, caption?: string): Promise<void>;
  evidence(id: string): Promise<void>;
  memory(key: string, text: string): void;
  puzzle(id: string): Promise<void>;
  roam(phase: Phase): Promise<void>;
  namePrompt(): Promise<void>;
  checkpoint(pos: Position): Promise<void>;
  hideUi(): void;
  ending(): Promise<void>;
}

export interface Position { episode: string; node: string; op: number }

export class Runner {
  readonly ep: EpisodeDef;
  readonly state: GameStateData;
  readonly rules: Rules;
  readonly p: Presenter;
  node: string;
  op: number;
  finished = false;
  private stopped = false;

  constructor(ep: EpisodeDef, state: GameStateData, rules: Rules, p: Presenter, at?: { node: string; op: number }) {
    this.ep = ep; this.state = state; this.rules = rules; this.p = p;
    this.node = at?.node ?? 'start';
    this.op = at?.op ?? 0;
  }

  stop(): void { this.stopped = true; }
  get position(): Position { return { episode: this.ep.id, node: this.node, op: this.op }; }

  private jump(target: string): void {
    if (!this.ep.nodes[target]) throw new Error(`${this.ep.id}: unknown node ${target}`);
    this.node = target; this.op = 0;
  }

  /** Runs until 'end' (returns 'end'), 'ending' (returns 'ending') or stop() (returns 'stopped'). */
  async run(): Promise<'end' | 'ending' | 'stopped'> {
    const S = this.state, R = this.rules;
    while (!this.stopped) {
      const node = this.ep.nodes[this.node]!;
      if (this.op >= node.ops.length) {
        const i = this.ep.order.indexOf(this.node);
        const next = this.ep.order[i + 1];
        if (!next) throw new Error(`${this.ep.id}: fell off the end at ${this.node}`);
        this.jump(next);
        continue;
      }
      const op = node.ops[this.op]!;
      this.op++;
      switch (op.op) {
        case 'scene': await this.p.scene(op.loc!, op.time!, op.weather!); break;
        case 'say': await this.p.line('say', op.text!, op.who, op.expr, op.pose); break;
        case 'narr': case 'think': case 'you': await this.p.line(op.op, op.text!); break;
        case 'voice': await this.p.line('voice', op.text!, op.who); break;
        case 'music': case 'ambience': case 'sfx': case 'jumpscare': this.p.sound(op); break;
        case 'enter': case 'exit': case 'move': case 'pose': case 'face': case 'look': case 'prop':
        case 'light': case 'camera': case 'phone': case 'time': await this.p.stageOp(op); break;
        case 'kill':
          if (!S.dead.includes(op.who!)) S.dead.push(op.who!);
          await this.p.stageOp(op); break;
        case 'depart':
          if (!S.departed.includes(op.who!)) S.departed.push(op.who!);
          await this.p.stageOp(op); break;
        case 'return':
          S.departed = S.departed.filter((x) => x !== op.who);
          await this.p.stageOp(op); break;
        case 'set': R.apply(S, op.effects); break;
        case 'evidence':
          if (!S.evidence.includes(op.id!)) { S.evidence.push(op.id!); await this.p.evidence(op.id!); }
          break;
        case 'memory':
          S.memory[op.key!] = op.text!; S.vars['mem.' + op.key] = 'true';
          this.p.memory(op.key!, op.text!); break;
        case 'card': await this.p.card(op.text!, op.sub); break;
        case 'wait': await this.p.wait(op.seconds!); break;
        case 'inspect': await this.p.inspect(op.ref!, op.caption); break;
        case 'nameprompt': await this.p.namePrompt(); break;
        case 'hide_ui': this.p.hideUi(); break;
        case 'checkpoint': await this.p.checkpoint(this.position); break;
        case 'if':
          if (R.test(S, op.cond)) this.jump(op.target!);
          else if (op.else) this.jump(op.else);
          break;
        case 'goto': this.jump(op.target!); break;
        case 'choice': {
          const avail = op.options!.map((o, index) => ({ o, index })).filter(({ o }) => R.test(S, o.cond));
          if (avail.length === 0) throw new Error(`${this.ep.id}:${op.line}: no available option`);
          const pick = await this.p.choice(op.prompt, avail.map(({ o, index }) => ({ label: o.label, index })));
          const o = op.options![pick]!;
          R.apply(S, o.effects);
          this.jump(o.target);
          break;
        }
        case 'examine': {
          const avail = op.spots!.map((o, index) => ({ o, index })).filter(({ o }) => R.test(S, o.cond));
          const pick = await this.p.examine(op.prompt, avail.map(({ o, index }) => ({
            spot: o.spot, label: o.label, leave: o.leave, index, seen: R.get(S, 'vis.' + o.target) === 'true',
          })));
          const o = op.spots![pick]!;
          R.apply(S, o.effects);
          R.assign(S, 'vis.' + o.target, '=', 'true');
          this.jump(o.target);
          break;
        }
        case 'puzzle': {
          await this.p.puzzle(op.id!);
          const pz = R.data.puzzles.puzzles.find((x) => x.id === op.id);
          for (const r of pz?.reward ?? []) if (!S.evidence.includes(r)) { S.evidence.push(r); await this.p.evidence(r); }
          R.assign(S, 'puz.' + op.id, '=', 'true');
          this.jump(op.target!);
          break;
        }
        case 'roam': await this.p.roam(op.phase!); this.jump(op.target!); break;
        case 'end': this.finished = true; return 'end';
        case 'ending': await this.p.ending(); this.finished = true; return 'ending';
        default: throw new Error(`${this.ep.id}:${op.line}: unknown op ${op.op}`);
      }
    }
    return 'stopped';
  }
}
