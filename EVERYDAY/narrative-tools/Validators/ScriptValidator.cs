using System.Text.Json.Nodes;
using Everyday.Narrative.Compiler;

namespace Everyday.Narrative.Validators;

/// <summary>
/// Static checks over the parsed episodes: references, scene/cast consistency, reachability,
/// termination, content volume, and permanent-death continuity across episodes.
/// </summary>
public sealed class ScriptValidator
{
    private readonly ContentDb _db;
    private readonly Diagnostics _d;
    public ScriptValidator(ContentDb db, Diagnostics d) { _db = db; _d = d; }

    public static readonly HashSet<string> Terminal = new(StringComparer.Ordinal)
        { "goto", "choice", "examine", "puzzle", "roam", "end", "ending" };

    public sealed record EpisodeStats(string Id, int Nodes, int Lines, int Words, int Choices, int Options, int Examines, int Puzzles, int Evidence);

    public List<EpisodeStats> Stats { get; } = new();
    public bool AllowPartial { get; init; }

    public void Validate(List<Episode> episodes)
    {
        var ids = new HashSet<string>();
        foreach (var e in episodes)
            if (!ids.Add(e.Id)) _d.Error(e.File, 1, $"duplicate episode id {e.Id}");
        for (int n = 1; n <= 24; n++)
            if (!ids.Contains($"E{n:00}") && !AllowPartial) _d.Error("(episodes)", 0, $"episode E{n:00} is missing");

        var permanentlyGone = new Dictionary<string, string>(); // who -> episode where unconditionally removed
        foreach (var ep in episodes.OrderBy(e => e.Number))
        {
            int expectSeason = (ep.Number - 1) / 6 + 1;
            if (ep.Season != expectSeason) _d.Error(ep.File, 1, $"{ep.Id} must be season {expectSeason}");
            if (!ep.NodeMap.ContainsKey("start")) _d.Error(ep.File, 1, "episode has no 'start' node");
            ValidateEpisode(ep, permanentlyGone);
        }
    }

    private void ValidateEpisode(Episode ep, Dictionary<string, string> gone)
    {
        int lines = 0, words = 0, choices = 0, options = 0, examines = 0, puzzles = 0, evidence = 0;
        bool hasEnd = false;
        for (int ni = 0; ni < ep.Nodes.Count; ni++)
        {
            var node = ep.Nodes[ni];
            if (node.Ops.Count == 0) { _d.Error(ep.File, node.Line, $"node '{node.Id}' is empty"); continue; }
            foreach (var op in node.Ops)
            {
                CheckOp(ep, node, op, gone);
                switch (op.Kind)
                {
                    case "say": case "narr": case "think": case "you": case "voice":
                        lines++; words += (op.Str("text") ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries).Length; break;
                    case "choice": choices++; options += op.Args["options"]!.AsArray().Count; break;
                    case "examine": examines++; break;
                    case "puzzle": puzzles++; break;
                    case "evidence": evidence++; break;
                    case "end": case "ending": hasEnd = true; break;
                }
            }
            var last = node.Ops[^1];
            bool term = Terminal.Contains(last.Kind) || (last.Kind == "if" && last.Args.ContainsKey("else"));
            if (!term && ni == ep.Nodes.Count - 1)
                _d.Error(ep.File, last.Line, $"last node '{node.Id}' falls off the end of the episode");
            for (int k = 0; k < node.Ops.Count - 1; k++)
                if (Terminal.Contains(node.Ops[k].Kind))
                    _d.Error(ep.File, node.Ops[k + 1].Line, $"unreachable instruction after '{node.Ops[k].Kind}' in node '{node.Id}'");
        }
        if (!hasEnd) _d.Error(ep.File, 1, "episode never ends (no 'end')");

        // node reachability from start
        var reach = new HashSet<string>();
        var stack = new Stack<string>();
        if (ep.NodeMap.ContainsKey("start")) stack.Push("start");
        while (stack.Count > 0)
        {
            var id = stack.Pop();
            if (!ep.NodeMap.ContainsKey(id)) continue; // unknown targets are reported where they are written
            if (!reach.Add(id)) continue;
            foreach (var t in Successors(ep, id)) if (!reach.Contains(t)) stack.Push(t);
        }
        foreach (var n in ep.Nodes)
            if (!reach.Contains(n.Id)) _d.Error(ep.File, n.Line, $"node '{n.Id}' is unreachable from start");

        // dataflow: location + cast through the graph, so enter/say/move are checked against the real scene
        CastFlow(ep);

        Stats.Add(new EpisodeStats(ep.Id, ep.Nodes.Count, lines, words, choices, options, examines, puzzles, evidence));
        if (lines < 70) _d.Warn(ep.File, 1, $"{ep.Id} has only {lines} lines of text — episodes must be substantial");
        if (choices + examines < 3) _d.Warn(ep.File, 1, $"{ep.Id} offers only {choices + examines} decision points");
    }

