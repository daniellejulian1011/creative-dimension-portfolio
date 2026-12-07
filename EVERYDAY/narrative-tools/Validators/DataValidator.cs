using System.Text.Json.Nodes;
using Everyday.Narrative.Compiler;
using Everyday.Narrative.Simulation;

namespace Everyday.Narrative.Validators;

/// <summary>Consistency checks over the data files (locations, evidence graph, puzzles, endings, schedules).</summary>
public static class DataValidator
{
    public static void Validate(ContentDb db, Diagnostics d)
    {
        var art = db.Locations["artSize"]!.AsArray();
        int W = art[0]!.GetValue<int>(), H = art[1]!.GetValue<int>();
        foreach (var (id, loc) in db.LocationMap)
        {
            foreach (var (aid, a) in loc["anchors"]!.AsObject())
            {
                double x = a!["x"]!.GetValue<double>(), y = a["y"]!.GetValue<double>(), h = a["h"]!.GetValue<double>();
                if (x < 0 || x > W || y < 0 || y > H) d.Error("locations.json", 0, $"{id}.{aid}: feet outside the art");
                if (h <= 20 || y - h < -40) d.Error("locations.json", 0, $"{id}.{aid}: implausible height {h} (head above frame)");
            }
            foreach (var p in loc["paths"]!.AsArray())
                foreach (var end in p!.AsArray())
                    if (!loc["anchors"]!.AsObject().ContainsKey(end!.GetValue<string>())) d.Error("locations.json", 0, $"{id}: path references unknown anchor {end}");
            foreach (var o in loc["occluders"]!.AsArray())
            {
                var poly = o!["poly"]!.AsArray();
                if (poly.Count < 6 || poly.Count % 2 != 0) d.Error("locations.json", 0, $"{id}.{o["id"]}: polygon needs ≥3 points");
                double maxY = poly.Where((_, i) => i % 2 == 1).Max(v => v!.GetValue<double>());
                if (o["baseY"]!.GetValue<double>() + 1 < maxY - 40) d.Warn("locations.json", 0, $"{id}.{o["id"]}: baseY is far above the polygon's lowest point");
            }
            foreach (var (hid, r) in loc["hotspots"]!.AsObject())
            {
                var rr = r!.AsArray().Select(v => v!.GetValue<double>()).ToArray();
                if (rr[2] <= rr[0] || rr[3] <= rr[1]) d.Error("locations.json", 0, $"{id}.{hid}: empty hotspot rectangle");
            }
        }
        foreach (var (pid, p) in db.PropMap)
            if (!db.ObjectIds.Contains(p["object"]!.GetValue<string>())) d.Error("locations.json", 0, $"prop {pid}: unknown object art '{p["object"]}'");

        foreach (var (cid, req) in db.ConclusionRequires)
            foreach (var r in req) if (!db.EvidenceMap.ContainsKey(r)) d.Error("evidence.json", 0, $"{cid} requires unknown evidence {r}");
        foreach (var (eid, e) in db.EvidenceMap)
        {
            if (e["art"] is { } a && !db.ObjectIds.Contains(a.GetValue<string>())) d.Error("evidence.json", 0, $"{eid}: unknown art '{a}'");
            var kind = e["kind"]!.GetValue<string>();
            if (kind is not ("observation" or "testimony")) d.Error("evidence.json", 0, $"{eid}: only observation/testimony can be granted; corroboration and conclusions are computed");
        }
        foreach (var c in db.Evidence["corroborations"]!.AsArray())
            foreach (var f in c!["facts"]!.AsArray())
                if (!db.EvidenceMap.ContainsKey(f!.GetValue<string>())) d.Error("evidence.json", 0, $"corroboration {c["id"]}: unknown fact {f}");

        foreach (var (pid, p) in db.PuzzleMap)
        {
            var type = p["type"]!.GetValue<string>();
            if (p["hints"] is not JsonArray h || h.Count == 0) d.Error("puzzles.json", 0, $"{pid}: every puzzle needs hints");
            if (p["reward"] is JsonArray rw) foreach (var r in rw) if (!db.EvidenceMap.ContainsKey(r!.GetValue<string>())) d.Error("puzzles.json", 0, $"{pid}: unknown reward {r}");
            switch (type)
            {
                case "match":
                    var targets = p["targets"]!.AsArray().Select(t => t!.GetValue<string>()).ToHashSet();
                    foreach (var it in p["items"]!.AsArray()) if (!targets.Contains(it!["answer"]!.GetValue<string>())) d.Error("puzzles.json", 0, $"{pid}: answer {it["answer"]} not among targets");
                    break;
                case "contradiction":
                    var sids = p["statements"]!.AsArray().Select(s => s!["id"]!.GetValue<string>()).ToHashSet();
                    foreach (var s in p["statements"]!.AsArray())
                        if (s!["evidence"] is { } ev && !db.EvidenceMap.ContainsKey(ev.GetValue<string>())) d.Error("puzzles.json", 0, $"{pid}: unknown evidence {ev}");
                    foreach (var pair in p["pairs"]!.AsArray()) foreach (var x in pair!.AsArray()) if (!sids.Contains(x!.GetValue<string>())) d.Error("puzzles.json", 0, $"{pid}: pair references unknown statement {x}");
                    if (p["pairs"]!.AsArray().Count < p["rounds"]!.GetValue<int>()) d.Error("puzzles.json", 0, $"{pid}: fewer solutions than rounds");
                    break;
                case "detail":
                    if (!db.ObjectIds.Contains(p["image"]!["ref"]!.GetValue<string>())) d.Error("puzzles.json", 0, $"{pid}: unknown image {p["image"]!["ref"]}");
                    break;
                case "sequence":
                    var times = p["items"]!.AsArray().Select(i => i!["time"]!.GetValue<string>()).ToList();
                    if (times.Count < 3) d.Error("puzzles.json", 0, $"{pid}: a sequence needs at least three items");
                    break;
                case "interpret":
                    foreach (var q in p["questions"]!.AsArray())
                        if (q!["answer"]!.GetValue<int>() >= q["options"]!.AsArray().Count) d.Error("puzzles.json", 0, $"{pid}: answer index out of range");
                    break;
                case "deduction":
                    foreach (var c in p["claims"]!.AsArray()) if (!db.ConclusionRequires.ContainsKey(c!["conclusion"]!.GetValue<string>())) d.Error("puzzles.json", 0, $"{pid}: unknown conclusion {c["conclusion"]}");
                    break;
                default: d.Error("puzzles.json", 0, $"{pid}: unknown puzzle type {type}"); break;
            }
        }

        var endings = db.Endings["endings"]!.AsArray();
        var ids = endings.Select(e => e!["id"]!.GetValue<string>()).ToHashSet();
        foreach (var e in EndingEvaluator.All) if (!ids.Contains(e)) d.Error("endings.json", 0, $"ending '{e}' has no content");
        if (endings.Count != 15) d.Error("endings.json", 0, $"expected 15 endings, found {endings.Count}");
        foreach (var kind in new[] { "good", "neutral", "bad" })
            if (endings.Count(e => e!["type"]!.GetValue<string>() == kind) != 5) d.Error("endings.json", 0, $"there must be exactly five {kind} endings");
        var arrangements = new HashSet<string>(); var tableaux = new HashSet<string>();
        foreach (var e in endings)
        {
            if (!arrangements.Add(e!["music"]!.ToJsonString())) d.Error("endings.json", 0, $"{e["id"]}: musical arrangement duplicates another ending");
            if (!tableaux.Add(e["tableau"]!.ToJsonString())) d.Error("endings.json", 0, $"{e["id"]}: ending artwork duplicates another ending");
            if ((e["epilogue"] as JsonArray)?.Count < 6) d.Error("endings.json", 0, $"{e["id"]}: epilogue too short");
        }

        foreach (var (cid, sched) in db.Schedules["characters"]!.AsObject())
        {
            if (!db.CharacterIds.Contains(cid)) d.Error("schedules.json", 0, $"unknown character {cid}");
            foreach (var (day, slots) in sched!.AsObject())
                foreach (var (phase, place) in slots!.AsObject())
                {
                    if (!ContentDb.Times.Contains(phase)) d.Error("schedules.json", 0, $"{cid}.{day}: unknown phase {phase}");
                    var pl = place!.GetValue<string>();
                    if (pl.StartsWith("street:") && !db.LocationMap["street"]["anchors"]!.AsObject().ContainsKey(pl[7..]))
                        d.Error("schedules.json", 0, $"{cid}.{day}.{phase}: unknown street anchor {pl}");
                }
        }
        foreach (var (cid, _) in db.Ambient["characters"]!.AsObject())
            if (!db.CharacterIds.Contains(cid)) d.Error("ambient.json", 0, $"unknown character {cid}");
    }
}
