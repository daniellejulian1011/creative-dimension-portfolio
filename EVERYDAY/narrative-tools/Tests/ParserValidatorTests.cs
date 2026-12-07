using Everyday.Narrative.Compiler;
using Everyday.Narrative.Validators;
using Xunit;

namespace Everyday.Narrative.Tests;

public class ParserValidatorTests
{
    private const string Header = "episode E01 \"Morning\"\nseason 1\nday \"Monday 14 September\"\nsummary \"Test.\"\n\n";

    private static (Episode? ep, Diagnostics d) Parse(string body)
    {
        var d = new Diagnostics();
        var ep = new ScriptParser(d).ParseFile(TestPaths.TempEpisode(Header + body));
        return (ep, d);
    }

    private static Diagnostics ParseAndValidate(string body)
    {
        var (ep, d) = Parse(body);
        Assert.NotNull(ep);
        var db = ContentDb.Load(TestPaths.Content);
        new ScriptValidator(db, d) { AllowPartial = true }.Validate(new List<Episode> { ep! });
        return d;
    }

    [Fact]
    public void Parses_header_nodes_and_ops()
    {
        var (ep, d) = Parse("node start\nscene street morning clear\nnarr: Hello.\nend\n");
        Assert.False(d.HasErrors, string.Join("\n", d.Items));
        Assert.Equal("E01", ep!.Id);
        Assert.Equal(1, ep.Season);
        Assert.Single(ep.Nodes);
        Assert.Equal(3, ep.Nodes[0].Ops.Count);
    }

    [Fact]
    public void Choice_items_keep_label_condition_effects_and_target()
    {
        var (ep, d) = Parse("node start\nchoice \"Pick.\"\n- \"“Yes.”\" [community >= 1] {community += 1} -> a\n- \"“No.”\" -> a\n\nnode a\nend\n");
        Assert.False(d.HasErrors, string.Join("\n", d.Items));
        var choice = ep!.Nodes[0].Ops.Single(o => o.Kind == "choice");
        var items = choice.Args["options"]!.AsArray();
        Assert.Equal(2, items.Count);
        Assert.NotNull(items[0]!["cond"]);
        Assert.Equal("a", items[0]!["target"]!.GetValue<string>());
    }

    [Fact]
    public void File_must_start_with_episode()
    {
        var d = new Diagnostics();
        var ep = new ScriptParser(d).ParseFile(TestPaths.TempEpisode("node start\nend\n"));
        Assert.Null(ep);
        Assert.True(d.HasErrors);
    }

    [Fact]
    public void Unknown_expression_is_an_error()
    {
        var d = ParseAndValidate("node start\nscene street morning clear\nenter C01 near walk nervous\nC01 (neutral) [idle]: Hi.\nend\n");
        Assert.Contains(d.Items, x => x.Severity == "error" && x.Message.Contains("nervous"));
    }

    [Fact]
    public void Speaking_before_entering_is_an_error()
    {
        var d = ParseAndValidate("node start\nscene street morning clear\nC05 (neutral) [idle]: I'm not here yet.\nend\n");
        Assert.Contains(d.Items, x => x.Severity == "error" && x.Message.Contains("C05"));
    }

    [Fact]
    public void Missing_goto_target_is_an_error()
    {
        var d = ParseAndValidate("node start\nscene street morning clear\ngoto nowhere\n");
        Assert.Contains(d.Items, x => x.Severity == "error" && x.Message.Contains("nowhere"));
    }

    [Fact]
    public void Unknown_evidence_is_an_error()
    {
        var d = ParseAndValidate("node start\nscene street morning clear\nevidence ev_made_up\nend\n");
        Assert.Contains(d.Items, x => x.Severity == "error" && x.Message.Contains("ev_made_up"));
    }

    [Fact]
    public void Examine_needs_a_leave_spot()
    {
        var d = ParseAndValidate("node start\nscene street morning clear\nexamine \"Look.\"\n- mailbox \"Mailbox\" -> start\n");
        Assert.Contains(d.Items, x => x.Severity == "error");
    }

    [Fact]
    public void Short_episode_is_warned_about()
    {
        var d = ParseAndValidate("node start\nscene street morning clear\nnarr: Only one line.\nend\n");
        Assert.Contains(d.Items, x => x.Severity == "warning" && x.Message.Contains("substantial"));
    }

    [Fact]
    public void Shipped_episodes_have_no_errors()
    {
        var d = new Diagnostics();
        var db = ContentDb.Load(TestPaths.Content);
        var parser = new ScriptParser(d);
        var eps = Directory.GetFiles(Path.Combine(TestPaths.Content, "episodes"), "*.evd").OrderBy(f => f, StringComparer.Ordinal)
            .Select(parser.ParseFile).Where(e => e is not null).Cast<Episode>().ToList();
        Assert.Equal(24, eps.Count);
        new ScriptValidator(db, d).Validate(eps);
        DataValidator.Validate(db, d);
        Assert.False(d.HasErrors, string.Join("\n", d.Items.Where(x => x.Severity == "error")));
        Assert.DoesNotContain(d.Items, x => x.Message.Contains("substantial"));
    }

    [Fact]
    public void Source_hash_is_stable()
    {
        Assert.Equal(ContentDb.SourceHash(TestPaths.Content), ContentDb.SourceHash(TestPaths.Content));
        Assert.Matches("^[0-9a-f]{16,}$", ContentDb.SourceHash(TestPaths.Content));
    }
}