    public static IEnumerable<string> Successors(Episode ep, string nodeId)
    {
        var node = ep.NodeMap[nodeId];
        foreach (var op in node.Ops)
        {
            foreach (var t in Targets(op)) yield return t;
        }
        var last = node.Ops.Count > 0 ? node.Ops[^1] : null;
        bool term = last is not null && (Terminal.Contains(last.Kind) || (last.Kind == "if" && last.Args.ContainsKey("else")));
        if (!term)
        {
            int idx = ep.Nodes.IndexOf(node);
            if (idx + 1 < ep.Nodes.Count) yield return ep.Nodes[idx + 1].Id;
        }
    }

    public static IEnumerable<string> Targets(Op op)
    {
        switch (op.Kind)
        {
            case "goto": case "puzzle": case "roam": yield return op.Str("target")!; break;
            case "if":
                yield return op.Str("target")!;
                if (op.Str("else") is { } e) yield return e;
                break;
            case "choice":
                foreach (var o in op.Args["options"]!.AsArray()) yield return o!["target"]!.GetValue<string>();
                break;
            case "examine":
                foreach (var o in op.Args["spots"]!.AsArray()) yield return o!["target"]!.GetValue<string>();
                break;
        }
    }

    private void CheckTarget(Episode ep, Op op, string? target)
    {
        if (target is null) return;
        if (!ep.NodeMap.ContainsKey(target)) _d.Error(ep.File, op.Line, $"unknown node '{target}'");
    }

    private void CheckChar(Episode ep, Op op, string? who, bool allowOffscreen = false)
    {
        if (who is null) { _d.Error(ep.File, op.Line, "missing character"); return; }
        if (_db.CharacterIds.Contains(who)) return;
        if (allowOffscreen && _db.OffscreenIds.Contains(who)) return;
        _d.Error(ep.File, op.Line, $"unknown character '{who}'");
    }

    private void CheckExpr(Episode ep, int line, JsonNode? expr)
    {
        if (expr is not JsonObject o) return;
        switch (o["t"]?.GetValue<string>())
        {
            case "var":
            {
                var name = o["name"]!.GetValue<string>();
                if (!KnownVar(name) && !IsEnumLiteral(name))
                    _d.Error(ep.File, line, $"unknown variable or value '{name}'");
                break;
            }
            case "fn":
            {
                var fn = o["name"]!.GetValue<string>();
                var args = o["args"]!.AsArray().Select(a => a!.GetValue<string>()).ToArray();
                if (args.Length != 1) { _d.Error(ep.File, line, $"{fn}() takes one argument"); break; }
                var arg = args[0];
                bool ok = fn switch
                {
                    "has" => _db.EvidenceMap.ContainsKey(arg),
                    "concl" => _db.ConclusionRequires.ContainsKey(arg),
                    "alive" => _db.CharacterIds.Contains(arg),
                    "puzzle" => _db.PuzzleMap.ContainsKey(arg),
                    "visited" => ep.NodeMap.ContainsKey(arg),
                    "episodeDone" => arg.Length == 3 && arg[0] == 'E',
                    "corroborated" => true,
                    _ => false
                };
                if (!ok) _d.Error(ep.File, line, $"{fn}({arg}): unknown reference");
                break;
            }
            default:
                CheckExpr(ep, line, o["a"]); CheckExpr(ep, line, o["b"]); break;
        }
    }

