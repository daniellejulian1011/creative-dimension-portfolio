using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Everyday.Narrative.Compiler;

/// <summary>
/// Parser for the EVERYDAY episode script format (*.evd). Line oriented; see docs/NARRATIVE_FORMAT.md.
/// </summary>
public sealed partial class ScriptParser
{
    private readonly Diagnostics _diag;
    public ScriptParser(Diagnostics diag) { _diag = diag; }

    private static readonly HashSet<string> SpeakerPrefixes = new(StringComparer.Ordinal) { "narr", "think", "you" };

    [GeneratedRegex(@"^(?<who>C\d\d)\s*(\((?<expr>[a-z_, ]+)\))?\s*(\[(?<pose>[a-z_]+)\])?\s*:\s?(?<text>.*)$")]
    private static partial Regex SayRx();

    [GeneratedRegex(@"^voice\s+(?<who>[A-Z_]+|""[^""]+"")\s*:\s?(?<text>.*)$")]
    private static partial Regex VoiceRx();

    [GeneratedRegex(@"^-\s*""(?<label>[^""]+)""\s*(\[(?<cond>[^\]]*)\])?\s*(\{(?<eff>[^}]*)\})?\s*->\s*(?<target>[A-Za-z0-9_]+)\s*$")]
    private static partial Regex ChoiceRx();

    [GeneratedRegex(@"^-\s*(?<spot>[a-z_]+)(?<exit>!)?\s+""(?<label>[^""]+)""\s*(\[(?<cond>[^\]]*)\])?\s*(\{(?<eff>[^}]*)\})?\s*->\s*(?<target>[A-Za-z0-9_]+)\s*$")]
    private static partial Regex ExamineRx();

    public Episode? ParseFile(string path)
    {
        var file = Path.GetFileName(path);
        var lines = File.ReadAllLines(path);
        Episode? ep = null;
        Node? node = null;
        Op? block = null; // open choice / examine block

        for (int i = 0; i < lines.Length; i++)
        {
            int ln = i + 1;
            var raw = lines[i];
            var line = raw.Trim();
            if (line.Length == 0 || line.StartsWith('#')) continue;

            try
            {
                if (line.StartsWith("- ", StringComparison.Ordinal) || line == "-")
                {
                    if (block is null) { _diag.Error(file, ln, "list item outside a choice/examine block"); continue; }
                    AddItem(block, line, file, ln);
                    continue;
                }
                block = null;

                var (cmd, rest) = SplitCmd(line);

                if (ep is null && cmd != "episode") { _diag.Error(file, ln, "file must start with 'episode'"); return null; }

                switch (cmd)
                {
                    case "episode":
                    {
                        var m = Regex.Match(rest, @"^(?<id>E\d\d)\s+""(?<title>[^""]+)""$");
                        if (!m.Success) { _diag.Error(file, ln, "expected: episode E01 \"Title\""); return null; }
                        ep = new Episode { Id = m.Groups["id"].Value, File = file, Title = m.Groups["title"].Value };
                        ep.Number = int.Parse(ep.Id[1..]);
                        continue;
                    }
                    case "season": ep!.Season = int.Parse(rest); continue;
                    case "day": ep!.Day = Unquote(rest); continue;
                    case "summary": ep!.Summary = Unquote(rest); continue;
                    case "node":
                    {
                        var parts = rest.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                        node = new Node { Id = parts[0], Line = ln, Flashback = parts.Contains("flashback") };
                        if (ep!.NodeMap.ContainsKey(node.Id)) _diag.Error(file, ln, $"duplicate node '{node.Id}'");
                        ep.NodeMap[node.Id] = node; ep.Nodes.Add(node);
                        continue;
                    }
                }

                if (node is null) { _diag.Error(file, ln, $"'{cmd}' before the first node"); continue; }
                var op = ParseOp(cmd, rest, line, file, ln);
                if (op is null) continue;
                node.Ops.Add(op);
                if (op.Kind is "choice" or "examine") block = op;
            }
            catch (FormatException fx)
            {
                _diag.Error(file, ln, fx.Message);
            }
        }
        if (ep is null) _diag.Error(file, 1, "empty episode file");
        return ep;
    }

