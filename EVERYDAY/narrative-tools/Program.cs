using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Everyday.Narrative.Compiler;
using Everyday.Narrative.Simulation;
using Everyday.Narrative.Validators;

namespace Everyday.Narrative;

/// <summary>
/// everyday-narrative — compiles content/episodes/*.evd into content/compiled/narrative.json and
/// proves the narrative is sound (references, continuity, no traps, every ending reachable).
///
///   dotnet run --project narrative-tools -- compile   [--root EVERYDAY] [--no-sim] [--cap 600] [--partial [--sim]]
///   dotnet run --project narrative-tools -- check     (validate + simulate, write nothing)
///   --partial  development only: allow missing episodes, skip simulation (the release build refuses the output)
/// </summary>
public static class Program
{
    public static int Main(string[] args)
    {
        string cmd = args.Length > 0 && !args[0].StartsWith("--") ? args[0] : "compile";
        string? root = Arg(args, "--root");
        bool partial = args.Contains("--partial");
        bool sim = !args.Contains("--no-sim") && (!partial || args.Contains("--sim"));
        int cap = int.TryParse(Arg(args, "--cap"), out var c) ? c : 600;

        root ??= FindRoot(Directory.GetCurrentDirectory());
        if (root is null) { Console.Error.WriteLine("Cannot find the EVERYDAY project root (folder containing content/episodes)."); return 2; }
        var content = Path.Combine(root, "content");
        var result = Build(content, sim, cap, out var json, out var reportMd, out var reportJson, partial);

        Console.WriteLine(reportMd);
        if (cmd == "compile" && result)
        {
            var outDir = Path.Combine(content, "compiled");
            Directory.CreateDirectory(outDir);
            File.WriteAllText(Path.Combine(outDir, "narrative.json"), json!.ToJsonString(new JsonSerializerOptions { WriteIndented = false }), new UTF8Encoding(false));
            File.WriteAllText(Path.Combine(outDir, "validation-report.md"), reportMd, new UTF8Encoding(false));
            File.WriteAllText(Path.Combine(outDir, "validation-report.json"), reportJson!.ToJsonString(new JsonSerializerOptions { WriteIndented = true }), new UTF8Encoding(false));
            Console.WriteLine($"Wrote {Path.Combine(outDir, "narrative.json")}");
        }
        return result ? 0 : 1;
    }

    private static string? Arg(string[] a, string name)
    {
        int i = Array.IndexOf(a, name);
        return i >= 0 && i + 1 < a.Length ? a[i + 1] : null;
    }

    private static string? FindRoot(string dir)
    {
        for (var d = new DirectoryInfo(dir); d is not null; d = d.Parent)
        {
            if (Directory.Exists(Path.Combine(d.FullName, "content", "episodes"))) return d.FullName;
            if (Directory.Exists(Path.Combine(d.FullName, "EVERYDAY", "content", "episodes"))) return Path.Combine(d.FullName, "EVERYDAY");
        }
        return null;
    }

