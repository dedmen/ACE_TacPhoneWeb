using System.Net.WebSockets;
using System.Text;
using System.Threading.Channels;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;

namespace TacPhone.RemoteServer.Tests.Realtime;

/// <summary>
/// A scriptable stand-in for an accepted WebSocket: inbound frames are queued
/// by the test, outbound frames land in a channel the test reads, and close
/// calls are recorded.
/// </summary>
internal sealed class FakeWebSocket : WebSocket
{
    private sealed record Inbound(WebSocketMessageType Type, byte[] Payload, bool EndOfMessage)
    {
        public static readonly Inbound Close = new(WebSocketMessageType.Close, [], true);
    }

    private readonly Channel<Inbound> _inbound = Channel.CreateUnbounded<Inbound>();
    private readonly Channel<(WebSocketMessageType Type, byte[] Payload)> _outbound =
        Channel.CreateUnbounded<(WebSocketMessageType, byte[])>();

    /// <summary>Set when the relay calls <see cref="CloseAsync"/> on the transport.</summary>
    public TaskCompletionSource<(WebSocketCloseStatus Status, string? Reason)> CloseAsyncCalled { get; } =
        new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>Queues one complete text message.</summary>
    public void EnqueueText(string text) =>
        _inbound.Writer.TryWrite(new Inbound(WebSocketMessageType.Text, Encoding.UTF8.GetBytes(text), true));

    /// <summary>Queues one raw chunk; a message ends when a chunk has <paramref name="endOfMessage"/>.</summary>
    public void EnqueueChunk(byte[] payload, bool endOfMessage) =>
        _inbound.Writer.TryWrite(new Inbound(WebSocketMessageType.Text, payload, endOfMessage));

    /// <summary>Queues one chunk of UTF-8 text, splitting a message across reads.</summary>
    public void EnqueueChunk(string text, bool endOfMessage) =>
        EnqueueChunk(Encoding.UTF8.GetBytes(text), endOfMessage);

    public void EnqueueClose() => _inbound.Writer.TryWrite(Inbound.Close);

    public Task<(WebSocketMessageType Type, byte[] Payload)> NextSendAsync(CancellationToken cancellationToken) =>
        _outbound.Reader.ReadAsync(cancellationToken).AsTask();

    public override WebSocketState State => WebSocketState.Open;

    public override WebSocketCloseStatus? CloseStatus => null;

    public override string? CloseStatusDescription => null;

    public override string? SubProtocol => null;

    public override void Abort()
    {
    }

    public override void Dispose()
    {
    }

    public override Task CloseAsync(
        WebSocketCloseStatus closeStatus,
        string? statusDescription,
        CancellationToken cancellationToken)
    {
        CloseAsyncCalled.TrySetResult((closeStatus, statusDescription));
        return Task.CompletedTask;
    }

    public override Task CloseOutputAsync(
        WebSocketCloseStatus closeStatus,
        string? statusDescription,
        CancellationToken cancellationToken) => Task.CompletedTask;

    public override async Task<WebSocketReceiveResult> ReceiveAsync(
        ArraySegment<byte> buffer,
        CancellationToken cancellationToken)
    {
        var inbound = await _inbound.Reader.ReadAsync(cancellationToken).AsTask();
        if (inbound.Type == WebSocketMessageType.Close)
        {
            return new WebSocketReceiveResult(0, WebSocketMessageType.Close, true);
        }

        var count = Math.Min(inbound.Payload.Length, buffer.Count);
        Buffer.BlockCopy(inbound.Payload, 0, buffer.Array!, buffer.Offset, count);
        return new WebSocketReceiveResult(count, inbound.Type, inbound.EndOfMessage);
    }

    public override Task SendAsync(
        ArraySegment<byte> buffer,
        WebSocketMessageType messageType,
        bool endOfMessage,
        CancellationToken cancellationToken)
    {
        _outbound.Writer.TryWrite((messageType, buffer.ToArray()));
        return Task.CompletedTask;
    }
}

/// <summary>Accepts the test's fake socket, the way the Kestrel context would.</summary>
internal sealed class FakeWebSocketAcceptFeature : IHttpWebSocketFeature
{
    private readonly FakeWebSocket _socket;

    public FakeWebSocketAcceptFeature(FakeWebSocket socket) => _socket = socket;

    public bool IsWebSocketRequest => true;

    /// <summary>Set when the relay accepted this socket; a capped refusal never gets here.</summary>
    public bool AcceptCalled { get; private set; }

    public Task<WebSocket> AcceptAsync(WebSocketAcceptContext acceptContext)
    {
        AcceptCalled = true;
        return Task.FromResult<WebSocket>(_socket);
    }
}
