using System.Collections.Concurrent;

namespace TacPhone.RemoteServer.Realtime;

/// <summary>
/// The single in-memory owner of online hosts. Only one process may host a
/// registry (no clustering), which is why the server is documented as a
/// single-instance deployment.
/// </summary>
public sealed class HostRegistry
{
    private readonly ConcurrentDictionary<string, HostSession> _hosts = new(StringComparer.Ordinal);
    private readonly object _gate = new();
    private int _pendingReservations;

    public int HostCount => _hosts.Count;

    public int ClientCount
    {
        get
        {
            var count = 0;
            foreach (var host in _hosts.Values)
            {
                count += host.Clients.Count;
            }

            return count;
        }
    }

    public HostSession? Get(string hostId) =>
        _hosts.TryGetValue(hostId, out var host) ? host : null;

    public bool Contains(string hostId) => _hosts.ContainsKey(hostId);

    /// <summary>
    /// Reserves a registration slot for a host that is not currently online,
    /// before any database work. Reservations count against the same
    /// <c>MaxHosts</c> budget as online hosts, so concurrent first connections
    /// cannot push the registry past the limit. Consume the reservation with
    /// <see cref="AddOrReplace"/>, or return it with
    /// <see cref="ReleaseReservation"/>.
    /// </summary>
    public bool TryReserveSlot(int maxHosts)
    {
        lock (_gate)
        {
            if (_hosts.Count + _pendingReservations >= maxHosts)
            {
                return false;
            }

            _pendingReservations++;
            return true;
        }
    }

    /// <summary>Returns a reservation whose connection was rejected.</summary>
    public void ReleaseReservation()
    {
        lock (_gate)
        {
            _pendingReservations--;
        }
    }

    /// <summary>
    /// Registers <paramref name="session"/>, replacing (and returning) a previous
    /// session for the same host id. The caller closes the displaced socket. When
    /// <paramref name="reserved"/> is set the slot reserved for this registration
    /// is consumed — unless the session displaced an existing one, which does not
    /// grow the registry and returns the reservation instead.
    /// </summary>
    public HostSession? AddOrReplace(HostSession session, bool reserved = false)
    {
        ArgumentNullException.ThrowIfNull(session);
        HostSession? displaced = null;

        _hosts.AddOrUpdate(
            session.HostId,
            session,
            (_, existing) =>
            {
                displaced = existing;
                return session;
            });

        if (reserved)
        {
            if (displaced is null)
            {
                lock (_gate)
                {
                    _pendingReservations--;
                }
            }
            else
            {
                ReleaseReservation();
            }
        }

        return displaced;
    }

    /// <summary>Removes the session only when it is still the registered one.</summary>
    public bool Remove(string hostId, HostSession session) =>
        _hosts.TryRemove(new KeyValuePair<string, HostSession>(hostId, session));

    public IReadOnlyList<HostSession> Snapshot() => _hosts.Values.ToArray();

    public void Clear() => _hosts.Clear();
}
