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

    public Explorer(ContentDb db, HashSet<string> relevant, Diagnostics d, int cap = 6000)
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
            report.Frontiers.Add((ep.Id, next.Count, explored, sampled));
            frontier = list;
        }
        foreach (var e in EndingEvaluator.All)
            if (!report.Witness.ContainsKey(e)) report.Unreachable.Add(e);
        return report;
    }

    private string Bucket(SimState s)
    {
        var i = EndingEvaluator.FromState(s, _rules);
        return string.Join('/', i.Accused, i.AccusedPublic, i.WrongRetracted, i.LeftEarly, Math.Min(i.Community, 5), Math.Min(i.CaseStrength, 7),
            Math.Min(i.Allies, 5), i.WarnedSimon, i.WarnedJune, i.TheoTestifies, i.ToldGarrow, i.SimonAlive, i.JuneAlive, i.MarisolFate, i.PlayerDead,
            _rules.Get(s, "mariSuspects"), _rules.Get(s, "rel.C02"), _rules.Get(s, "rel.C09"), _rules.Get(s, "rel.C08"), _rules.Get(s, "lenaPrintedMateo"));
    }

    private List<SimState> Sample(List<SimState> all)
    {
        var byBucket = new Dictionary<string, SimState>();
        foreach (var s in all) byBucket.TryAdd(Bucket(s), s);
        var keep = byBucket.Values.ToList();
        var rest = all.Except(keep).OrderBy(_ => _rng.Next()).Take(Math.Max(0, _cap - keep.Count));
        keep.AddRange(rest);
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
