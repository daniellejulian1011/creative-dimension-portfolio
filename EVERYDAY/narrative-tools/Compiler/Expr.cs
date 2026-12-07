using System.Globalization;
using System.Text.Json.Nodes;

namespace Everyday.Narrative.Compiler;

/// <summary>
/// Condition / value expressions. Compiled to a JSON AST so the browser runtime never evaluates
/// strings. Grammar:  or := and ('||' and)* ; and := unary ('&&' unary)* ;
/// unary := '!' unary | cmp ; cmp := atom (op atom)? ; atom := num | str | true | false | ident | ident '(' args ')' | '(' or ')'
/// </summary>
public static class Expr
{
    public static readonly HashSet<string> Functions = new(StringComparer.Ordinal)
        { "has", "concl", "alive", "visited", "puzzle", "episodeDone", "corroborated" };

    private sealed class Lexer
    {
        private readonly string _s; private int _i;
        public Lexer(string s) { _s = s; }
        public List<string> Tokens()
        {
            var t = new List<string>();
            while (_i < _s.Length)
            {
                char c = _s[_i];
                if (char.IsWhiteSpace(c)) { _i++; continue; }
                if (c == '"')
                {
                    int j = _s.IndexOf('"', _i + 1);
                    if (j < 0) throw new FormatException("unterminated string");
                    t.Add(_s.Substring(_i, j - _i + 1)); _i = j + 1; continue;
                }
                if (char.IsLetterOrDigit(c) || c == '_' || c == '.' || (c == '-' && _i + 1 < _s.Length && char.IsDigit(_s[_i + 1]) && (t.Count == 0 || IsOp(t[^1]))))
                {
                    int j = _i + 1;
                    while (j < _s.Length && (char.IsLetterOrDigit(_s[j]) || _s[j] == '_' || _s[j] == '.')) j++;
                    t.Add(_s[_i..j]); _i = j; continue;
                }
                string two = _i + 1 < _s.Length ? _s.Substring(_i, 2) : "";
                if (two is "&&" or "||" or "==" or "!=" or ">=" or "<=") { t.Add(two); _i += 2; continue; }
                if ("!<>(),".IndexOf(c) >= 0) { t.Add(c.ToString()); _i++; continue; }
                throw new FormatException($"unexpected character '{c}'");
            }
            return t;
        }
        private static bool IsOp(string s) => s is "&&" or "||" or "==" or "!=" or ">=" or "<=" or "<" or ">" or "(" or "," or "!";
    }

    public static JsonObject Parse(string src)
    {
        var toks = new Lexer(src).Tokens();
        int p = 0;
        string Peek() => p < toks.Count ? toks[p] : "";
        string Next() => toks[p++];

        JsonObject Or()
        {
            var a = And();
            while (Peek() == "||") { Next(); a = new JsonObject { ["t"] = "bin", ["op"] = "||", ["a"] = a, ["b"] = And() }; }
            return a;
        }
        JsonObject And()
        {
            var a = Unary();
            while (Peek() == "&&") { Next(); a = new JsonObject { ["t"] = "bin", ["op"] = "&&", ["a"] = a, ["b"] = Unary() }; }
            return a;
        }
        JsonObject Unary()
        {
            if (Peek() == "!") { Next(); return new JsonObject { ["t"] = "not", ["a"] = Unary() }; }
            return Cmp();
        }
        JsonObject Cmp()
        {
            var a = Atom();
            if (Peek() is "==" or "!=" or ">=" or "<=" or "<" or ">")
            {
                var op = Next();
                return new JsonObject { ["t"] = "cmp", ["op"] = op, ["a"] = a, ["b"] = Atom() };
            }
            return a;
        }
        JsonObject Atom()
        {
            if (p >= toks.Count) throw new FormatException("unexpected end of expression");
            var tk = Next();
            if (tk == "(") { var e = Or(); if (p >= toks.Count || Next() != ")") throw new FormatException("expected ')'"); return e; }
            if (tk.StartsWith('"')) return new JsonObject { ["t"] = "str", ["v"] = tk[1..^1] };
            if (tk is "true" or "false") return new JsonObject { ["t"] = "bool", ["v"] = tk == "true" };
            if (double.TryParse(tk, NumberStyles.Float, CultureInfo.InvariantCulture, out var d)) return new JsonObject { ["t"] = "num", ["v"] = d };
            if (Peek() == "(")
            {
                if (!Functions.Contains(tk)) throw new FormatException($"unknown function '{tk}'");
                Next();
                var args = new JsonArray();
                while (Peek() != ")")
                {
                    if (p >= toks.Count) throw new FormatException($"unclosed call to '{tk}'");
                    var a = Next();
                    args.Add(a.StartsWith('"') ? a[1..^1] : a);
                    if (Peek() == ",") Next();
                }
                Next();
                return new JsonObject { ["t"] = "fn", ["name"] = tk, ["args"] = args };
            }
            // bare enum literals (C01, none, arrested …) are resolved against the variable type by the validator
            return new JsonObject { ["t"] = "var", ["name"] = tk };
        }

        var r = Or();
        if (p != toks.Count) throw new FormatException($"unexpected token '{toks[p]}'");
        return r;
    }

    /// <summary>Parse "a += 1; flag.x = true; accused = C01" into effect objects.</summary>
    public static JsonArray ParseEffects(string src)
    {
        var arr = new JsonArray();
        foreach (var part in src.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            string op; int idx;
            if ((idx = part.IndexOf("+=", StringComparison.Ordinal)) > 0) op = "+=";
            else if ((idx = part.IndexOf("-=", StringComparison.Ordinal)) > 0) op = "-=";
            else if ((idx = part.IndexOf('=')) > 0) op = "=";
            else
            {
                // bare "flag.x" means set true
                arr.Add(new JsonObject { ["target"] = part, ["op"] = "=", ["value"] = new JsonObject { ["t"] = "bool", ["v"] = true } });
                continue;
            }
            var target = part[..idx].Trim();
            var value = part[(idx + op.Length)..].Trim();
            arr.Add(new JsonObject { ["target"] = target, ["op"] = op, ["value"] = Parse(value) });
        }
        return arr;
    }

    /// <summary>All variable names an expression reads (for relevance pruning and validation).</summary>
    public static IEnumerable<string> Vars(JsonNode? n)
    {
        if (n is not JsonObject o) yield break;
        var t = o["t"]?.GetValue<string>();
        if (t == "var") yield return o["name"]!.GetValue<string>();
        foreach (var k in new[] { "a", "b" })
            if (o[k] is JsonObject c) foreach (var v in Vars(c)) yield return v;
    }
}
