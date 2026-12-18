using System.Net.WebSockets;
using System.Text;
using TacPhone.RemoteServer.Realtime;

namespace TacPhone.RemoteServer.Tests.Realtime;

/// <summary>
/// The hard size cap of <see cref="RelayFrameReader"/>: oversized messages are
/// reported, not buffered, and close messages surface as <c>Closed</c>.
/// </summary>
public sealed class RelayFrameReaderTests
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(5);

    [Fact]
    public async Task ReceiveAsync_AssemblesAMessageSplitAcrossChunks()
    {
        var socket = new FakeWebSocket();
        var reader = new RelayFrameReader(socket, maxBytes: 1024);

        socket.EnqueueChunk("hello", endOfMessage: false);
        socket.EnqueueChunk(" world", endOfMessage: true);

        var frame = await reader.ReceiveAsync(CancellationToken.None).AsTask().WaitAsync(Timeout);

        Assert.False(frame.TooLarge);
        Assert.False(frame.Closed);
        Assert.Equal(WebSocketMessageType.Text, frame.Type);
        Assert.Equal("hello world", Encoding.UTF8.GetString(frame.Payload));
    }

    [Fact]
    public async Task ReceiveAsync_ReportsAnOversizedMessageWithoutBuffering()
    {
        var socket = new FakeWebSocket();
        var reader = new RelayFrameReader(socket, maxBytes: 100);

        socket.EnqueueChunk(new byte[1000], endOfMessage: true);

        var frame = await reader.ReceiveAsync(CancellationToken.None).AsTask().WaitAsync(Timeout);

        Assert.True(frame.TooLarge);
        Assert.False(frame.Closed);
        Assert.Empty(frame.Payload);
    }

    [Fact]
    public async Task ReceiveAsync_ReportsACloseMessage()
    {
        var socket = new FakeWebSocket();
        var reader = new RelayFrameReader(socket, maxBytes: 100);

        socket.EnqueueClose();

        var frame = await reader.ReceiveAsync(CancellationToken.None).AsTask().WaitAsync(Timeout);

        Assert.True(frame.Closed);
        Assert.False(frame.TooLarge);
        Assert.Equal(WebSocketMessageType.Close, frame.Type);
    }

    [Fact]
    public void Ctor_RejectsANonPositiveCap()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => new RelayFrameReader(new FakeWebSocket(), 0));
    }
}
