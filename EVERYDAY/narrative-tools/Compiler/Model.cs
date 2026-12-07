using System.Text.Json.Nodes;

namespace Everyday.Narrative.Compiler;

/// <summary>Format version of the compiled narrative JSON consumed by the TypeScript runtime.</summary>
public static class FormatInfo
{
    public const int NarrativeFormat = 3;
}

public sealed class Episode
{
    public required string Id { get; init; }
    public required string File { get; init; }
    public string Title { get; set; } = "";
    public int Season { get; set; }
    public int Number { get; set; }
    public string Day { get; set; } = "";
    public string Summary { get; set; } = "";
    public List<Node> Nodes { get; } = new();
    public Dictionary<string, Node> NodeMap { get; } = new(StringComparer.Ordinal);
}

public sealed class Node
{
    public required string Id { get; init; }
    public int Line { get; init; }
    public bool Flashback { get; set; }
    public List<Op> Ops { get; } = new();
}

/// <summary>One instruction. Arguments are kept as JSON so the runtime contract stays data-driven.</summary>
public sealed class Op
{
    public required string Kind { get; init; }
    public int Line { get; init; }
    public JsonObject Args { get; init; } = new();

    public string? Str(string key) => Args.TryGetPropertyValue(key, out var v) && v is not null ? v.GetValue<string>() : null;

    public JsonObject ToJson()
    {
        var o = new JsonObject { ["op"] = Kind, ["line"] = Line };
        foreach (var kv in Args) o[kv.Key] = kv.Value?.DeepClone();
        return o;
    }
}

public sealed record Diagnostic(string Severity, string File, int Line, string Message)
{
    public override string ToString() => $"{File}:{Line}: {Severity}: {Message}";
}

public sealed class Diagnostics
{
    public List<Diagnostic> Items { get; } = new();
    public void Error(string file, int line, string msg) => Items.Add(new("error", file, line, msg));
    public void Warn(string file, int line, string msg) => Items.Add(new("warning", file, line, msg));
    public bool HasErrors => Items.Any(d => d.Severity == "error");
}
