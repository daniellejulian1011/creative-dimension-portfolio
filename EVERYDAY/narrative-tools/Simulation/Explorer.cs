using System.Text.Json.Nodes;
using Everyday.Narrative.Compiler;
using Everyday.Narrative.Validators;

namespace Everyday.Narrative.Simulation;

/// <summary>
/// Exhaustive (bounded) search over the compiled 24-episode graph. Every choice, examine spot and
/// conditional branch is followed with the real state rules. Produces, for each ending, a witness
/// path of player decisions — or reports it unreachable. Also detects dead characters appearing on
/// any explored path, and episodes that can trap the player (no path to 'end').
/// </summary>
public sealed class Explorer
{
    private readonly ContentDb _db;
    private readonly StateRules _rules;
    private readonly Diagnostics _d;
    private readonly int _cap;
    private readonly Random _rng = new(1717);

    public sealed class Report
    {
        public Dictionary<string, List<string>> Witness { get; } = new();
        public Dictionary<string, int> EndingStateCounts { get; } = new();
        public List<(string ep, int states, int explored, bool sampled)> Frontiers { get; } = new();
        public List<string> Unreachable { get; } = new();
    }

    public Explorer(ContentDb db, HashSet<string> relevant, Diagnostics d, int cap = 600)
    {
        _db = db; _d = d; _cap = cap;
        _rules = new StateRules(db, relevant);
    }

    public StateRules Rules => _rules;

    public Report Run(List<Episode> episodes)
    {
        var report = new Report();
        var frontier = new List<SimState> { new SimState() };
        foreach (var ep in episodes.OrderBy(e => e.Number))
        {
            var next = new Dictionary<string, SimState>();
            int explored = 0;
            foreach (var s0 in frontier)
                explored += ExploreEpisode(ep, s0, next, report);
            if (next.Count == 0 && ep.Number < 24)
            {
                _d.Error(ep.File, 1, $"no state reaches the end of {ep.Id}: the player can be trapped");
                break;
            }
            bool sampled = false;
            var list = next.Values.ToList();
            if (list.Count > _cap) { list = Sample(list); sampled = true; }
            Console.Error.WriteLine($"  sim {ep.Id}: {frontier.Count} start states -> {next.Count} end states ({explored:N0} steps){(sampled ? ", sampled to " + list.Count : "")}");
            report.Frontiers.Add((ep.Id, next.Count, explored, sampled));
            frontier = list;
        }
        foreach (var e in EndingEvaluator.All)
            if (!report.Witness.ContainsKey(e)) report.Unreachable.Add(e);
        return report;
    }

    /// <summary>
    /// Coarse signature of a state: only what the ending rules and the scripts' thresholds can tell
    /// apart. States that share a signature are interchangeable for reachability purposes, so the
    /// search keeps one representative of each (plus extremes and a seeded random fill).
    /// </summary>
    private string Bucket(SimState s)
    {
        var i = EndingEvaluator.FromState(s, _rules);
        return string.Join('/', i.Accused, i.AccusedPublic, i.WrongRetracted, i.LeftEarly, i.LeftAfter, Math.Min(i.Community, 4), i.CaseStrength,
            Math.Min(i.Allies, 4), i.WarnedSimon, i.WarnedJune, i.TheoTestifies, i.ToldGarrow, i.SimonAlive, i.JuneAlive,
            i.MarisolFate, i.PlayerDead, Math.Min(int.Parse(_rules.Get(s, "mariSuspects"), System.Globalization.CultureInfo.InvariantCulture), 3),
            _rules.Get(s, "scansHolder"), string.Concat(_db.CharacterIds.Where(c => c != "C01").OrderBy(c => c).Select(c => Math.Clamp((int)double.Parse(_rules.Get(s, "rel." + c), System.Globalization.CultureInfo.InvariantCulture), 0, 2).ToString())),
            string.Join(',', s.Evidence), string.Join(',', s.Vars.Where(kv => kv.Key.StartsWith("flag.") && kv.Value == "true").Select(kv => kv.Key)));
    }

