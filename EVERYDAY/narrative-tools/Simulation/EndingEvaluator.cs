using System.Globalization;

namespace Everyday.Narrative.Simulation;

/// <summary>
/// Ending selection. MUST stay identical to src/narrative/endings.ts — both are checked against
/// tests/fixtures/ending-cases.json.
/// </summary>
public static class EndingEvaluator
{
    public sealed record Inputs(
        bool PlayerDead, bool LeftEarly, bool LeftAfter, string Accused, bool AccusedPublic, bool WrongRetracted,
        string MarisolFate, bool SimonAlive, bool JuneAlive, int CaseStrength, int Community, int Allies,
        bool TheoTestifies, bool ToldGarrow, bool WarnedSimon, bool WarnedJune);

    public static readonly string[] All =
    {
        "daylight", "on_record", "together", "still_standing", "afterward",
        "forwarding_address", "open_case", "unfinished", "for_sale", "somewhere_else",
        "another_name", "wrong_person", "too_late", "unbelieved", "business_as_usual"
    };

    public static string Evaluate(Inputs i)
    {
        if (i.PlayerDead) return "another_name";
        if (i.LeftEarly) return "forwarding_address";
        if (i.AccusedPublic && i.Accused != "C01" && i.Accused != "none" && !i.WrongRetracted) return "wrong_person";
        if (i.Accused == "C01")
        {
            if (i.MarisolFate == "dead") return "unfinished";
            if (!i.SimonAlive || !i.JuneAlive) return "too_late";
            if (i.CaseStrength <= 2 && i.Community <= 2) return "unbelieved";
            if (i.CaseStrength <= 2) return "open_case";
            if (i.CaseStrength >= 6 && i.TheoTestifies && i.Community >= 4) return "afterward";
            if (i.CaseStrength >= 6 && i.ToldGarrow) return "on_record";
            if (i.Community >= 4 && i.Allies >= 4) return "together";
            if (i.WarnedSimon && i.WarnedJune) return "still_standing";
            return "daylight";
        }
        if (i.LeftAfter) return "somewhere_else";
        if (i.Community <= 1) return "for_sale";
        return "business_as_usual";
    }

    public static Inputs FromState(SimState s, StateRules r)
    {
        bool B(string n) => r.Get(s, n) == "true";
        int I(string n) => (int)double.Parse(r.Get(s, n), CultureInfo.InvariantCulture);
        return new Inputs(B("playerDead"), B("leftEarly"), B("leftAfter"), r.Get(s, "accused"), B("accusedPublic"), B("wrongRetracted"),
            r.Get(s, "marisolFate"), B("simonAlive") && !s.Dead.Contains("C06"), B("juneAlive") && !s.Dead.Contains("C05"),
            r.CaseStrength(s), I("community"), r.Allies(s), B("theoTestifies"), B("toldGarrow"), B("warnedSimon"), B("warnedJune"));
    }

    /// <summary>Ending-relevant variables (kept by relevance pruning even if no script reads them).</summary>
    public static readonly string[] Reads =
    {
        "playerDead", "leftEarly", "leftAfter", "accused", "accusedPublic", "wrongRetracted", "marisolFate",
        "simonAlive", "juneAlive", "community", "theoTestifies", "toldGarrow", "warnedSimon", "warnedJune"
    };
}
