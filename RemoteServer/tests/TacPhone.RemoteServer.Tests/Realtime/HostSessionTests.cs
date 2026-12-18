using Microsoft.Extensions.Logging.Abstractions;
using TacPhone.RemoteServer.Realtime;
using TacPhone.RemoteServer.Tests.Storage;

namespace TacPhone.RemoteServer.Tests.Realtime;

/// <summary>
/// <see cref="HostSession.ShareExpiresAt"/> is written under the session gate
/// and read lock-free by the maintenance sweep, so it round-trips through one
/// atomic field instead of a torn nullable <see cref="DateTimeOffset"/>.
/// </summary>
public sealed class HostSessionTests
{
    [Fact]
    public void ShareExpiresAt_RoundTripsThroughTheAtomicField()
    {
        using var game = new FakeWebSocket();
        using var socket = new RelaySocket(game, "test phone", TestClock.Create(), NullLogger.Instance);
        var session = new HostSession("h_1", socket, "https://relay.example");

        Assert.Null(session.ShareExpiresAt);

        var expiry = new DateTimeOffset(2026, 10, 30, 13, 30, 0, TimeSpan.Zero);
        session.ShareExpiresAt = expiry;
        Assert.Equal(expiry, session.ShareExpiresAt);

        session.ShareExpiresAt = null;
        Assert.Null(session.ShareExpiresAt);
    }

    [Fact]
    public void ShareExpiresAt_KeepsTheConstructorValue()
    {
        using var game = new FakeWebSocket();
        using var socket = new RelaySocket(game, null, TestClock.Create(), NullLogger.Instance);
        var expiry = DateTimeOffset.FromUnixTimeSeconds(1_800_000_000);

        var session = new HostSession("h_1", socket, "https://relay.example", expiry, "s_1");

        Assert.Equal(expiry, session.ShareExpiresAt);
        Assert.Equal("s_1", session.ShareId);
    }
}
