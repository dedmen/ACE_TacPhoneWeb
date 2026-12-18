using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using TacPhone.RemoteServer.Configuration;

namespace TacPhone.RemoteServer.Realtime;

/// <summary>
/// Relay-side memory for the game's <c>RequestTerrainSVG</c> reply.
/// </summary>
/// <remarks>
/// <para>
/// The request config is <b>not</b> a terrain identity: the same config can
/// produce different terrain for players in different missions. Instead each
/// game host pins at most one terrain result — the last payload the game returned
/// for that host session — and a global payload pool stores each unique
/// gzip+base64 string once, keyed by the SHA-256 of its content. The content hash
/// is a memory-dedupe key only; a host never reads another host's pin.
/// </para>
/// <para>
/// A host pin also records the config hash that produced it, which is compared to
/// decide whether a request matches the pinned result. On disconnect the pin is
/// removed and the payload's reference count drops; evicted at zero. A
/// reconnecting host starts without a pin, so its first request goes to the game.
/// </para>
/// <para>
/// Payloads and config contents are never logged; only sizes appear in warnings.
/// </para>
/// </remarks>
public sealed class TerrainCache
{
    private readonly object _gate = new();
    private readonly Dictionary<string, PayloadEntry> _payloads = new(StringComparer.Ordinal);
    private readonly Dictionary<string, HostPin> _pins = new(StringComparer.Ordinal);

    // The chunk buffer (TryAddChunk) holds the gate around several
    // correlation calls; onRemove keeps the buffered-byte total in step,
    // including when a reused key replaces a transfer.
    private readonly PendingCorrelations<PendingTransfer> _pending;
    private long _pendingBytes;

    private readonly ILogger<TerrainCache> _logger;
    private readonly long _maxBytes;

    private long _bytes;
    private long _hits;
    private long _misses;
    private int _disabledNoticeLogged;

