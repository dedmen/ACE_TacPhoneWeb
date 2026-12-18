namespace TacPhone.RemoteServer.Realtime;

/// <summary>
/// The pending request/reply correlation the terrain, texture and file caches
/// share: one entry per (peer, request key), dropped when the peer detaches and
/// swept when it outlives its age. <typeparamref name="TMeta"/> carries the
/// cache-specific reply data (host and config hash, texture cache key, host
/// and file path).
/// </summary>
/// <remarks>
/// <para>
/// <paramref name="secondaryKey"/> (terrain: the host id) adds a second bucket
/// so a host disconnect can drop its transfers; <paramref name="onRemove"/>
/// fires with the metadata of every removed entry — including a replaced one —
/// so the terrain cache keeps its buffered-byte total in step.
/// </para>
/// <para>
/// The sweep keeps an oldest-created hint: while the oldest entry is still
/// fresh it returns in O(1) and only scans when something can have expired.
/// </para>
/// </remarks>
public sealed class PendingCorrelations<TMeta>
{
    private readonly object _gate = new();
    private readonly Dictionary<string, Entry> _entries = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<string>> _peerBuckets = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<string>>? _secondaryBuckets;
    private readonly Func<TMeta, string>? _secondaryKey;
    private readonly Action<TMeta>? _onRemove;
    private DateTimeOffset _oldestCreatedAt;

    /// <summary>
    /// The lock guarding the correlation map; compound operations (the terrain
    /// chunk buffer) take it around several of these calls.
    /// </summary>
    public object Gate => _gate;

    public PendingCorrelations(Func<TMeta, string>? secondaryKey = null, Action<TMeta>? onRemove = null)
    {
        _secondaryKey = secondaryKey;
        _secondaryBuckets = secondaryKey is null ? null : new Dictionary<string, List<string>>(StringComparer.Ordinal);
        _onRemove = onRemove;
    }

    /// <summary>Number of in-flight correlations.</summary>
    public int Count
    {
        get
        {
            lock (_gate)
            {
                return _entries.Count;
            }
        }
    }

    /// <summary>True when this peer already has a forwarded request under the key.</summary>
    public bool IsPending(string peerId, string requestKey)
    {
        if (string.IsNullOrEmpty(peerId) || string.IsNullOrEmpty(requestKey))
        {
            return false;
        }

        lock (_gate)
        {
            return _entries.ContainsKey(Key(peerId, requestKey));
        }
    }

    /// <summary>Returns the stored metadata without removing the entry.</summary>
    public bool TryLookup(string peerId, string requestKey, out TMeta meta)
    {
        meta = default!;
        if (string.IsNullOrEmpty(peerId) || string.IsNullOrEmpty(requestKey))
        {
            return false;
        }

        lock (_gate)
        {
            if (!_entries.TryGetValue(Key(peerId, requestKey), out var entry))
            {
                return false;
            }

            meta = entry.Meta;
            return true;
        }
    }

    /// <summary>Records a forwarded request; a reused key replaces the entry.</summary>
    public void Add(string peerId, string requestKey, TMeta meta, DateTimeOffset createdAt)
    {
        lock (_gate)
        {
            var key = Key(peerId, requestKey);
            if (_entries.TryGetValue(key, out var previous))
            {
                // A reused key replaces the entry; move the key to the new
                // peer/secondary buckets and tell the owner about the old one.
                UntrackLocked(previous.PeerId, previous.Meta, key);
                _onRemove?.Invoke(previous.Meta);
            }

            _entries[key] = new Entry(peerId, meta, createdAt);
            TrackLocked(_peerBuckets, peerId, key);
            TrackLocked(_secondaryBuckets, SecondaryId(meta), key);

            if (_entries.Count == 1 || createdAt < _oldestCreatedAt)
            {
                _oldestCreatedAt = createdAt;
            }
        }
    }