    private bool KnownVar(string name) =>
        _db.VariableMap.ContainsKey(name)
        || (name.StartsWith("rel.") && _db.CharacterIds.Contains(name[4..]))
        || name.StartsWith("flag.") || name.StartsWith("mem.")
        || name is "caseStrength" or "allies" or "evidenceCount";

    private bool IsEnumLiteral(string v) =>
        _db.VariableMap.Values.Any(x => x["type"]?.GetValue<string>() == "enum" && x["values"]!.AsArray().Any(e => e!.GetValue<string>() == v));

    private void CheckEffects(Episode ep, int line, JsonNode? effects)
    {
        if (effects is not JsonArray arr) return;
        foreach (var e in arr)
        {
            var t = e!["target"]!.GetValue<string>();
            if (!KnownVar(t) || t is "caseStrength" or "allies" or "evidenceCount")
                _d.Error(ep.File, line, $"cannot assign '{t}'");
            if (_db.VariableMap.TryGetValue(t, out var def) && def["type"]?.GetValue<string>() == "enum")
            {
                var v = e["value"]!;
                var lit = v["t"]?.GetValue<string>() == "var" ? v["name"]!.GetValue<string>() : null;
                if (lit is null || !def["values"]!.AsArray().Any(x => x!.GetValue<string>() == lit))
                    _d.Error(ep.File, line, $"'{t}' must be one of {string.Join(", ", def["values"]!.AsArray())}");
            }
            CheckExpr(ep, line, e["value"]);
        }
    }

