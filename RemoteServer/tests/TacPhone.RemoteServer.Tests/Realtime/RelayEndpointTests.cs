using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Logging.Abstractions;
using TacPhone.RemoteServer.Configuration;
using TacPhone.RemoteServer.Infrastructure;
using TacPhone.RemoteServer.Protocol;
using TacPhone.RemoteServer.Realtime;
using TacPhone.RemoteServer.Tests.Storage;

namespace TacPhone.RemoteServer.Tests.Realtime;

/// <summary>
/// Drives <see cref="RelayEndpoint.HandleAsync"/> end to end with two fake
/// WebSockets (one game side, one browser side): auth, attach, application
/// frame forwarding, send fan-out, kick and the oversized-frame guard.
/// </summary>
public sealed class RelayEndpointTests
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(10);

    // ------------------------------------------------------------ game auth

    [Fact]
    public async Task GameAuth_KnownHostReceivesAuthOkWithoutAReplacementSecret()
    {
        await using var fixture = await CreateEndpointAsync();
        var (hostId, secret) = await fixture.Db.CreateHostAsync();

        var game = new FakeWebSocket();
        var session = RunEndpointAsync(fixture.Endpoint, game,
            $$"""{"t":"auth","proto":1,"role":"game","hostId":"{{hostId}}","secret":"{{secret}}"}""");

        Assert.Equal(
            $$"""{"t":"auth-ok","proto":1,"hostId":"{{hostId}}"}""",
            await NextGameFrameAsync(game));

        // The session is registered right after auth-ok is queued, but on a
        // different thread; wait for it instead of racing the writer task.
        await WaitForAsync(() => fixture.Registry.HostCount == 1);
        Assert.Single(fixture.Registry.Snapshot());

        game.EnqueueClose();
        await session.WaitAsync(Timeout);
        Assert.Empty(fixture.Registry.Snapshot());
    }

    [Fact]
    public async Task GameAuth_UnknownHostReceivesAnIssuedIdentity()
    {
        await using var fixture = await CreateEndpointAsync();

        var game = new FakeWebSocket();
        var session = RunEndpointAsync(fixture.Endpoint, game, """{"t":"auth","proto":1,"role":"game"}""");

        var frame = ReadNode(await NextGameFrameAsync(game));
        Assert.Equal("auth-ok", Str(frame, "t"));
        Assert.Equal(1, frame["proto"]!.GetValue<int>());
        Assert.True(CrockfordBase32.IsHostId(Str(frame, "hostId")));
        Assert.False(string.IsNullOrEmpty(Str(frame, "secret")));

        game.EnqueueClose();
        await session.WaitAsync(Timeout);
    }

    [Fact]
    public async Task OversizedFirstFrame_IsRejectedWithTooLarge()
    {
        await using var fixture = await CreateEndpointAsync(options => options.Limits.MaxFirstFrameBytes = 1024);

        var game = new FakeWebSocket();
        var session = RunEndpointAsync(fixture.Endpoint, game);

        var firstFrame = $$"""{"t":"auth","proto":1,"role":"game","label":"{{new string('x', 1500)}}"}""";
        Assert.True(firstFrame.Length > 1024);
        game.EnqueueText(firstFrame);

        var (type, payload) = await game.NextSendAsync(CancellationToken.None).WaitAsync(Timeout);
        Assert.Equal(WebSocketMessageType.Text, type);

        // The role is only known once the first frame is parsed, so this error
        // goes out unframed (plain JSON, no RELAY: prefix).
        Assert.Equal(
            """{"t":"error","code":"too-large","message":"first frame exceeds MaxFirstFrameBytes"}""",
            Encoding.UTF8.GetString(payload));

        var close = await game.CloseAsyncCalled.Task.WaitAsync(Timeout);
        Assert.Equal("too-large", close.Reason);
        Assert.Empty(fixture.Registry.Snapshot());
    }

    // ------------------------------------------------------------- relayed

    [Fact]
    public async Task ClientClose_NotifiesTheGameWithPeerLeft()
    {
        await using var relay = await AttachClientAsync();

        Assert.Equal(1, relay.Registry.ClientCount);

        relay.Client.EnqueueClose();
        await relay.ClientSession.WaitAsync(Timeout);

        var left = ReadNode(await NextGameFrameAsync(relay.Game));
        Assert.Equal("peer-left", Str(left, "t"));
        Assert.Equal(relay.PeerId, Str(left, "peerId"));
        Assert.Equal("closed", Str(left, "reason"));
        Assert.Equal(0, relay.Registry.ClientCount);

        relay.Game.EnqueueClose();
        await relay.GameSession.WaitAsync(Timeout);
        Assert.Empty(relay.Registry.Snapshot());
    }

    [Fact]
    public async Task BrowserAppFrame_IsForwardedToTheGameWithThePeerPrefix()
    {
        await using var relay = await AttachClientAsync();

        const string appFrame = """{"k":"nr1","d":{"a":"main","c":"Echo"}}""";
        relay.Client.EnqueueText(appFrame);

        Assert.Equal($"{relay.PeerId}\n{appFrame}", await NextGameFrameAsync(relay.Game));
    }

    [Fact]
    public async Task GameSend_FanOutsThePayloadAndReportsDelivered()
    {
        await using var relay = await AttachClientAsync();

        relay.Game.EnqueueText("""{"t":"send","targets":["*"],"data":"hello"}""");

        var (type, payload) = await relay.Client.NextSendAsync(CancellationToken.None).WaitAsync(Timeout);
        Assert.Equal(WebSocketMessageType.Binary, type);
        Assert.Equal("hello", Encoding.UTF8.GetString(payload));

        var result = ReadNode(await NextGameFrameAsync(relay.Game));
        Assert.Equal("send-result", Str(result, "t"));
        Assert.Equal(1, result["requested"]!.GetValue<int>());
        Assert.Equal(1, result["delivered"]!.GetValue<int>());
        Assert.Empty(result["unknown"]!.AsArray());
    }

    [Fact]
    public async Task GameKick_ClosesThePeerAndReportsPeerLeft()
    {
        await using var relay = await AttachClientAsync();

        relay.Game.EnqueueText($$"""{"t":"kick","peerId":"{{relay.PeerId}}"}""");

        var (type, payload) = await relay.Client.NextSendAsync(CancellationToken.None).WaitAsync(Timeout);
        Assert.Equal(WebSocketMessageType.Text, type);
        Assert.Equal("""{"t":"peer-kicked","reason":"kicked"}""", Encoding.UTF8.GetString(payload));

        await relay.Client.CloseAsyncCalled.Task.WaitAsync(Timeout);

        var left = ReadNode(await NextGameFrameAsync(relay.Game));
        Assert.Equal("peer-left", Str(left, "t"));
        Assert.Equal(relay.PeerId, Str(left, "peerId"));
        Assert.Equal("kicked", Str(left, "reason"));
        Assert.Equal(0, relay.Registry.ClientCount);
    }

    // ---------------------------------------------------------- connection caps

    [Fact]
    public async Task HandleAsync_RefusesWith503_WhenTheConnectionCapIsReached()
    {
        await using var fixture = await CreateEndpointAsync(
            options => options.Limits.MaxConcurrentConnections = 1);
        var (hostId, secret) = await fixture.Db.CreateHostAsync();

        var game = new FakeWebSocket();
        var gameSession = RunEndpointAsync(fixture.Endpoint, game,
            $$"""{"t":"auth","proto":1,"role":"game","hostId":"{{hostId}}","secret":"{{secret}}"}""");
        await NextGameFrameAsync(game); // auth-ok: the single slot is in use

        var refused = new FakeWebSocket();
        var refusedFeature = new FakeWebSocketAcceptFeature(refused);
        var context = new DefaultHttpContext();
        context.Features.Set<IHttpWebSocketFeature>(refusedFeature);

        await fixture.Endpoint.HandleAsync(context, CancellationToken.None).WaitAsync(Timeout);

        // Refused before the accept: no socket, no session, no close handshake.
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, context.Response.StatusCode);
        Assert.False(refusedFeature.AcceptCalled);
        Assert.False(refused.CloseAsyncCalled.Task.IsCompleted);

        // The slot frees when the running session ends; the next peer gets in.
        game.EnqueueClose();
        await gameSession.WaitAsync(Timeout);

        var accepted = new FakeWebSocket();
        accepted.EnqueueClose();
        var acceptedFeature = new FakeWebSocketAcceptFeature(accepted);
        var second = new DefaultHttpContext();
        second.Features.Set<IHttpWebSocketFeature>(acceptedFeature);

        await fixture.Endpoint.HandleAsync(second, CancellationToken.None).WaitAsync(Timeout);

        Assert.True(acceptedFeature.AcceptCalled);
    }

    [Fact]
    public async Task ApplicationFramesAboveTheHandshakeCap_AreForwardedOnceAttached()
    {
        await using var fixture = await CreateEndpointAsync();
        var (hostId, secret) = await fixture.Db.CreateHostAsync();

        var game = new FakeWebSocket();
        var gameSession = RunEndpointAsync(fixture.Endpoint, game,
            $$"""{"t":"auth","proto":1,"role":"game","hostId":"{{hostId}}","secret":"{{secret}}"}""");
        await NextGameFrameAsync(game);

        var issued = await fixture.Db.Repository.IssueDeviceAsync(hostId, null, "test phone", null);
        var client = new FakeWebSocket();
        var clientSession = RunEndpointAsync(fixture.Endpoint, client,
            $$"""{"t":"attach","proto":1,"role":"client","deviceToken":"{{issued.Token}}"}""");

        var (_, attachPayload) = await client.NextSendAsync(CancellationToken.None).WaitAsync(Timeout);
        var peerId = Str(ReadNode(Encoding.UTF8.GetString(attachPayload)), "peerId");
        await NextGameFrameAsync(game); // peer-joined

        // Over the 4 KiB handshake cap, far below MaxFrameBytes: the parsed
        // first frame lifts the cap, so this must arrive at the game intact.
        var appFrame = new string('q', 8192);
        client.EnqueueText(appFrame);

        Assert.Equal($"{peerId}\n{appFrame}", await NextGameFrameAsync(game));

        game.EnqueueClose();
        client.EnqueueClose();
        await Task.WhenAll(gameSession, clientSession).WaitAsync(Timeout);
    }

    // ------------------------------------------------------------ pair codes

    [Fact]
    public async Task CodeAttach_RefundsTheCode_WhenTheHostIsFull_AndTheRetryAttaches()
    {
        TacPhoneOptions options = new();
        await using var fixture = await CreateEndpointAsync(o =>
        {
            options = o;
            o.Limits.MaxClientsPerHost = 1;
        });
        var (hostId, secret) = await fixture.Db.CreateHostAsync();

        var game = new FakeWebSocket();
        var gameSession = RunEndpointAsync(fixture.Endpoint, game,
            $$"""{"t":"auth","proto":1,"role":"game","hostId":"{{hostId}}","secret":"{{secret}}"}""");
        await NextGameFrameAsync(game);

        var firstDevice = await fixture.Db.Repository.IssueDeviceAsync(hostId, null, "first phone", null);
        var firstClient = new FakeWebSocket();
        var firstSession = RunEndpointAsync(fixture.Endpoint, firstClient,
            $$"""{"t":"attach","proto":1,"role":"client","deviceToken":"{{firstDevice.Token}}"}""");
        await firstClient.NextSendAsync(CancellationToken.None).WaitAsync(Timeout); // attach-ok
        await NextGameFrameAsync(game); // peer-joined: the host is now full

        var code = CrockfordBase32.FormatPairCode(CrockfordBase32.Random(CrockfordBase32.PairCodeLength));
        await fixture.Db.Repository.CreatePairCodeAsync(hostId, code, fixture.Db.Clock.UnixSeconds + 300);

        var second = new FakeWebSocket();
        var secondSession = RunEndpointAsync(fixture.Endpoint, second,
            $$"""{"t":"attach","proto":1,"role":"client","code":"{{code}}"}""");
        var (_, rejectedPayload) = await second.NextSendAsync(CancellationToken.None).WaitAsync(Timeout);
        var rejected = ReadNode(Encoding.UTF8.GetString(rejectedPayload));
        Assert.Equal("rejected", Str(rejected, "t"));
        Assert.Equal("host-full", Str(rejected, "reason"));
        await second.CloseAsyncCalled.Task.WaitAsync(Timeout);
        await secondSession.WaitAsync(Timeout);

        // The failed attach must not burn the code: it is still unspent, and the
        // game panel never learned it was used.
        Assert.Equal(hostId, await fixture.Db.Repository.FindPairCodeHostAsync(code));

        // With room again the same code attaches — and only now is it spent.
        options.Limits.MaxClientsPerHost = 2;
        var third = new FakeWebSocket();
        var thirdSession = RunEndpointAsync(fixture.Endpoint, third,
            $$"""{"t":"attach","proto":1,"role":"client","code":"{{code}}"}""");
        var (_, okPayload) = await third.NextSendAsync(CancellationToken.None).WaitAsync(Timeout);
        Assert.Equal("attach-ok", Str(ReadNode(Encoding.UTF8.GetString(okPayload)), "t"));

        Assert.Equal("peer-joined", Str(ReadNode(await NextGameFrameAsync(game)), "t"));
        Assert.Equal("code-used", Str(ReadNode(await NextGameFrameAsync(game)), "t"));
        Assert.Null(await fixture.Db.Repository.FindPairCodeHostAsync(code));

        game.EnqueueClose();
        firstClient.EnqueueClose();
        third.EnqueueClose();
        await Task.WhenAll(gameSession, firstSession, thirdSession).WaitAsync(Timeout);
    }

    // ----------------------------------------------------------- log preview

    [Fact]
    public async Task UnknownGameControlFrame_TheErrorPreviewCannotForgeLogLines()
    {
        await using var fixture = await CreateEndpointAsync();
        var (hostId, secret) = await fixture.Db.CreateHostAsync();

        var game = new FakeWebSocket();
        var gameSession = RunEndpointAsync(fixture.Endpoint, game,
            $$"""{"t":"auth","proto":1,"role":"game","hostId":"{{hostId}}","secret":"{{secret}}"}""");
        await NextGameFrameAsync(game);

        // Raw newlines between tokens are valid JSON, and the angle brackets
        // used to travel into the log and the error frame verbatim.
        game.EnqueueText("{\n  \"t\": \"bogus\",\n  \"note\": \"<b>x</b>\"\n}");

        var error = ReadNode(await NextGameFrameAsync(game));
        Assert.Equal("error", Str(error, "t"));
        var message = Str(error, "message");
        Assert.Contains("bogus", message);
        Assert.DoesNotContain("\n", message);
        Assert.DoesNotContain("\r", message);
        Assert.DoesNotContain("<", message);
        Assert.DoesNotContain(">", message);

        game.EnqueueClose();
        await gameSession.WaitAsync(Timeout);
    }

    // -------------------------------------------------------------- helpers

    private sealed record EndpointFixture(
        TempDatabase Db,
        HostRegistry Registry,
        RelayEndpoint Endpoint) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync() => await Db.DisposeAsync();
    }

    private static async Task<EndpointFixture> CreateEndpointAsync(Action<TacPhoneOptions>? configure = null)
    {
        var db = await TempDatabase.CreateAsync();
        var options = new TacPhoneOptions();
        configure?.Invoke(options);
        var registry = new HostRegistry();
        var endpoint = new RelayEndpoint(
            options,
            db.Repository,
            registry,
            new AttachRateLimiters(db.Clock),
            new TerrainCache(options, NullLogger<TerrainCache>.Instance),
            new TextureCache(options, NullLogger<TextureCache>.Instance),
            new FileCache(options, NullLogger<FileCache>.Instance),
            db.Clock,
            NullLogger<RelayEndpoint>.Instance);
        return new EndpointFixture(db, registry, endpoint);
    }

    private sealed record AttachedGame(
        TempDatabase Db,
        HostRegistry Registry,
        FakeWebSocket Game,
        Task GameSession,
        FakeWebSocket Client,
        Task ClientSession,
        string PeerId) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync()
        {
            Game.EnqueueClose();
            Client.EnqueueClose();
            await Task.WhenAll(GameSession, ClientSession).WaitAsync(Timeout);
            await Db.DisposeAsync();
        }
    }

    /// <summary>
    /// Starts a game host and one browser attached to it through a freshly
    /// issued device token; the auth-ok and attach-ok frames are consumed here.
    /// </summary>
    private static async Task<AttachedGame> AttachClientAsync(string deviceLabel = "test phone")
    {
        var fixture = await CreateEndpointAsync();
        var db = fixture.Db;
        var (hostId, secret) = await db.CreateHostAsync();

        var game = new FakeWebSocket();
        var gameSession = RunEndpointAsync(fixture.Endpoint, game,
            $$"""{"t":"auth","proto":1,"role":"game","hostId":"{{hostId}}","secret":"{{secret}}"}""");
        await NextGameFrameAsync(game); // auth-ok

        var issued = await db.Repository.IssueDeviceAsync(hostId, null, deviceLabel, null);

        var client = new FakeWebSocket();
        var clientSession = RunEndpointAsync(fixture.Endpoint, client);
        client.EnqueueText(
            $$"""{"t":"attach","proto":1,"role":"client","deviceToken":"{{issued.Token}}"}""");

        var (type, payload) = await client.NextSendAsync(CancellationToken.None).WaitAsync(Timeout);
        Assert.Equal(WebSocketMessageType.Text, type);
        var attachOk = ReadNode(Encoding.UTF8.GetString(payload));
        Assert.Equal("attach-ok", Str(attachOk, "t"));
        Assert.Equal(hostId, Str(attachOk, "hostId"));
        var peerId = Str(attachOk, "peerId");
        Assert.True(CrockfordBase32.IsPeerId(peerId));
        Assert.Null(attachOk["deviceToken"]);

        var joined = ReadNode(await NextGameFrameAsync(game));
        Assert.Equal("peer-joined", Str(joined, "t"));
        Assert.Equal(peerId, Str(joined, "peerId"));
        Assert.Equal(deviceLabel, Str(joined, "label"));
        Assert.Equal("owner", Str(joined, "via"));
        // The clock never advances: connectedAt and firstSeenAt are the start instant.
        Assert.Equal("2026-10-30T12:00:00Z", Str(joined, "connectedAt"));
        Assert.Equal("2026-10-30T12:00:00Z", Str(joined, "firstSeenAt"));

        return new AttachedGame(db, fixture.Registry, game, gameSession, client, clientSession, peerId);
    }

    private static Task RunEndpointAsync(RelayEndpoint endpoint, FakeWebSocket socket, string? firstFrame = null)
    {
        var context = new DefaultHttpContext();
        context.Request.Headers.UserAgent = "TestAgent/1.0";
        context.Connection.RemoteIpAddress = IPAddress.Loopback;
        context.Features.Set<IHttpWebSocketFeature>(new FakeWebSocketAcceptFeature(socket));

        if (firstFrame is not null)
        {
            socket.EnqueueText(firstFrame);
        }

        return endpoint.HandleAsync(context, CancellationToken.None);
    }

    private static async Task<string> NextGameFrameAsync(FakeWebSocket game)
    {
        var (type, payload) = await game.NextSendAsync(CancellationToken.None).WaitAsync(Timeout);
        Assert.Equal(WebSocketMessageType.Text, type);

        var text = Encoding.UTF8.GetString(payload);
        Assert.StartsWith(RelaySocket.GameTextPrefix, text);
        return Encoding.UTF8.GetString(Convert.FromBase64String(text[RelaySocket.GameTextPrefix.Length..]));
    }

    private static async Task WaitForAsync(Func<bool> condition)
    {
        for (var i = 0; i < Timeout.TotalMilliseconds / 5; i++)
        {
            if (condition())
            {
                return;
            }

            await Task.Delay(5);
        }

        Assert.Fail("A relay condition did not hold within the test timeout");
    }

    private static JsonNode ReadNode(string json)
    {
        var node = JsonNode.Parse(json);
        Assert.NotNull(node);
        return node!;
    }

    private static string Str(JsonNode node, string name)
    {
        var value = node[name];
        Assert.NotNull(value);
        return value!.GetValue<string>();
    }
}