    /// <summary>Removes and returns the metadata a reply belongs to.</summary>
    public bool TryTake(string peerId, string requestKey, out TMeta meta)
    {
        meta = default!;
        if (string.IsNullOrEmpty(peerId) || string.IsNullOrEmpty(requestKey))
        {
            return false;
        }

        lock (_gate)
        {
            return RemoveLocked(Key(peerId, requestKey), out meta);
        }
    }

    /// <summary>Drops every correlation belonging to a disconnected browser.</summary>
    public void DropPeer(string peerId)
    {
        if (string.IsNullOrEmpty(peerId))
        {
            return;
        }

        lock (_gate)
        {
            RemoveBucketsLocked(_peerBuckets, peerId);
        }
    }

    /// <summary>Drops every correlation owned by one secondary id (a host).</summary>
    public void DropSecondary(string secondaryId)
    {
        if (string.IsNullOrEmpty(secondaryId) || _secondaryBuckets is null)
        {
            return;
        }

        lock (_gate)
        {
            RemoveBucketsLocked(_secondaryBuckets, secondaryId);
        }
    }

    /// <summary>Forgets forwarded requests that never got a reply.</summary>
    public void Sweep(TimeSpan age)
    {
        lock (_gate)
        {
            if (_entries.Count == 0)
            {
                return;
            }

            var now = DateTimeOffset.UtcNow;

            // Fast path: the oldest entry is still fresh, so nothing can
            // expire; the sweep stays O(1) while nothing times out.
            if (now - _oldestCreatedAt < age)
            {
                return;
            }

            List<string>? doomed = null;
            var oldest = now;
            foreach (var (key, entry) in _entries)
            {
                if (now - entry.CreatedAt >= age)
                {
                    (doomed ??= []).Add(key);
                }
                else if (entry.CreatedAt < oldest)
                {
                    oldest = entry.CreatedAt;
                }
            }

            if (doomed is null)
            {
                // The age hint had gone stale; nothing expired after all.
                _oldestCreatedAt = oldest;
                return;
            }

            foreach (var key in doomed)
            {
                RemoveLocked(key, out _);
            }

            _oldestCreatedAt = _entries.Count == 0 ? now : oldest;
        }
    }

    private bool RemoveLocked(string key, out TMeta meta)
    {
        if (!_entries.Remove(key, out var entry))
        {
            meta = default!;
            return false;
        }

        UntrackLocked(entry.PeerId, entry.Meta, key);
        meta = entry.Meta;
        _onRemove?.Invoke(meta);
        return true;
    }

    private void RemoveBucketsLocked(Dictionary<string, List<string>> buckets, string id)
    {
        if (!buckets.TryGetValue(id, out var keys))
        {
            return;
        }

        buckets.Remove(id);
        foreach (var key in keys)
        {
            RemoveLocked(key, out _);
        }
    }

    private void TrackLocked(Dictionary<string, List<string>>? buckets, string? id, string key)
    {
        if (buckets is null || id is null)
        {
            return;
        }

        if (buckets.TryGetValue(id, out var keys))
        {
            keys.Add(key);
        }
        else
        {
            buckets[id] = [key];
        }
    }

    private void UntrackLocked(string peerId, TMeta meta, string key)
    {
        UntrackFromBucket(_peerBuckets, peerId, key);
        UntrackFromBucket(_secondaryBuckets, SecondaryId(meta), key);
    }

    private static void UntrackFromBucket(Dictionary<string, List<string>>? buckets, string? id, string key)
    {
        if (buckets is null || id is null)
        {
            return;
        }

        if (buckets.TryGetValue(id, out var keys))
        {
            keys.Remove(key);
            if (keys.Count == 0)
            {
                buckets.Remove(id);
            }
        }
    }

    private string? SecondaryId(TMeta meta) => _secondaryKey is null ? null : _secondaryKey(meta);

    private static string Key(string peerId, string requestKey) => peerId + "\u0000" + requestKey;

    private readonly record struct Entry(string PeerId, TMeta Meta, DateTimeOffset CreatedAt);
}