    private static (string, string) SplitCmd(string line)
    {
        int sp = line.IndexOfAny(new[] { ' ', ':' });
        if (sp < 0) return (line, "");
        if (line[sp] == ':') return (line[..sp], line[sp..]);
        return (line[..sp], line[(sp + 1)..].Trim());
    }

    private static string Unquote(string s)
    {
        s = s.Trim();
        return s.Length >= 2 && s[0] == '"' && s[^1] == '"' ? s[1..^1] : s;
    }

    private static string[] Words(string s) => s.Split(' ', StringSplitOptions.RemoveEmptyEntries);

    private Op? ParseOp(string cmd, string rest, string line, string file, int ln)
    {
        JsonObject a = new();
        Op Mk(string kind) => new() { Kind = kind, Line = ln, Args = a };

        // Dialogue first: "C01 (worried) [nervous]: text"
        var sm = SayRx().Match(line);
        if (sm.Success)
        {
            a["who"] = sm.Groups["who"].Value;
            if (sm.Groups["expr"].Success) a["expr"] = sm.Groups["expr"].Value.Trim();
            if (sm.Groups["pose"].Success) a["pose"] = sm.Groups["pose"].Value;
            a["text"] = sm.Groups["text"].Value.Trim();
            return Mk("say");
        }
        if (SpeakerPrefixes.Contains(cmd) && rest.StartsWith(':'))
        {
            a["text"] = rest[1..].Trim();
            return Mk(cmd);
        }
        var vm = VoiceRx().Match(line);
        if (vm.Success)
        {
            a["who"] = Unquote(vm.Groups["who"].Value);
            a["text"] = vm.Groups["text"].Value.Trim();
            return Mk("voice");
        }

        var w = Words(rest);
        switch (cmd)
        {
            case "scene":
                if (w.Length < 2) throw new FormatException("scene <location> <time> [weather]");
                a["loc"] = w[0]; a["time"] = w[1]; a["weather"] = w.Length > 2 ? w[2] : "clear";
                return Mk("scene");
            case "music": case "ambience": case "sfx": case "jumpscare":
                a["id"] = w.Length > 0 ? w[0] : "off";
                if (w.Length > 1) a["arg"] = w[1];
                return Mk(cmd);
            case "enter":
                a["who"] = w[0]; a["anchor"] = w[1]; a["style"] = w.Length > 2 ? w[2] : "walk";
                if (w.Length > 3) a["expr"] = w[3];
                return Mk("enter");
            case "exit":
                a["who"] = w[0]; a["style"] = w.Length > 1 ? w[1] : "walk";
                return Mk("exit");
            case "move":
                a["who"] = w[0]; a["anchor"] = w[1];
                return Mk("move");
            case "pose":
                a["who"] = w[0]; a["state"] = w[1];
                return Mk("pose");
            case "face":
                a["who"] = w[0]; a["expr"] = w[1];
                return Mk("face");
            case "look":
                a["who"] = w[0]; a["target"] = w.Length > 1 ? w[1] : "player";
                return Mk("look");
            case "choice":
                if (rest.Length > 0) a["prompt"] = Unquote(rest);
                a["options"] = new JsonArray();
                return Mk("choice");
            case "examine":
                if (rest.Length > 0) a["prompt"] = Unquote(rest);
                a["spots"] = new JsonArray();
                return Mk("examine");
            case "set":
                a["effects"] = Expr.ParseEffects(rest);
                return Mk("set");
            case "evidence":
                a["id"] = w[0];
                return Mk("evidence");
            case "memory":
            {
                var m = Regex.Match(rest, @"^(?<k>[a-z0-9_]+)\s+""(?<t>[^""]+)""$");
                if (!m.Success) throw new FormatException("memory <key> \"text\"");
                a["key"] = m.Groups["k"].Value; a["text"] = m.Groups["t"].Value;
                return Mk("memory");
            }
            case "if":
            {
                var m = Regex.Match(rest, @"^(?<c>.+?)\s*->\s*(?<t>[A-Za-z0-9_]+)(\s+else\s+(?<e>[A-Za-z0-9_]+))?$");
                if (!m.Success) throw new FormatException("if <condition> -> node [else node]");
                a["cond"] = Expr.Parse(m.Groups["c"].Value); a["target"] = m.Groups["t"].Value;
                if (m.Groups["e"].Success) a["else"] = m.Groups["e"].Value;
                return Mk("if");
            }
            case "goto":
                a["target"] = w[0];
                return Mk("goto");
            case "puzzle":
            {
                var m = Regex.Match(rest, @"^(?<p>[a-z0-9_]+)\s*->\s*(?<t>[A-Za-z0-9_]+)$");
                if (!m.Success) throw new FormatException("puzzle <id> -> node");
                a["id"] = m.Groups["p"].Value; a["target"] = m.Groups["t"].Value;
                return Mk("puzzle");
            }
            case "roam":
            {
                var m = Regex.Match(rest, @"^(?<ph>morning|afternoon|evening|night)\s*->\s*(?<t>[A-Za-z0-9_]+)$");
                if (!m.Success) throw new FormatException("roam <phase> -> node");
                a["phase"] = m.Groups["ph"].Value; a["target"] = m.Groups["t"].Value;
                return Mk("roam");
            }
            case "wait":
                a["seconds"] = double.Parse(w[0], System.Globalization.CultureInfo.InvariantCulture);
                return Mk("wait");
            case "time":
                a["phase"] = w[0];
                return Mk("time");
            case "card":
            {
                var m = Regex.Matches(rest, "\"([^\"]*)\"");
                if (m.Count == 0) throw new FormatException("card \"title\" [\"subtitle\"]");
                a["text"] = m[0].Groups[1].Value;
                if (m.Count > 1) a["sub"] = m[1].Groups[1].Value;
                return Mk("card");
            }
            case "kill": case "depart": case "return":
                a["who"] = w[0];
                return Mk(cmd);
            case "prop":
                a["id"] = w[0]; a["on"] = w.Length < 2 || w[1] != "off";
                return Mk("prop");
            case "inspect":
                a["ref"] = w[0];
                if (w.Length > 1) a["caption"] = Unquote(rest[w[0].Length..].Trim());
                return Mk("inspect");
            case "checkpoint": case "end": case "ending": case "nameprompt": case "hide_ui":
                return Mk(cmd);
            case "phone":
                a["state"] = w.Length > 0 ? w[0] : "ring";
                return Mk("phone");
            case "light":
                a["mode"] = w[0];
                return Mk("light");
            case "camera":
                a["mode"] = w[0];
                if (w.Length > 1) a["arg"] = w[1];
                return Mk("camera");
        }
        _diag.Error(file, ln, $"unknown command '{cmd}'");
        return null;
    }