    private void CheckOp(Episode ep, Node node, Op op, Dictionary<string, string> gone)
    {
        string? who = op.Str("who");
        switch (op.Kind)
        {
            case "scene":
            {
                var loc = op.Str("loc")!;
                if (!_db.LocationMap.TryGetValue(loc, out var l)) { _d.Error(ep.File, op.Line, $"unknown location '{loc}'"); break; }
                var time = op.Str("time")!;
                if (!l["times"]!.AsArray().Any(t => t!.GetValue<string>() == time))
                    _d.Error(ep.File, op.Line, $"location '{loc}' has no '{time}' art state (art exists for: {string.Join(", ", l["times"]!.AsArray())})");
                if (!ContentDb.Weathers.Contains(op.Str("weather")!)) _d.Error(ep.File, op.Line, $"unknown weather '{op.Str("weather")}'");
                break;
            }
            case "say":
                CheckChar(ep, op, who);
                if (op.Str("expr") is { } ex)
                    foreach (var x in ex.Split(',', StringSplitOptions.TrimEntries))
                        if (!ContentDb.Expressions.Contains(x)) _d.Error(ep.File, op.Line, $"unknown expression '{x}'");
                if (op.Str("pose") is { } ps && !ContentDb.Poses.Contains(ps)) _d.Error(ep.File, op.Line, $"unknown pose '{ps}'");
                if ((op.Str("text") ?? "").Length > 340) _d.Warn(ep.File, op.Line, "line longer than 340 characters; split it for the dialogue box");
                break;
            case "narr": case "think": case "you":
                if ((op.Str("text") ?? "").Length > 400) _d.Warn(ep.File, op.Line, "line longer than 400 characters");
                break;
            case "voice": CheckChar(ep, op, who, allowOffscreen: true); break;
            case "enter":
                CheckChar(ep, op, who);
                if (!ContentDb.EnterStyles.Contains(op.Str("style")!)) _d.Error(ep.File, op.Line, $"unknown enter style '{op.Str("style")}'");
                if (op.Str("expr") is { } ex2 && !ContentDb.Expressions.Contains(ex2)) _d.Error(ep.File, op.Line, $"unknown expression '{ex2}'");
                break;
            case "exit": case "move": CheckChar(ep, op, who); break;
            case "pose":
                CheckChar(ep, op, who);
                if (!ContentDb.Poses.Contains(op.Str("state")!)) _d.Error(ep.File, op.Line, $"unknown pose '{op.Str("state")}'");
                break;
            case "face":
                CheckChar(ep, op, who);
                if (!ContentDb.Expressions.Contains(op.Str("expr")!)) _d.Error(ep.File, op.Line, $"unknown expression '{op.Str("expr")}'");
                break;
            case "look": CheckChar(ep, op, who); break;
            case "evidence":
                if (!_db.EvidenceMap.ContainsKey(op.Str("id")!)) _d.Error(ep.File, op.Line, $"unknown evidence '{op.Str("id")}'");
                break;
            case "puzzle":
                if (!_db.PuzzleMap.ContainsKey(op.Str("id")!)) _d.Error(ep.File, op.Line, $"unknown puzzle '{op.Str("id")}'");
                CheckTarget(ep, op, op.Str("target"));
                break;
            case "goto": case "roam": CheckTarget(ep, op, op.Str("target")); break;
            case "if":
                CheckExpr(ep, op.Line, op.Args["cond"]);
                CheckTarget(ep, op, op.Str("target")); CheckTarget(ep, op, op.Str("else"));
                break;
            case "choice":
            {
                var opts = op.Args["options"]!.AsArray();
                if (opts.Count == 0) _d.Error(ep.File, op.Line, "choice with no options");
                if (opts.All(o => o!["cond"] is not null)) _d.Warn(ep.File, op.Line, "every option is conditional; make sure one is always available");
                foreach (var o in opts)
                {
                    int l = o!["line"]!.GetValue<int>();
                    if (!ep.NodeMap.ContainsKey(o["target"]!.GetValue<string>())) _d.Error(ep.File, l, $"unknown node '{o["target"]}'");
                    CheckExpr(ep, l, o["cond"]); CheckEffects(ep, l, o["effects"]);
                }
                break;
            }
            case "examine":
            {
                var spots = op.Args["spots"]!.AsArray();
                if (!spots.Any(s => s!["leave"]!.GetValue<bool>())) _d.Error(ep.File, op.Line, "examine block needs at least one leaving spot (spot!)");
                foreach (var s in spots)
                {
                    int l = s!["line"]!.GetValue<int>();
                    if (!ep.NodeMap.ContainsKey(s["target"]!.GetValue<string>())) _d.Error(ep.File, l, $"unknown node '{s["target"]}'");
                    CheckExpr(ep, l, s["cond"]); CheckEffects(ep, l, s["effects"]);
                }
                break;
            }
            case "set": CheckEffects(ep, op.Line, op.Args["effects"]); break;
            case "kill": case "depart":
                CheckChar(ep, op, who);
                if (op.Kind == "kill" && ep.Number < 23) gone[who!] = ep.Id; // scheduled deaths; Ep23 deaths are conditional and checked by the simulator
                break;
            case "prop":
                if (!_db.PropMap.ContainsKey(op.Str("id")!)) _d.Error(ep.File, op.Line, $"unknown prop '{op.Str("id")}'");
                break;
            case "inspect":
            {
                var r = op.Str("ref")!;
                if (!_db.EvidenceMap.ContainsKey(r) && !_db.ObjectIds.Contains(r)) _d.Error(ep.File, op.Line, $"inspect: unknown evidence/object '{r}'");
                break;
            }
            case "time":
                if (!ContentDb.Times.Contains(op.Str("phase")!)) _d.Error(ep.File, op.Line, $"unknown time '{op.Str("phase")}'");
                break;
        }

        if (who is not null && op.Kind is "say" or "enter" && !node.Flashback && gone.TryGetValue(who, out var where) && where != ep.Id)
            _d.Error(ep.File, op.Line, $"{who} died in {where} and cannot appear here (mark the node 'flashback' if intended)");
    }