    /// <summary>
    /// Sampling stratum: the ending the state would get if the story ended now, the case strength,
    /// community and allies (capped at the highest threshold any rule uses), the ending flags that
    /// late choices depend on, and the two variables that gate the last night.
    /// </summary>
    private string Stratum(SimState s)
    {
        var i = EndingEvaluator.FromState(s, _rules);
        return string.Join('/', EndingEvaluator.Evaluate(i), i.CaseStrength, Math.Min(i.Community, 4), Math.Min(i.Allies, 4),
            i.TheoTestifies, i.ToldGarrow, i.WarnedSimon, i.WarnedJune, i.AccusedPublic,
            int.Parse(_rules.Get(s, "mariSuspects"), System.Globalization.CultureInfo.InvariantCulture) >= 4, _rules.Get(s, "scansHolder"));
    }

    private List<SimState> Sample(List<SimState> all)
    {
        var byBucket = new Dictionary<string, SimState>();
        foreach (var s in all) byBucket.TryAdd(Bucket(s), s);
        var reps = byBucket.Values.ToList();
        var keep = new List<SimState>();
        var chosen = new HashSet<SimState>();
        void Add(SimState s) { if (chosen.Add(s)) keep.Add(s); }
        // extremes first: the endings sit at the corners (strong case vs none, community vs isolation)
        Add(reps.MaxBy(x => _rules.CaseStrength(x) * 100 + x.Evidence.Count)!);
        Add(reps.MinBy(x => _rules.CaseStrength(x) * 100 + x.Evidence.Count)!);
        Add(reps.MaxBy(x => int.Parse(_rules.Get(x, "community"), System.Globalization.CultureInfo.InvariantCulture) * 10 + _rules.Allies(x))!);
        Add(reps.MinBy(x => int.Parse(_rules.Get(x, "community"), System.Globalization.CultureInfo.InvariantCulture) * 10 + _rules.Allies(x))!);
        Add(reps.MaxBy(x => _rules.CaseStrength(x) * 1000 + int.Parse(_rules.Get(x, "community"), System.Globalization.CultureInfo.InvariantCulture) * 10 + _rules.Allies(x))!);
        // the best-case state for each neighbour's trust and for each piece of evidence: the "good"
        // endings need a strong case AND a particular person on side, which random filling can lose
        int Num(SimState x, string v) => (int)double.Parse(_rules.Get(x, v), System.Globalization.CultureInfo.InvariantCulture);
        foreach (var c in _db.CharacterIds.Where(c => c != "C01").OrderBy(c => c, StringComparer.Ordinal))
            Add(reps.MaxBy(x => Num(x, "rel." + c) * 10000 + _rules.CaseStrength(x) * 100 + Num(x, "community") * 10 + _rules.Allies(x))!);
        foreach (var ev in _db.EvidenceMap.Keys.OrderBy(e => e, StringComparer.Ordinal))
        {
            var best = reps.Where(x => x.Evidence.Contains(ev)).MaxBy(x => _rules.CaseStrength(x) * 1000 + Num(x, "community") * 10 + _rules.Allies(x));
            if (best is not null) Add(best);
        }
        // stratified fill: round-robin over (case strength, community, allies, evidence held) so the
        // weak-case corners survive as well as the strong ones; random order inside each stratum
        var strata = reps.OrderBy(_ => _rng.Next())
            .GroupBy(Stratum)
            .OrderBy(g => g.Key, StringComparer.Ordinal).ToList()   // deterministic, then a seeded shuffle:
            .OrderBy(_ => _rng.Next())                               // never truncate by key order
            .Select(g => new Queue<SimState>(g)).ToList();
        // one representative of every stratum even past the cap (bounded at 3x), then fill round-robin
        int limit = Math.Max(_cap, Math.Min(strata.Count + keep.Count, _cap * 3));
        while (keep.Count < limit && strata.Count > 0)
        {
            foreach (var q in strata)
            {
                if (keep.Count >= limit) break;
                while (q.Count > 0) { var s = q.Dequeue(); if (chosen.Contains(s)) continue; Add(s); break; }
            }
            strata.RemoveAll(q => q.Count == 0);
        }
        return keep;
    }

