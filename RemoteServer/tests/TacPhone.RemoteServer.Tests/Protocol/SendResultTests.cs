using System.Text.Json;
using TacPhone.RemoteServer.Protocol;

namespace TacPhone.RemoteServer.Tests.Protocol;

public sealed class SendResultTests
{
    [Fact]
    public void SendResult_CarriesRequestedDeliveredAndUnknown()
    {
        var json = ServerFrames.SendResult(2, 1, ["p_gone"]);

        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        Assert.Equal("send-result", root.GetProperty("t").GetString());
        Assert.Equal(2, root.GetProperty("requested").GetInt32());
        Assert.Equal(1, root.GetProperty("delivered").GetInt32());

        var unknown = root.GetProperty("unknown");
        Assert.Equal(JsonValueKind.Array, unknown.ValueKind);
        Assert.Equal("p_gone", Assert.Single(unknown.EnumerateArray()).GetString());
    }

    [Fact]
    public void SendResult_WritesAnEmptyUnknownArray()
    {
        var json = ServerFrames.SendResult(0, 0, []);

        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        Assert.Equal(JsonValueKind.Array, root.GetProperty("unknown").ValueKind);
        Assert.Empty(root.GetProperty("unknown").EnumerateArray());
    }

    // The raw string pins the wire shape: key order, and the omission of null
    // fields (secret, label, url, deviceToken).
    [Theory]
    [InlineData("pong", """{"t":"pong"}""")]
    [InlineData("ping", """{"t":"ping"}""")]
    [InlineData("auth-ok-no-secret", """{"t":"auth-ok","proto":1,"hostId":"h1"}""")]
    [InlineData("auth-ok-with-secret", """{"t":"auth-ok","proto":1,"hostId":"h1","secret":"s1"}""")]
    [InlineData("send-result", """{"t":"send-result","requested":2,"delivered":1,"unknown":["p_gone"]}""")]
    [InlineData("peer-joined",
        """{"t":"peer-joined","peerId":"p_1","label":"test phone","via":"owner","connectedAt":"2026-10-30T12:00:00Z","firstSeenAt":"2026-10-30T10:00:00Z"}""")]
    [InlineData("peer-joined-no-label",
        """{"t":"peer-joined","peerId":"p_1","via":"owner","connectedAt":"2026-10-30T12:00:00Z","firstSeenAt":"2026-10-30T10:00:00Z"}""")]
    [InlineData("peer-left", """{"t":"peer-left","peerId":"p_1","reason":"kicked"}""")]
    [InlineData("code", """{"t":"code","code":"ABCD-EFGH-12","expiresIn":120}""")]
    [InlineData("code-used", """{"t":"code-used"}""")]
    [InlineData("share-with-url", """{"t":"share","key":"k1","url":"https://tacphone.arma3.io/#s=k1","expiresIn":3600}""")]
    [InlineData("share-no-url", """{"t":"share","key":"k1","expiresIn":3600}""")]
    [InlineData("share-revoked", """{"t":"share-revoked"}""")]
    [InlineData("error", """{"t":"error","code":"proto","message":"unsupported frame"}""")]
    [InlineData("attach-ok-with-token", """{"t":"attach-ok","hostId":"h1","peerId":"p_1","deviceToken":"d1"}""")]
    [InlineData("attach-ok-no-token", """{"t":"attach-ok","hostId":"h1","peerId":"p_1"}""")]
    [InlineData("host-offline", """{"t":"host-offline"}""")]
    [InlineData("rejected", """{"t":"rejected","reason":"bad-token"}""")]
    [InlineData("peer-kicked", """{"t":"peer-kicked","reason":"kicked"}""")]
    public void EachBuilder_PinsTheWireShape(string name, string expected)
    {
        // firstSeenAt is a non-UTC +02:00 instant, exercising Iso()'s conversion.
        var connectedAt = new DateTimeOffset(2026, 10, 30, 12, 0, 0, TimeSpan.Zero);
        var firstSeenAt = new DateTimeOffset(2026, 10, 30, 12, 0, 0, TimeSpan.FromHours(2));

        var json = name switch
        {
            "pong" => ServerFrames.Pong(),
            "ping" => ServerFrames.Ping(),
            "auth-ok-no-secret" => ServerFrames.AuthOk("h1", null),
            "auth-ok-with-secret" => ServerFrames.AuthOk("h1", "s1"),
            "send-result" => ServerFrames.SendResult(2, 1, ["p_gone"]),
            "peer-joined" => ServerFrames.PeerJoined("p_1", "test phone", "owner", connectedAt, firstSeenAt),
            "peer-joined-no-label" => ServerFrames.PeerJoined("p_1", null, "owner", connectedAt, firstSeenAt),
            "peer-left" => ServerFrames.PeerLeft("p_1", "kicked"),
            "code" => ServerFrames.Code("ABCD-EFGH-12", 120),
            "code-used" => ServerFrames.CodeUsed(),
            "share-with-url" => ServerFrames.Share("k1", "https://tacphone.arma3.io/#s=k1", 3600),
            "share-no-url" => ServerFrames.Share("k1", null, 3600),
            "share-revoked" => ServerFrames.ShareRevoked(),
            "error" => ServerFrames.Error("proto", "unsupported frame"),
            "attach-ok-with-token" => ServerFrames.AttachOk("h1", "p_1", "d1"),
            "attach-ok-no-token" => ServerFrames.AttachOk("h1", "p_1", null),
            "host-offline" => ServerFrames.HostOffline(),
            "rejected" => ServerFrames.Rejected("bad-token"),
            "peer-kicked" => ServerFrames.PeerKicked("kicked"),
            _ => throw new ArgumentOutOfRangeException(nameof(name)),
        };

        Assert.Equal(expected, json);
    }

    [Theory]
    [InlineData(0, "2026-10-30T12:00:00Z")]
    [InlineData(2, "2026-10-30T10:00:00Z")]
    [InlineData(-5, "2026-10-30T17:00:00Z")]
    public void Iso_ConvertsToUtcWithSecondPrecision(int offsetHours, string expected)
    {
        var value = new DateTimeOffset(2026, 10, 30, 12, 0, 0, TimeSpan.FromHours(offsetHours));
        Assert.Equal(expected, ServerFrames.Iso(value));
    }
}
