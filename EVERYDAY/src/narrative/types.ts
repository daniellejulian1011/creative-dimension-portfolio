// Shapes of content/compiled/narrative.json (written by the C# compiler, format 3).

export type Expr =
  | { t: 'bin'; op: '&&' | '||'; a: Expr; b: Expr }
  | { t: 'not'; a: Expr }
  | { t: 'cmp'; op: '==' | '!=' | '>=' | '<=' | '>' | '<'; a: Expr; b: Expr }
  | { t: 'var'; name: string }
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'fn'; name: string; args: string[] };

export interface Effect { target: string; op: '=' | '+=' | '-='; value: Expr }

export interface ChoiceOption { label: string; target: string; cond?: Expr; effects?: Effect[]; line: number }
export interface ExamineSpot extends ChoiceOption { spot: string; leave: boolean }

/** One instruction. Fields depend on `op`; see docs/NARRATIVE_FORMAT.md. */
export interface Op {
  op: string;
  line: number;
  who?: string;
  text?: string;
  expr?: string;
  pose?: string;
  loc?: string;
  time?: Phase;
  weather?: Weather;
  id?: string;
  arg?: string;
  anchor?: string;
  style?: string;
  state?: string;
  target?: string;
  else?: string;
  prompt?: string;
  options?: ChoiceOption[];
  spots?: ExamineSpot[];
  effects?: Effect[];
  cond?: Expr;
  key?: string;
  seconds?: number;
  phase?: Phase;
  sub?: string;
  on?: boolean;
  ref?: string;
  caption?: string;
  mode?: string;
}

export interface NodeDef { flashback: boolean; ops: Op[] }
export interface EpisodeDef {
  id: string; title: string; season: number; number: number; day: string; summary: string;
  order: string[]; nodes: Record<string, NodeDef>;
}

export type Phase = 'morning' | 'afternoon' | 'evening' | 'night';
export type Weather = 'clear' | 'overcast' | 'rain' | 'storm' | 'fog';

export interface Motion { breath: number; sway: number; nervousRate: number; blinkMin: number; blinkMax: number; headTilt: number; style: string }
export interface CharacterDef { id: string; name: string; short: string; age: number; home: string; occupation: string; accent: string; motion: Motion }

export interface Anchor { x: number; y: number; h: number }
export interface Occluder { id: string; baseY: number; poly: number[] }
export interface LocationDef {
  id: string; name: string; art: string; times: Phase[]; windows: number[][]; lamps?: number[][];
  anchors: Record<string, Anchor>; paths: string[][]; occluders: Occluder[]; hotspots: Record<string, [number, number, number, number]>;
}
export interface PropDef { object: string; location: string; x: number; y: number; w: number }

export interface EvidenceDef { id: string; kind: 'observation' | 'testimony'; title: string; art?: string; about?: string[]; source: string; text: string }
export interface ConclusionDef { id: string; title: string; text?: string; requires: string[] }
export interface CorroborationDef { id: string; facts: string[]; statement: string }

export interface EndingDef {
  id: string; number: number; title: string; type: 'good' | 'neutral' | 'bad'; teaser: string;
  tableau: { loc: string; time: Phase; weather: Weather; grade: string; props: string[]; cast: [string, string, string][]; inspect?: string; caption: string };
  music: { key: string; mode: string; tempo: number; motif: string; voice: string; [k: string]: unknown };
  credits: { style: string; tone: string };
  epilogue: string[];
  outcomes: { who: string; text: string; cond?: string }[];
}

export interface VariableDef { type: 'int' | 'bool' | 'enum'; min?: number; max?: number; init: string | number | boolean; values?: string[] }

export interface AmbientLine { from: number; to: number; phases?: Phase[]; mem?: string; expr?: string; pose?: string; text: string }
export interface Overheard { from: number; to: number; phase: Phase; cast: string[]; lines: [string, string][] }

export interface NarrativeData {
  characters: { referenceHeightPx: number; characters: CharacterDef[]; offscreen: { id: string; name: string; short: string }[] };
  locations: { artSize: [number, number]; locations: LocationDef[]; props: Record<string, PropDef> };
  evidence: { evidence: EvidenceDef[]; conclusions: ConclusionDef[]; corroborations: CorroborationDef[] };
  puzzles: { puzzles: PuzzleDef[] };
  endings: { endings: EndingDef[] };
  variables: { variables: Record<string, VariableDef>; relationship: { min: number; max: number; init: number }; computed: string[] };
  ambient: { characters: Record<string, AmbientLine[]>; overheard: Overheard[]; street: { from: number; to: number; text: string }[] };
  schedules: { dayTypes: Record<string, string>; characters: Record<string, Record<string, Record<Phase, string>>> };
}

export interface Narrative { format: number; compiler: string; sourceHash: string; partial?: boolean; episodes: EpisodeDef[]; data: NarrativeData }

// Puzzles ---------------------------------------------------------------------------------------
export interface PuzzleBase { id: string; type: string; title: string; prompt: string; hints: string[]; reward?: string[] }
export interface MatchPuzzle extends PuzzleBase { type: 'match'; targets: string[]; items: { id: string; label: string; answer: string }[] }
export interface ContradictionPuzzle extends PuzzleBase {
  type: 'contradiction'; mode?: 'contradict' | 'agree'; rounds: number;
  statements: { id: string; evidence?: string; text?: string; source?: string }[]; pairs: [string, string][];
}
export interface DetailPuzzle extends PuzzleBase {
  type: 'detail';
  image: { kind: string; ref: string; scale?: number; note?: { text: string; x: number; y: number; size: number } };
  spots: { id: string; label: string; rect: [number, number, number, number] }[];
}
export interface SequencePuzzle extends PuzzleBase { type: 'sequence'; items: { id: string; label: string; time: string }[] }
export interface InterpretPuzzle extends PuzzleBase { type: 'interpret'; questions: { prompt: string; options: string[]; answer: number }[] }
export interface DeductionPuzzle extends PuzzleBase { type: 'deduction'; claims: { id: string; conclusion: string }[] }
export type PuzzleDef = MatchPuzzle | ContradictionPuzzle | DetailPuzzle | SequencePuzzle | InterpretPuzzle | DeductionPuzzle;