    private int ExploreEpisode(Episode ep, SimState start, Dictionary<string, SimState> next, Report report)
    {
        var visited = new HashSet<string>();
        var stack = new Stack<(string node, int op, SimState s)>();
        stack.Push(("start", 0, start));
        int steps = 0;
        while (stack.Count > 0)
        {
            var (nid, oi, s) = stack.Pop();
            if (++steps > 2_000_000) { _d.Error(ep.File, 1, $"{ep.Id}: exploration budget exceeded (possible state explosion)"); break; }
            if (!visited.Add(nid + "#" + oi + "#" + s.Key())) continue;
            var node = ep.NodeMap[nid];
            if (oi >= node.Ops.Count)
            {
                int idx = ep.Nodes.IndexOf(node);
                if (idx + 1 < ep.Nodes.Count) stack.Push((ep.Nodes[idx + 1].Id, 0, s));
                continue;
            }
            var op = node.Ops[oi];
            switch (op.Kind)
            {
                case "set": { var c = s.Clone(); _rules.ApplyEffects(c, op.Args["effects"]); stack.Push((nid, oi + 1, c)); break; }
                case "evidence": { var c = s.Clone(); c.Evidence.Add(op.Str("id")!); stack.Push((nid, oi + 1, c)); break; }
                case "kill": { var c = s.Clone(); c.Dead.Add(op.Str("who")!); stack.Push((nid, oi + 1, c)); break; }
                case "enter": case "say":
                    if (s.Dead.Contains(op.Str("who")!) && !node.Flashback)
                        _d.Error(ep.File, op.Line, $"{op.Str("who")} can appear here after dying (path: {string.Join(" › ", s.Trail.TakeLast(6))})");
                    stack.Push((nid, oi + 1, s));
                    break;
                case "goto": stack.Push((op.Str("target")!, 0, s)); break;
                case "roam": stack.Push((op.Str("target")!, 0, s)); break;
                case "puzzle":
                {
                    var c = s.Clone();
                    var pz = _db.PuzzleMap[op.Str("id")!];
                    if (pz["reward"] is JsonArray rw) foreach (var r in rw) c.Evidence.Add(r!.GetValue<string>());
                    _rules.Assign(c, "puz." + op.Str("id"), "=", "true");
                    stack.Push((op.Str("target")!, 0, c));
                    break;
                }
                case "if":
                {
                    bool ok = StateRules.Truthy(_rules.Eval(s, op.Args["cond"]));
                    if (ok) stack.Push((op.Str("target")!, 0, s));
                    else if (op.Str("else") is { } e) stack.Push((e, 0, s));
                    else stack.Push((nid, oi + 1, s));
                    break;
                }
                case "choice":
                {
                    int avail = 0;
                    foreach (var o in op.Args["options"]!.AsArray())
                    {
                        if (o!["cond"] is { } cond && !StateRules.Truthy(_rules.Eval(s, cond))) continue;
                        avail++;
                        var c = s.Clone();
                        _rules.ApplyEffects(c, o["effects"]);
                        c.Trail = new List<string>(s.Trail) { $"{ep.Id}: {o["label"]!.GetValue<string>()}" };
                        stack.Push((o["target"]!.GetValue<string>(), 0, c));
                    }
                    if (avail == 0) _d.Error(ep.File, op.Line, $"choice with no available option (path: {string.Join(" › ", s.Trail.TakeLast(4))})");
                    break;
                }
                case "examine":
                {
                    int leave = 0;
                    foreach (var o in op.Args["spots"]!.AsArray())
                    {
                        if (o!["cond"] is { } cond && !StateRules.Truthy(_rules.Eval(s, cond))) continue;
                        if (o["leave"]!.GetValue<bool>()) leave++;
                        var c = s.Clone();
                        _rules.ApplyEffects(c, o["effects"]);
                        _rules.Assign(c, "vis." + o["target"]!.GetValue<string>(), "=", "true");
                        stack.Push((o["target"]!.GetValue<string>(), 0, c));
                    }
                    if (leave == 0) _d.Error(ep.File, op.Line, "examine with no available way out");
                    break;
                }
                case "end":
                    next.TryAdd(s.Key(), s);
                    break;
                case "ending":
                {
                    var ending = EndingEvaluator.Evaluate(EndingEvaluator.FromState(s, _rules));
                    report.EndingStateCounts[ending] = report.EndingStateCounts.GetValueOrDefault(ending) + 1;
                    report.Witness.TryAdd(ending, s.Trail);
                    break; // the game returns to the title screen after an ending: this path stops here
                }
                default:
                    stack.Push((nid, oi + 1, s));
                    break;
            }
        }
        return steps;
    }
}