    public TerrainCache(TacPhoneOptions options, ILogger<TerrainCache> logger)
    {
        ArgumentNullException.ThrowIfNull(options);
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));

        _pending = new PendingCorrelations<PendingTransfer>(
            meta => meta.HostId,
            onRemove: transfer => _pendingBytes -= transfer.Bytes);

        var terrain = options.TerrainCache ?? new TerrainCacheOptions();
        Enabled = terrain.Enabled;
        _maxBytes = Math.Max(0, terrain.MaxTotalBytes);
    }

    /// <summary>The <c>TacPhone:TerrainCache:Enabled</c> switch.</summary>
    public bool Enabled { get; }

    /// <summary>True while at least one forwarded terrain request awaits its reply.</summary>
    public bool HasPending => _pending.Count > 0;

    // ---------------------------------------------------------------- hashes

    /// <summary>
    /// Canonical JSON of <paramref name="config"/> hashed with SHA-256, as
    /// lowercase hex. Object keys are sorted recursively; array order is kept.
    /// Returns <c>null</c> when the config is missing or not a JSON object.
    /// </summary>
    public static string? ComputeConfigHash(JsonElement config)
    {
        if (config.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        byte[] canonical;
        using (var buffer = new MemoryStream())
        {
            using (var writer = new Utf8JsonWriter(buffer))
            {
                WriteCanonical(writer, config);
            }

            canonical = buffer.ToArray();
        }

        return Convert.ToHexString(SHA256.HashData(canonical)).ToLowerInvariant();
    }

    /// <summary>
    /// SHA-256 of the UTF-8 payload string, as lowercase hex. Identical terrain
    /// from different hosts maps to one pooled payload.
    /// </summary>
    public static string ComputeContentHash(string payload)
    {
        ArgumentNullException.ThrowIfNull(payload);
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(payload))).ToLowerInvariant();
    }

    private static void WriteCanonical(Utf8JsonWriter writer, JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                writer.WriteStartObject();

                // Ordinal sorting makes the output independent of property order.
                // Duplicate names keep their relative order (OrderBy is stable).
                foreach (var property in element.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal))
                {
                    writer.WritePropertyName(property.Name);
                    WriteCanonical(writer, property.Value);
                }

                writer.WriteEndObject();
                break;

            case JsonValueKind.Array:
                writer.WriteStartArray();
                foreach (var item in element.EnumerateArray())
                {
                    WriteCanonical(writer, item);
                }

                writer.WriteEndArray();
                break;

            case JsonValueKind.String:
                writer.WriteStringValue(element.GetString());
                break;

            case JsonValueKind.Number:
                // Keep the original representation: a round-trip through double
                // would lose precision and could split otherwise identical configs.
                writer.WriteRawValue(element.GetRawText(), skipInputValidation: true);
                break;

            case JsonValueKind.True:
                writer.WriteBooleanValue(true);
                break;

            case JsonValueKind.False:
                writer.WriteBooleanValue(false);
                break;

            default:
                writer.WriteNullValue();
                break;
        }
    }

    // -------------------------------------------------------------- host pins

    /// <summary>
    /// Returns the payload pinned for <paramref name="hostId"/> when it was
    /// produced by the same config. A different config, or a host without a pin,
    /// is a miss so the request is forwarded and the host re-pinned.
    /// </summary>
    public bool TryGetPin(string hostId, string configHash, out string payload)
    {
        payload = string.Empty;

        if (!Enabled)
        {
            // A frequent request would spam the log; notice it once per process.
            if (Interlocked.Exchange(ref _disabledNoticeLogged, 1) == 0)
            {
                _logger.LogInformation(
                    "Terrain cache is disabled (TacPhone:TerrainCache:Enabled is false)");
            }
            return false;
        }

        if (string.IsNullOrEmpty(hostId))
        {
            _logger.LogDebug("Terrain cache miss: the request has no host id");
            return false;
        }

        if (string.IsNullOrEmpty(configHash))
        {
            _logger.LogDebug(
                "Terrain cache miss for host {HostId}: the request has no config hash",
                hostId);
            return false;
        }

        var hit = false;
        var hitBytes = 0;
        string? missReason = null;

        lock (_gate)
        {
            if (!_pins.TryGetValue(hostId, out var pin))
            {
                _misses++;
                missReason = "the host has no pinned terrain for this session";
            }
            else if (!string.Equals(pin.ConfigHash, configHash, StringComparison.Ordinal))
            {
                _misses++;
                missReason = "the request config does not match the host's pinned terrain";
            }
            else if (!_payloads.TryGetValue(pin.ContentHash, out var entry))
            {
                _misses++;
                missReason = "the pinned payload is no longer in the pool";
            }
            else
            {
                _hits++;
                payload = entry.Payload;
                hitBytes = payload.Length;
                hit = true;
            }
        }

        if (hit)
        {
            _logger.LogDebug(
                "Terrain cache hit for host {HostId}: {Bytes} payload bytes",
                hostId,
                hitBytes);
        }
        else
        {
            _logger.LogDebug(
                "Terrain cache miss for host {HostId}: {Reason}",
                hostId,
                missReason);
        }

        return hit;
    }

    /// <summary>
    /// Pins <paramref name="payload"/> to <paramref name="hostId"/>, replacing (and
    /// decrementing) any previous pin with different content. A payload that
    /// would push the pool over <c>MaxTotalBytes</c> is not pinned; the host keeps
    /// its previous pin, if any. Identical content is always pinned because it
    /// adds no bytes.
    /// </summary>
    public void Pin(string hostId, string configHash, string contentHash, string payload)
    {
        if (!Enabled ||
            string.IsNullOrEmpty(hostId) ||
            string.IsNullOrEmpty(configHash) ||
            string.IsNullOrEmpty(contentHash) ||
            string.IsNullOrEmpty(payload))
        {
            return;
        }

        lock (_gate)
        {
            _pins.TryGetValue(hostId, out var previous);

            if (previous is not null && string.Equals(previous.ContentHash, contentHash, StringComparison.Ordinal))
            {
                // Same terrain: only the config hash needs refreshing.
                previous.ConfigHash = configHash;
                return;
            }

            if (!_payloads.TryGetValue(contentHash, out var entry))
            {
                if (_bytes + payload.Length > _maxBytes)
                {
                    _logger.LogWarning(
                        "A terrain payload ({Bytes} bytes) would exceed TerrainCache:MaxTotalBytes and was not cached",
                        payload.Length);
                    return;
                }

                entry = new PayloadEntry(payload, 0);
                _payloads[contentHash] = entry;
                _bytes += payload.Length;
            }

            entry.RefCount++;

            if (previous is not null)
            {
                ReleaseLocked(previous.ContentHash);
            }

            _pins[hostId] = new HostPin(configHash, contentHash);
        }
    }

    /// <summary>
    /// Drops the host's pin, decrements its payload and forgets that host's
    /// pending round-trips. Unknown hosts are a no-op.
    /// </summary>
    public void Unpin(string hostId)
    {
        if (string.IsNullOrEmpty(hostId))
        {
            return;
        }

        lock (_gate)
        {
            if (_pins.Remove(hostId, out var pin))
            {
                ReleaseLocked(pin.ContentHash);
            }
        }

        _pending.DropSecondary(hostId);
    }

    private void ReleaseLocked(string contentHash)
    {
        if (!_payloads.TryGetValue(contentHash, out var entry))
        {
            return;
        }

        if (--entry.RefCount > 0)
        {
            return;
        }

        _payloads.Remove(contentHash);
        _bytes -= entry.Payload.Length;
    }

    // --------------------------------------------------------------- pending

    /// <summary>
    /// Records a forwarded request so its reply can be pinned. Returns false —
    /// and records nothing — when the cache has no headroom left: the reply is
    /// then forwarded untouched instead. The budget is applied once here, at
    /// admission, because a transfer that did start is always allowed to
    /// complete; dropping it mid-way would strand the parts already buffered
    /// and the browser would never get a whole reply.
    /// </summary>
    public bool AddPending(string peerId, string requestKey, string hostId, string configHash)
    {
        if (!Enabled ||
            string.IsNullOrEmpty(peerId) ||
            string.IsNullOrEmpty(requestKey) ||
            string.IsNullOrEmpty(hostId) ||
            string.IsNullOrEmpty(configHash))
        {
            return false;
        }

        // A read-only heuristic: concurrent admissions may briefly overshoot by
        // one transfer, and Pin still refuses to pool an over-budget payload.
        if (Volatile.Read(ref _bytes) + _pendingBytes >= _maxBytes)
        {
            return false;
        }

        var now = DateTimeOffset.UtcNow;
        _pending.Add(peerId, requestKey, new PendingTransfer(peerId, hostId, configHash, now), now);
        return true;
    }

    /// <summary>True when the peer already has a forwarded request under this key.</summary>
    public bool IsPending(string peerId, string requestKey)
    {
        if (!Enabled)
        {
            return false;
        }

        return _pending.IsPending(peerId, requestKey);
    }

    /// <summary>Removes and returns the host/config a forwarded request belongs to.</summary>
    public bool TakePending(string peerId, string requestKey, out string hostId, out string configHash)
    {
        hostId = string.Empty;
        configHash = string.Empty;

        if (!Enabled)
        {
            return false;
        }

        if (!_pending.TryTake(peerId, requestKey, out var pending))
        {
            return false;
        }

        hostId = pending.HostId;
        configHash = pending.ConfigHash;
        return true;
    }

    /// <summary>
    /// Adds one layer part of a chunked terrain reply. Chunks may arrive in any
    /// order; duplicates replace an existing part.
    /// </summary>
    /// <returns>
    /// <see cref="ChunkResult.NotPending"/> or <see cref="ChunkResult.Failed"/> when
    /// the caller must forward the frame untouched (there is no transfer, the
    /// chunk is an error, or it does not match the transfer); otherwise
    /// <see cref="ChunkResult.Buffered"/> for an incomplete transfer or
    /// <see cref="ChunkResult.Completed"/> with the combined payload.
    /// </returns>
    public ChunkResult TryAddChunk(
        string peerId,
        string requestKey,
        TerrainChunk chunk,
        out TerrainPayload? completed,
        out string hostId,
        out string configHash)
    {
        completed = null;
        hostId = string.Empty;
        configHash = string.Empty;

        if (!Enabled || string.IsNullOrEmpty(peerId) || string.IsNullOrEmpty(requestKey))
        {
            return ChunkResult.NotPending;
        }

        lock (_pending.Gate)
        {
            if (!_pending.TryLookup(peerId, requestKey, out var transfer))
            {
                return ChunkResult.NotPending;
            }

            if (chunk.Error is not null)
            {
                _pending.TryTake(peerId, requestKey, out _);
                return ChunkResult.Failed;
            }

            hostId = transfer.HostId;
            configHash = transfer.ConfigHash;

            if (!transfer.Matches(chunk))
            {
                _pending.TryTake(peerId, requestKey, out _);
                return ChunkResult.Failed;
            }

            var added = transfer.AddPart(chunk);
            _pendingBytes += added;

            if (!transfer.IsComplete())
            {
                return ChunkResult.Buffered;
            }

            var layers = transfer.BuildLayers();
            var payload = TerrainRequest.BuildCombinedPayload(transfer.Width, transfer.Height, layers);
            _pending.TryTake(peerId, requestKey, out _);
            completed = new TerrainPayload(transfer.Width, transfer.Height, layers, payload);
            return ChunkResult.Completed;
        }
    }

    /// <summary>Drops every buffered transfer belonging to a disconnected browser.</summary>
    public void DropPeer(string peerId)
    {
        if (string.IsNullOrEmpty(peerId))
        {
            return;
        }

        _pending.DropPeer(peerId);
    }

    /// <summary>
    /// Forgets forwarded requests that never got a reply (the game dropped them or
    /// the mission ended). Called lazily and from the maintenance sweep.
    /// </summary>
    public void SweepPending(TimeSpan age) => _pending.Sweep(age);

    // ----------------------------------------------------------------- stats

    /// <summary>Counters for <c>/health</c>; taken atomically.</summary>
    public TerrainCacheStats Snapshot()
    {
        lock (_gate)
        {
            lock (_pending.Gate)
            {
                return new TerrainCacheStats(
                    _payloads.Count,
                    _bytes,
                    _pins.Count,
                    _hits,
                    _misses,
                    _pending.Count,
                    _pendingBytes);
            }
        }
    }

    private sealed class PayloadEntry(string payload, int refCount)
    {
        public string Payload { get; } = payload;

        public int RefCount { get; set; } = refCount;
    }

    private sealed class HostPin(string configHash, string contentHash)
    {
        public string ConfigHash { get; set; } = configHash;

        public string ContentHash { get; } = contentHash;
    }

    private sealed class PendingTransfer(string peerId, string hostId, string configHash, DateTimeOffset createdAt)
    {
        public string PeerId { get; } = peerId;

        public string HostId { get; } = hostId;

        public string ConfigHash { get; } = configHash;

        public DateTimeOffset CreatedAt { get; } = createdAt;

        public int Count { get; private set; } = -1;

        public int Width { get; private set; }

        public int Height { get; private set; }

        public Dictionary<int, LayerParts> Layers { get; } = new();

        public long Bytes => _bytes;

        private long _bytes;

        public bool Matches(TerrainChunk chunk)
        {
            if (Count < 0)
            {
                Count = chunk.Count;
                Width = chunk.Width;
                Height = chunk.Height;
                return true;
            }

            if (chunk.Count != Count || chunk.Width != Width || chunk.Height != Height)
            {
                return false;
            }

            return !Layers.TryGetValue(chunk.Index, out var layer) || layer.Parts == chunk.Parts;
        }

        public long AddPart(TerrainChunk chunk)
        {
            if (!Layers.TryGetValue(chunk.Index, out var layer))
            {
                layer = new LayerParts(chunk.Name, chunk.Parts);
                Layers[chunk.Index] = layer;
            }

            var hadPrevious = layer.Data.TryGetValue(chunk.Part, out var previous);
            if (hadPrevious)
            {
                _bytes -= previous!.Length;
            }

            layer.Data[chunk.Part] = chunk.Data!;
            _bytes += chunk.Data!.Length;
            return chunk.Data.Length - (hadPrevious ? previous!.Length : 0);
        }

        public bool IsComplete()
        {
            if (Count < 0 || Layers.Count != Count)
            {
                return false;
            }

            for (var index = 0; index < Count; index++)
            {
                if (!Layers.TryGetValue(index, out var layer) || layer.Data.Count != layer.Parts)
                {
                    return false;
                }
            }

            return true;
        }

        public IReadOnlyList<TerrainLayer> BuildLayers()
        {
            var layers = new List<TerrainLayer>(Count);

            for (var index = 0; index < Count; index++)
            {
                var layer = Layers[index];
                var builder = new StringBuilder();
                for (var part = 0; part < layer.Parts; part++)
                {
                    builder.Append(layer.Data[part]);
                }

                layers.Add(new TerrainLayer(layer.Name, builder.ToString()));
            }

            return layers;
        }
    }

    private sealed class LayerParts(string name, int parts)
    {
        public string Name { get; } = name;

        public int Parts { get; } = parts;

        public Dictionary<int, string> Data { get; } = new();
    }
}
