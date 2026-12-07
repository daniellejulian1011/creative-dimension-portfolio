using System.Text.Json.Nodes;
using Everyday.Narrative.Simulation;
using Xunit;

namespace Everyday.Narrative.Tests;

/// <summary>The shared fixture also drives tests/unit/endings.test.ts, so both evaluators must agree.</summary>
public class EndingFixtureTests
{
    public static IEnumerable<object[]> Cases()
    {
        var root = (JsonObject)JsonNode.Parse(File.ReadAllText(Path.Combine(TestPaths.Root, "tests", "fixtures", "ending-cases.json")))!;
        foreach (var c in root["cases"]!.AsArray())
            yield return new object[] { c!["name"]!.GetValue<string>(), c["expect"]!.GetValue<string>(), c["inputs"]!.ToJsonString() };
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void Fixture_case_selects_expected_ending(string name, string expect, string inputsJson)
    {
        var o = (JsonObject)JsonNode.Parse(inputsJson)!;
        bool B(string k) => o[k]!.GetValue<bool>();
        int I(string k) => o[k]!.GetValue<int>();
        string S(string k) => o[k]!.GetValue<string>();
        var i = new EndingEvaluator.Inputs(B("playerDead"), B("leftEarly"), B("leftAfter"), S("accused"), B("accusedPublic"), B("wrongRetracted"),
            S("marisolFate"), B("simonAlive"), B("juneAlive"), I("caseStrength"), I("community"), I("allies"),
            B("theoTestifies"), B("toldGarrow"), B("warnedSimon"), B("warnedJune"));
        Assert.True(EndingEvaluator.Evaluate(i) == expect, $"{name}: expected {expect}, got {EndingEvaluator.Evaluate(i)}");
    }

    [Fact]
    public void Fixture_covers_all_fifteen_endings()
    {
        var expected = Cases().Select(c => (string)c[1]).ToHashSet();
        Assert.Equal(15, EndingEvaluator.All.Length);
        foreach (var e in EndingEvaluator.All) Assert.Contains(e, expected);
    }

    [Fact]
    public void Endings_data_matches_evaluator_ids()
    {
        var db = Compiler.ContentDb.Load(TestPaths.Content);
        var ids = db.Endings["endings"]!.AsArray().Select(e => e!["id"]!.GetValue<string>()).ToHashSet();
        Assert.True(ids.SetEquals(EndingEvaluator.All), "endings.json and EndingEvaluator.All differ");
    }
}