    private sealed record Flow(string? Loc, string CastKey);

    private void CastFlow(Episode ep)
    {
        if (!ep.NodeMap.ContainsKey("start")) return;
        var seen = new HashSet<(string, string?, string)>();
        var work = new Stack<(string node, string? loc, HashSet<string> cast)>();
        work.Push(("start", null, new HashSet<string>()));
        int guard = 0;
        while (work.Count > 0 && guard++ < 50000)
        {
            var (nid, loc0, cast0) = work.Pop();
            var key = (nid, loc0, string.Join(',', cast0.OrderBy(x => x)));
            if (!seen.Add(key)) continue;
            if (!ep.NodeMap.TryGetValue(nid, out var node)) continue; // reported as "unknown node" elsewhere
            string? loc = loc0; var cast = new HashSet<string>(cast0);
            foreach (var op in node.Ops)
            {
                var who = op.Str("who");
                switch (op.Kind)
                {
                    case "scene": loc = op.Str("loc"); cast.Clear(); break;
                    case "enter":
                        if (loc is null) _d.Error(ep.File, op.Line, "enter before any scene");
                        else if (_db.LocationMap.TryGetValue(loc, out var l) && !l["anchors"]!.AsObject().ContainsKey(op.Str("anchor")!))
                            _d.Error(ep.File, op.Line, $"location '{loc}' has no anchor '{op.Str("anchor")}'");
                        if (who is not null && !cast.Add(who)) _d.Error(ep.File, op.Line, $"{who} is already in the scene");
                        break;
                    case "move":
                        if (who is not null && !cast.Contains(who)) _d.Error(ep.File, op.Line, $"{who} is not in the scene");
                        else if (loc is not null && _db.LocationMap.TryGetValue(loc, out var l2) && !l2["anchors"]!.AsObject().ContainsKey(op.Str("anchor")!))
                            _d.Error(ep.File, op.Line, $"location '{loc}' has no anchor '{op.Str("anchor")}'");
                        break;
                    case "exit":
                        if (who is not null && !cast.Remove(who)) _d.Error(ep.File, op.Line, $"{who} exits but is not in the scene");
                        break;
                    case "say": case "pose": case "face": case "look":
                        if (who is not null && !cast.Contains(who)) _d.Error(ep.File, op.Line, $"{who} is not in the scene (enter them first, or use 'voice')");
                        break;
                    case "examine":
                        if (loc is not null && _db.LocationMap.TryGetValue(loc, out var l3))
                            foreach (var s in op.Args["spots"]!.AsArray())
                                if (!l3["hotspots"]!.AsObject().ContainsKey(s!["spot"]!.GetValue<string>()))
                                    _d.Error(ep.File, s["line"]!.GetValue<int>(), $"location '{loc}' has no hotspot '{s["spot"]}'");
                        break;
                    case "prop":
                        if (loc is not null && _db.PropMap.TryGetValue(op.Str("id")!, out var pr) && pr["location"]!.GetValue<string>() != loc)
                            _d.Error(ep.File, op.Line, $"prop '{op.Str("id")}' belongs to '{pr["location"]}', not '{loc}'");
                        break;
                }
                foreach (var t in Targets(op)) work.Push((t, loc, new HashSet<string>(cast)));
            }
            var lastOp = node.Ops.Count > 0 ? node.Ops[^1] : null;
            bool terminal = lastOp is not null && (Terminal.Contains(lastOp.Kind) || (lastOp.Kind == "if" && lastOp.Args.ContainsKey("else")));
            if (!terminal)
            {
                int idx = ep.Nodes.IndexOf(node);
                if (idx + 1 < ep.Nodes.Count) work.Push((ep.Nodes[idx + 1].Id, loc, cast));
            }
        }
    }
}