    public static bool Build(string content, bool simulate, int cap, out JsonObject? compiled, out string reportMd, out JsonObject? reportJson, bool partial = false)
    {
        var diag = new Diagnostics();
        var db = ContentDb.Load(content);
        var parser = new ScriptParser(diag);
        var episodes = Directory.GetFiles(Path.Combine(content, "episodes"), "*.evd").OrderBy(f => f, StringComparer.Ordinal)
            .Select(parser.ParseFile).Where(e => e is not null).Cast<Episode>().ToList();

        var validator = new ScriptValidator(db, diag) { AllowPartial = partial };
        validator.Validate(episodes);
        DataValidator.Validate(db, diag);

        Explorer.Report? sim = null;
        Explorer? explorer = null;
        if (simulate && !diag.HasErrors)
        {
            var relevant = RelevantVariables(episodes, db);
            explorer = new Explorer(db, relevant, diag, cap);
            sim = explorer.Run(episodes);
            foreach (var u in sim.Unreachable) diag.Error("(endings)", 0, $"ending '{u}' is not reachable");
        }

        reportJson = BuildReport(episodes, validator, diag, sim);
        reportMd = BuildMarkdown(episodes, validator, diag, sim);
        compiled = null;
        if (diag.HasErrors) return false;

        compiled = new JsonObject
        {
            ["format"] = FormatInfo.NarrativeFormat,
            ["compiler"] = "everyday-narrative (C#) 1.0",
            ["sourceHash"] = ContentDb.SourceHash(content),
            ["partial"] = partial,
            ["episodes"] = new JsonArray(episodes.OrderBy(e => e.Number).Select(EpisodeJson).ToArray<JsonNode?>()),
            ["data"] = new JsonObject
            {
                ["characters"] = db.Characters.DeepClone(),
                ["locations"] = db.Locations.DeepClone(),
                ["evidence"] = db.Evidence.DeepClone(),
                ["puzzles"] = db.Puzzles.DeepClone(),
                ["endings"] = db.Endings.DeepClone(),
                ["variables"] = db.Variables.DeepClone(),
                ["ambient"] = db.Ambient.DeepClone(),
                ["schedules"] = db.Schedules.DeepClone(),
            }
        };
        return true;
    }

    private static JsonObject EpisodeJson(Episode e)
    {
        var nodes = new JsonObject();
        foreach (var n in e.Nodes)
            nodes[n.Id] = new JsonObject { ["flashback"] = n.Flashback, ["ops"] = new JsonArray(n.Ops.Select(o => (JsonNode?)o.ToJson()).ToArray()) };
        return new JsonObject
        {
            ["id"] = e.Id, ["title"] = e.Title, ["season"] = e.Season, ["number"] = e.Number, ["day"] = e.Day, ["summary"] = e.Summary,
            ["order"] = new JsonArray(e.Nodes.Select(n => (JsonNode?)n.Id).ToArray()), ["nodes"] = nodes
        };
    }

    public static HashSet<string> RelevantVariables(List<Episode> episodes, ContentDb db)
    {
        var r = new HashSet<string>(EndingEvaluator.Reads, StringComparer.Ordinal);
        foreach (var c in db.CharacterIds) r.Add("rel." + c);
        bool puzzleFn = false, visitedFn = false;
        void Scan(JsonNode? n)
        {
            if (n is not JsonObject o) return;
            if (o["t"]?.GetValue<string>() == "var") r.Add(o["name"]!.GetValue<string>());
            if (o["t"]?.GetValue<string>() == "fn")
            {
                var name = o["name"]!.GetValue<string>(); var arg = o["args"]![0]!.GetValue<string>();
                if (name == "puzzle") { puzzleFn = true; r.Add("puz." + arg); }
                if (name == "visited") { visitedFn = true; r.Add("vis." + arg); }
            }
            Scan(o["a"]); Scan(o["b"]);
        }
        foreach (var ep in episodes)
            foreach (var n in ep.Nodes)
                foreach (var op in n.Ops)
                {
                    Scan(op.Args["cond"]);
                    if (op.Args["options"] is JsonArray opts) foreach (var o in opts) { Scan(o!["cond"]); if (o["effects"] is JsonArray ef) foreach (var e in ef) Scan(e!["value"]); }
                    if (op.Args["spots"] is JsonArray sp) foreach (var o in sp) Scan(o!["cond"]);
                    if (op.Args["effects"] is JsonArray eff) foreach (var e in eff) Scan(e!["value"]);
                }
        _ = puzzleFn; _ = visitedFn;
        return r;
    }