    private void AddItem(Op block, string line, string file, int ln)
    {
        if (block.Kind == "choice")
        {
            var m = ChoiceRx().Match(line);
            if (!m.Success) { _diag.Error(file, ln, "choice item: - \"Label\" [cond] {effects} -> node"); return; }
            var o = new JsonObject { ["label"] = m.Groups["label"].Value, ["target"] = m.Groups["target"].Value };
            if (m.Groups["cond"].Success && m.Groups["cond"].Value.Trim().Length > 0) o["cond"] = Expr.Parse(m.Groups["cond"].Value);
            if (m.Groups["eff"].Success && m.Groups["eff"].Value.Trim().Length > 0) o["effects"] = Expr.ParseEffects(m.Groups["eff"].Value);
            o["line"] = ln;
            ((JsonArray)block.Args["options"]!).Add(o);
        }
        else
        {
            var m = ExamineRx().Match(line);
            if (!m.Success) { _diag.Error(file, ln, "examine item: - spot[!] \"Label\" [cond] {effects} -> node"); return; }
            var o = new JsonObject { ["spot"] = m.Groups["spot"].Value, ["label"] = m.Groups["label"].Value, ["target"] = m.Groups["target"].Value, ["leave"] = m.Groups["exit"].Success };
            if (m.Groups["cond"].Success && m.Groups["cond"].Value.Trim().Length > 0) o["cond"] = Expr.Parse(m.Groups["cond"].Value);
            if (m.Groups["eff"].Success && m.Groups["eff"].Value.Trim().Length > 0) o["effects"] = Expr.ParseEffects(m.Groups["eff"].Value);
            o["line"] = ln;
            ((JsonArray)block.Args["spots"]!).Add(o);
        }
    }
}
