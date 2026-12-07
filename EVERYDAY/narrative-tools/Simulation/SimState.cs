using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using Everyday.Narrative.Compiler;

namespace Everyday.Narrative.Simulation;

/// <summary>Immutable-by-convention player state used by the reachability search.</summary>
public sealed class SimState
{
    public SortedDictionary<string, string> Vars { get; } = new(StringComparer.Ordinal);
    public SortedSet<string> Evidence { get; } = new(StringComparer.Ordinal);
    public SortedSet<string> Dead { get; } = new(StringComparer.Ordinal);
    public List<string> Trail { get; set; } = new();   // a witness path (choice labels), for reports

    public SimState Clone()
    {
        var s = new SimState();
        foreach (var kv in Vars) s.Vars[kv.Key] = kv.Value;
        foreach (var e in Evidence) s.Evidence.Add(e);
        foreach (var d in Dead) s.Dead.Add(d);
        s.Trail = Trail;
        return s;
    }

    public string Key()
    {
        var sb = new StringBuilder();
        foreach (var kv in Vars) sb.Append(kv.Key).Append('=').Append(kv.Value).Append(';');
        sb.Append('|').AppendJoin(',', Evidence).Append('|').AppendJoin(',', Dead);
        return sb.ToString();
    }
}

/// <summary>Variable semantics shared by the simulator and mirrored by src/narrative/state.ts.</summary>
public sealed class StateRules
{
    private readonly ContentDb _db;
    public HashSet<string> Relevant { get; }
    public StateRules(ContentDb db, HashSet<string> relevant) { _db = db; Relevant = relevant; }

    public string Get(SimState s, string name)
    {
        if (s.Vars.TryGetValue(name, out var v)) return v;
        if (_db.VariableMap.TryGetValue(name, out var def)) return Lit(def["init"]!);
        if (name.StartsWith("rel.")) return "0";
        if (name.StartsWith("flag.") || name.StartsWith("mem.") || name.StartsWith("puz.") || name.StartsWith("vis.")) return "false";
        return name switch
        {
            "caseStrength" => CaseStrength(s).ToString(CultureInfo.InvariantCulture),
            "allies" => Allies(s).ToString(CultureInfo.InvariantCulture),
            "evidenceCount" => s.Evidence.Count.ToString(CultureInfo.InvariantCulture),
            _ => name // enum literal
        };
    }

    private static string Lit(JsonNode n) => n.GetValueKind() switch
    {
        System.Text.Json.JsonValueKind.True => "true",
        System.Text.Json.JsonValueKind.False => "false",
        System.Text.Json.JsonValueKind.Number => n.GetValue<double>().ToString(CultureInfo.InvariantCulture),
        _ => n.GetValue<string>()
    };

    public int CaseStrength(SimState s) => _db.ConclusionRequires.Count(c => c.Value.All(s.Evidence.Contains));

    public int Allies(SimState s)
    {
        int n = 0;
        foreach (var c in _db.CharacterIds)
        {
            if (c == "C01" || s.Dead.Contains(c)) continue;
            if (double.Parse(Get(s, "rel." + c), CultureInfo.InvariantCulture) >= 2) n++;
        }
        return n;
    }

    public void Assign(SimState s, string target, string op, string value)
    {
        if (!Relevant.Contains(target)) return;           // write-only variables do not affect reachability
        string result = value;
        if (op != "=")
        {
            double cur = double.Parse(Get(s, target), CultureInfo.InvariantCulture);
            double d = double.Parse(value, CultureInfo.InvariantCulture);
            double r = op == "+=" ? cur + d : cur - d;
            result = r.ToString(CultureInfo.InvariantCulture);
        }
        if (target.StartsWith("rel."))
            result = Math.Clamp(double.Parse(result, CultureInfo.InvariantCulture), -3, 3).ToString(CultureInfo.InvariantCulture);
        else if (_db.VariableMap.TryGetValue(target, out var def) && def["type"]?.GetValue<string>() == "int")
            result = Math.Clamp(double.Parse(result, CultureInfo.InvariantCulture), def["min"]!.GetValue<double>(), def["max"]!.GetValue<double>()).ToString(CultureInfo.InvariantCulture);
        s.Vars[target] = result;
    }

    public void ApplyEffects(SimState s, JsonNode? effects)
    {
        if (effects is not JsonArray arr) return;
        foreach (var e in arr)
            Assign(s, e!["target"]!.GetValue<string>(), e["op"]!.GetValue<string>(), Eval(s, e["value"]));
    }

    public string Eval(SimState s, JsonNode? expr)
    {
        var o = (JsonObject)expr!;
        switch (o["t"]!.GetValue<string>())
        {
            case "num": return o["v"]!.GetValue<double>().ToString(CultureInfo.InvariantCulture);
            case "str": return o["v"]!.GetValue<string>();
            case "bool": return o["v"]!.GetValue<bool>() ? "true" : "false";
            case "var": return Get(s, o["name"]!.GetValue<string>());
            case "not": return Truthy(Eval(s, o["a"])) ? "false" : "true";
            case "bin":
                return o["op"]!.GetValue<string>() == "&&"
                    ? (Truthy(Eval(s, o["a"])) && Truthy(Eval(s, o["b"])) ? "true" : "false")
                    : (Truthy(Eval(s, o["a"])) || Truthy(Eval(s, o["b"])) ? "true" : "false");
            case "cmp":
            {
                var a = Eval(s, o["a"]); var b = Eval(s, o["b"]); var op = o["op"]!.GetValue<string>();
                bool num = double.TryParse(a, NumberStyles.Float, CultureInfo.InvariantCulture, out var x) & double.TryParse(b, NumberStyles.Float, CultureInfo.InvariantCulture, out var y);
                bool r = op switch
                {
                    "==" => num ? x == y : a == b,
                    "!=" => num ? x != y : a != b,
                    ">=" => num && x >= y, "<=" => num && x <= y, ">" => num && x > y, "<" => num && x < y,
                    _ => false
                };
                return r ? "true" : "false";
            }
            case "fn":
            {
                var arg = o["args"]![0]!.GetValue<string>();
                bool r = o["name"]!.GetValue<string>() switch
                {
                    "has" => s.Evidence.Contains(arg),
                    "concl" => _db.ConclusionRequires[arg].All(s.Evidence.Contains),
                    "alive" => !s.Dead.Contains(arg),
                    "puzzle" => Get(s, "puz." + arg) == "true",
                    "visited" => Get(s, "vis." + arg) == "true",
                    "episodeDone" => true,
                    _ => false
                };
                return r ? "true" : "false";
            }
        }
        throw new InvalidOperationException("bad expression");
    }

    public static bool Truthy(string v) => v is not ("false" or "0" or "none" or "");
}
