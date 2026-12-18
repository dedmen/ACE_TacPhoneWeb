namespace TacPhone.RemoteServer.Tests.Realtime;

/// <summary>
/// The <c>TryReadReply</c> scenario set shared by the file, texture and terrain
/// request tests: the three readers build on the same <c>AppFrameJson</c>, so
/// most of the accepted/rejected behaviour is one code path. Each row is
/// (frame, ok, key, data) with "{key}" replaced by the class' request key. The
/// expected data for an empty string diverges: the terrain reader passes
/// <c>""</c> through, the file and texture readers report no data.
/// </summary>
internal static class SharedReplyScenarios
{
    public static IEnumerable<object[]> For(string key, string? emptyStringData)
    {
        yield return new object[]
        {
            $$"""{"k":"{{key}}","d":"payload"}""",
            true,
            key,
            "payload",
        };

        yield return new object[]
        {
            // "d" first: the parser is property-based, and the raw string
            // literal cannot end on the double closing brace of "d".
            $$"""{"d":{"ok":false,"error":"missing"},"k":"{{key}}"}""",
            true,
            key,
            null!,
        };

        yield return new object[]
        {
            $$"""{"k":"{{key}}","d":""}""",
            true,
            key,
            emptyStringData!,
        };

        yield return new object[]
        {
            $$"""{"k":"{{key}}","d":42}""",
            true,
            key,
            null!,
        };

        yield return new object[] { """{"d":"payload"}""", false, string.Empty, null! };
        yield return new object[] { """{"k":7,"d":"payload"}""", false, string.Empty, null! };
        yield return new object[] { $$"""{"k":"{{key}}"}""", false, string.Empty, null! };
        yield return new object[] { string.Empty, false, string.Empty, null! };
    }
}