    private static JsonObject BuildReport(List<Episode> eps, ScriptValidator v, Diagnostics d, Explorer.Report? sim)
    {
        var o = new JsonObject
        {
            ["errors"] = new JsonArray(d.Items.Where(x => x.Severity == "error").Select(x => (JsonNode?)x.ToString()).ToArray()),
            ["warnings"] = new JsonArray(d.Items.Where(x => x.Severity == "warning").Select(x => (JsonNode?)x.ToString()).ToArray()),
            ["episodes"] = new JsonArray(v.Stats.Select(s => (JsonNode?)new JsonObject
            {
                ["id"] = s.Id, ["nodes"] = s.Nodes, ["lines"] = s.Lines, ["words"] = s.Words, ["choices"] = s.Choices,
                ["options"] = s.Options, ["examines"] = s.Examines, ["puzzles"] = s.Puzzles, ["evidence"] = s.Evidence
            }).ToArray())
        };
        if (sim is not null)
        {
            var w = new JsonObject();
            foreach (var kv in sim.Witness) w[kv.Key] = new JsonArray(kv.Value.Select(x => (JsonNode?)x).ToArray());
            o["endingWitness"] = w;
            o["endingStateCounts"] = new JsonObject(sim.EndingStateCounts.Select(kv => KeyValuePair.Create(kv.Key, (JsonNode?)kv.Value)));
            o["unreachable"] = new JsonArray(sim.Unreachable.Select(x => (JsonNode?)x).ToArray());
            o["frontiers"] = new JsonArray(sim.Frontiers.Select(f => (JsonNode?)new JsonObject { ["episode"] = f.ep, ["states"] = f.states, ["steps"] = f.explored, ["sampled"] = f.sampled }).ToArray());
        }
        return o;
    }

    private static string BuildMarkdown(List<Episode> eps, ScriptValidator v, Diagnostics d, Explorer.Report? sim)
    {
        var sb = new StringBuilder();
        sb.AppendLine("# EVERYDAY narrative validation report").AppendLine();
        sb.AppendLine($"Episodes parsed: {eps.Count}. Errors: {d.Items.Count(x => x.Severity == "error")}. Warnings: {d.Items.Count(x => x.Severity == "warning")}.").AppendLine();
        sb.AppendLine("| Ep | Nodes | Text lines | Words | Choices (options) | Examine | Puzzles | Evidence |");
        sb.AppendLine("|---|---|---|---|---|---|---|---|");
        foreach (var s in v.Stats)
            sb.AppendLine($"| {s.Id} | {s.Nodes} | {s.Lines} | {s.Words} | {s.Choices} ({s.Options}) | {s.Examines} | {s.Puzzles} | {s.Evidence} |");
        sb.AppendLine($"| **Total** | {v.Stats.Sum(s => s.Nodes)} | {v.Stats.Sum(s => s.Lines)} | {v.Stats.Sum(s => s.Words)} | {v.Stats.Sum(s => s.Choices)} ({v.Stats.Sum(s => s.Options)}) | {v.Stats.Sum(s => s.Examines)} | {v.Stats.Sum(s => s.Puzzles)} | {v.Stats.Sum(s => s.Evidence)} |");
        if (sim is not null)
        {
            sb.AppendLine().AppendLine("## Ending reachability (simulated over the compiled graph)").AppendLine();
            foreach (var e in EndingEvaluator.All)
            {
                if (sim.Witness.TryGetValue(e, out var w))
                    sb.AppendLine($"- **{e}** — reachable ({sim.EndingStateCounts.GetValueOrDefault(e)} terminal states). Witness: {string.Join(" › ", w.TakeLast(8))}");
                else sb.AppendLine($"- **{e}** — NOT REACHED");
            }
            sb.AppendLine().AppendLine("## Distinct player states at the end of each episode").AppendLine();
            sb.AppendLine(string.Join(", ", sim.Frontiers.Select(f => $"{f.ep}: {f.states}{(f.sampled ? "*" : "")}")));
            sb.AppendLine().AppendLine("(* frontier sampled down to the cap, keeping one state per ending-relevant bucket)");
        }
        if (d.Items.Count > 0)
        {
            sb.AppendLine().AppendLine("## Diagnostics").AppendLine();
            foreach (var x in d.Items.Take(200)) sb.AppendLine("- " + x);
        }
        return sb.ToString();
    }
}
