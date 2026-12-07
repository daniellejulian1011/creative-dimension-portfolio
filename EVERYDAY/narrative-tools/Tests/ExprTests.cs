using System.Text.Json.Nodes;
using Everyday.Narrative.Compiler;
using Xunit;

namespace Everyday.Narrative.Tests;

public class ExprTests
{
    [Fact]
    public void And_binds_tighter_than_or()
    {
        var e = Expr.Parse("a || b && c");
        Assert.Equal("||", e["op"]!.GetValue<string>());
        Assert.Equal("&&", e["b"]!["op"]!.GetValue<string>());
    }

    [Fact]
    public void Parentheses_override_precedence()
    {
        var e = Expr.Parse("(a || b) && c");
        Assert.Equal("&&", e["op"]!.GetValue<string>());
        Assert.Equal("||", e["a"]!["op"]!.GetValue<string>());
    }

    [Fact]
    public void Negation_and_comparison()
    {
        var e = Expr.Parse("!flag.x && rel.C02 >= 2");
        Assert.Equal("not", e["a"]!["t"]!.GetValue<string>());
        Assert.Equal("cmp", e["b"]!["t"]!.GetValue<string>());
        Assert.Equal(2.0, e["b"]!["b"]!["v"]!.GetValue<double>());
    }

    [Fact]
    public void Function_calls_capture_arguments()
    {
        var e = Expr.Parse("has(ev_knife_bag)");
        Assert.Equal("fn", e["t"]!.GetValue<string>());
        Assert.Equal("has", e["name"]!.GetValue<string>());
        Assert.Equal("ev_knife_bag", e["args"]![0]!.GetValue<string>());
    }

    [Fact]
    public void Unknown_function_is_rejected()
    {
        Assert.Throws<FormatException>(() => Expr.Parse("teleport(C01)"));
    }

    [Fact]
    public void Trailing_tokens_are_rejected()
    {
        Assert.Throws<FormatException>(() => Expr.Parse("a b"));
        Assert.Throws<FormatException>(() => Expr.Parse("(a || b"));
    }

    [Fact]
    public void Effects_parse_all_operators()
    {
        var fx = Expr.ParseEffects("community += 1; rel.C05 -= 2; accused = C01; flag.seen");
        Assert.Equal(4, fx.Count);
        Assert.Equal("+=", fx[0]!["op"]!.GetValue<string>());
        Assert.Equal("-=", fx[1]!["op"]!.GetValue<string>());
        Assert.Equal("C01", fx[2]!["value"]!["name"]!.GetValue<string>());
        Assert.True(fx[3]!["value"]!["v"]!.GetValue<bool>());
    }

    [Fact]
    public void Vars_lists_every_variable_read()
    {
        var vars = Expr.Vars(Expr.Parse("a && (b || !c) && d >= 3")).ToHashSet();
        Assert.True(vars.SetEquals(new[] { "a", "b", "c", "d" }));
    }
}
