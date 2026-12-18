using System.Text.Json;
using TacPhone.RemoteServer.Realtime;

namespace TacPhone.RemoteServer.Tests.Realtime;

public sealed class FileRequestTests
{
    private const string RequestJson = """
        {"k":"nr8","d":{"a":"main","c":"GetFile","path":"a/b.js"}}
        """;

    [Fact]
    public void TryParse_AcceptsAValidRequest()
    {
        Assert.True(FileRequest.TryParse(TestText.Utf8(RequestJson), out var requestKey, out var path));

        Assert.Equal("nr8", requestKey);
        Assert.Equal(@"a\b.js", path);
    }

    [Fact]
    public void TryParse_AcceptsAStringtablePath()
    {
        Assert.True(FileRequest.TryParse(
            TestText.Utf8("""{"k":"nr8","d":{"a":"main","c":"GetFile","path":"a/stringtable.xml"}}"""),
            out var requestKey,
            out var path));

        Assert.Equal("nr8", requestKey);
        Assert.Equal(@"a\stringtable.xml", path);
    }

    [Fact]
    public void TryParse_RejectsPathsOtherThanJavaScriptAndXml()
    {
        Assert.False(TryParse("""{"a":"main","c":"GetFile","path":"a/b.paa"}"""));
        Assert.False(TryParse("""{"a":"main","c":"GetFile","path":"a/b.json"}"""));
        Assert.False(TryParse("""{"a":"main","c":"GetFile","path":""}"""));
        Assert.False(TryParse("""{"a":"main","c":"GetFile"}"""));
        Assert.False(TryParse("""{"a":"main","c":"GetFile","path":42}"""));
    }

    [Fact]
    public void TryParse_RejectsTraversalPaths()
    {
        Assert.False(TryParse("""{"a":"main","c":"GetFile","path":"../a.js"}"""));
        Assert.False(TryParse("""{"a":"main","c":"GetFile","path":"a/../b.js"}"""));
    }

    [Fact]
    public void TryParse_RejectsAnotherCommandOrApp()
    {
        Assert.False(TryParse("""{"a":"main","c":"RequestTexture","path":"a/b.js"}"""));
        Assert.False(TryParse("""{"a":"map","c":"GetFile","path":"a/b.js"}"""));
    }

    [Fact]
    public void TryParse_RejectsMalformedFrames()
    {
        Assert.False(FileRequest.TryParse(ReadOnlySpan<byte>.Empty, out _, out _));
        Assert.False(FileRequest.TryParse(TestText.Utf8("not json"), out _, out _));
        Assert.False(FileRequest.TryParse(TestText.Utf8("[]"), out _, out _));
        Assert.False(FileRequest.TryParse(TestText.Utf8("""{"k":"nr8","d":"GetFile"}"""), out _, out _));
        Assert.False(FileRequest.TryParse(TestText.Utf8("""{"d":{"a":"main","c":"GetFile","path":"a.js"}}"""), out _, out _));
        Assert.False(FileRequest.TryParse(TestText.Utf8(RequestJson + "{}"), out _, out _));
    }

    public static IEnumerable<object[]> TryReadReplyScenarios =>
        SharedReplyScenarios.For("nr8", emptyStringData: null);

    [Theory]
    [MemberData(nameof(TryReadReplyScenarios))]
    public void TryReadReply_HandlesTheSharedScenarios(string json, bool ok, string? expectedKey, string? expectedData)
    {
        Assert.Equal(ok, FileRequest.TryReadReply(TestText.Utf8(json), out var requestKey, out var data));
        Assert.Equal(expectedKey, requestKey);
        Assert.Equal(expectedData, data);
    }

    [Fact]
    public void TryReadReply_RejectsATerrainChunkObject()
    {
        Assert.False(FileRequest.TryReadReply(
            TestText.Utf8("""{"k":"nr8","d":{"a":"main","c":"ReplyRequestTerrainSVG","index":0,"count":1,"part":0,"parts":1,"width":1,"height":1,"data":"x"}}"""),
            out _,
            out _));
    }

    [Fact]
    public void BuildReply_WritesTheRequestKeyAndPayload()
    {
        var reply = FileRequest.BuildReply("nr8", "console.log(\"quoted\");");

        using var document = JsonDocument.Parse(reply);
        Assert.Equal("nr8", document.RootElement.GetProperty("k").GetString());
        Assert.Equal("console.log(\"quoted\");", document.RootElement.GetProperty("d").GetString());
        Assert.Equal(2, document.RootElement.EnumerateObject().Count());
    }

    private static bool TryParse(string d) =>
        FileRequest.TryParse(TestText.Utf8($$"""{"k":"nr8","d":{{d}}}"""), out _, out _);
}
