using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace Everyday.Narrative.Compiler;

/// <summary>Loads the shared data files that scripts are validated against.</summary>
public sealed class ContentDb
{
    public required string Root { get; init; }
    public JsonObject Characters { get; private set; } = new();
    public JsonObject Locations { get; private set; } = new();
    public JsonObject Evidence { get; private set; } = new();
    public JsonObject Puzzles { get; private set; } = new();
    public JsonObject Endings { get; private set; } = new();
    public JsonObject Variables { get; private set; } = new();
    public JsonObject Ambient { get; private set; } = new();
    public JsonObject Schedules { get; private set; } = new();
    public JsonObject Objects { get; private set; } = new();

    public HashSet<string> CharacterIds { get; } = new(StringComparer.Ordinal);
    public HashSet<string> OffscreenIds { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, JsonObject> LocationMap { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, JsonObject> EvidenceMap { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, string[]> ConclusionRequires { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, JsonObject> PuzzleMap { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, JsonObject> PropMap { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, JsonObject> VariableMap { get; } = new(StringComparer.Ordinal);
    public HashSet<string> ObjectIds { get; } = new(StringComparer.Ordinal);

    public static readonly string[] Times = { "morning", "afternoon", "evening", "night" };
    public static readonly string[] Weathers = { "clear", "overcast", "rain", "storm", "fog" };
    public static readonly string[] Expressions =
    {
        "neutral", "happy", "gentle_smile", "forced_smile", "amused", "confused", "skeptical", "embarrassed", "worried",
        "irritated", "angry", "sad", "crying", "shocked", "frightened", "terrified", "suspicious", "withdrawn", "relieved", "exhausted"
    };
    public static readonly string[] Poses =
    {
        "idle", "relaxed", "nervous", "listening", "speaking", "look_away", "look_player", "turn_head", "greet", "wave", "walk",
        "stop", "sit", "stand", "arms_crossed", "hold", "startled", "distress", "enter", "leave"
    };
    public static readonly string[] EnterStyles = { "walk", "appear", "door", "fade" };

    public static ContentDb Load(string contentRoot)
    {
        var db = new ContentDb { Root = contentRoot };
        JsonObject Read(string name) => (JsonObject)JsonNode.Parse(File.ReadAllText(Path.Combine(contentRoot, "data", name)))!;
        db.Characters = Read("characters.json");
        db.Locations = Read("locations.json");
        db.Evidence = Read("evidence.json");
        db.Puzzles = Read("puzzles.json");
        db.Endings = Read("endings.json");
        db.Variables = Read("variables.json");
        db.Ambient = Read("ambient.json");
        db.Schedules = Read("schedules.json");
        var objPath = Path.Combine(contentRoot, "..", "assets-src", "objects", "objects.json");
        db.Objects = File.Exists(objPath) ? (JsonObject)JsonNode.Parse(File.ReadAllText(objPath))! : new JsonObject();

        foreach (var c in db.Characters["characters"]!.AsArray()) db.CharacterIds.Add(c!["id"]!.GetValue<string>());
        foreach (var c in db.Characters["offscreen"]!.AsArray()) db.OffscreenIds.Add(c!["id"]!.GetValue<string>());
        foreach (var l in db.Locations["locations"]!.AsArray()) db.LocationMap[l!["id"]!.GetValue<string>()] = l.AsObject();
        foreach (var kv in db.Locations["props"]!.AsObject()) db.PropMap[kv.Key] = kv.Value!.AsObject();
        foreach (var e in db.Evidence["evidence"]!.AsArray()) db.EvidenceMap[e!["id"]!.GetValue<string>()] = e.AsObject();
        foreach (var c in db.Evidence["conclusions"]!.AsArray())
            db.ConclusionRequires[c!["id"]!.GetValue<string>()] = c["requires"]!.AsArray().Select(x => x!.GetValue<string>()).ToArray();
        foreach (var p in db.Puzzles["puzzles"]!.AsArray()) db.PuzzleMap[p!["id"]!.GetValue<string>()] = p.AsObject();
        foreach (var kv in db.Variables["variables"]!.AsObject()) db.VariableMap[kv.Key] = kv.Value!.AsObject();
        foreach (var kv in db.Objects) db.ObjectIds.Add(kv.Key);
        foreach (var extra in new[] { "sketch_june" }) db.ObjectIds.Add(extra);
        return db;
    }

    /// <summary>Hash of every narrative source (normalised line endings), shared with the Node build.</summary>
    public static string SourceHash(string contentRoot)
    {
        var files = Directory.GetFiles(Path.Combine(contentRoot, "episodes"), "*.evd")
            .Concat(Directory.GetFiles(Path.Combine(contentRoot, "data"), "*.json"))
            .Select(f => (rel: Path.GetRelativePath(contentRoot, f).Replace('\\', '/'), full: f))
            .OrderBy(f => f.rel, StringComparer.Ordinal);
        using var sha = SHA256.Create();
        var buf = new MemoryStream();
        foreach (var (rel, full) in files)
        {
            var text = File.ReadAllText(full, Encoding.UTF8).Replace("\r\n", "\n");
            var bytes = Encoding.UTF8.GetBytes(rel + "\n" + text + "\n");
            buf.Write(bytes);
        }
        return Convert.ToHexString(sha.ComputeHash(buf.ToArray())).ToLowerInvariant();
    }
}
