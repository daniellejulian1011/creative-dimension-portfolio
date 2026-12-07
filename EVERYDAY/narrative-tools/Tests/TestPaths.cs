namespace Everyday.Narrative.Tests;

internal static class TestPaths
{
    /// <summary>The EVERYDAY folder (contains content/ and tests/), found by walking up from the test binary.</summary>
    public static string Root
    {
        get
        {
            for (var d = new DirectoryInfo(AppContext.BaseDirectory); d is not null; d = d.Parent)
                if (Directory.Exists(Path.Combine(d.FullName, "content", "episodes")) && Directory.Exists(Path.Combine(d.FullName, "tests")))
                    return d.FullName;
            throw new InvalidOperationException("EVERYDAY root not found");
        }
    }
    public static string Content => Path.Combine(Root, "content");

    /// <summary>Write a throwaway .evd file and return its path.</summary>
    public static string TempEpisode(string text)
    {
        var dir = Path.Combine(Path.GetTempPath(), "everyday-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        var path = Path.Combine(dir, "E01.evd");
        File.WriteAllText(path, text);
        return path;
    }
}
