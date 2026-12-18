namespace TacPhone.RemoteServer.Configuration;

/// <summary>
/// Bound from the <c>TacPhone</c> configuration section. Every key can be
/// overridden with an environment variable using the <c>__</c> separator, e.g.
/// <c>TacPhone__Port=5080</c> or <c>TacPhone__Limits__MaxClientsPerHost=32</c>.
/// </summary>
public sealed class TacPhoneOptions
{
    public const string SectionName = "TacPhone";

    /// <summary>Interface Kestrel binds to. Loopback by default: nginx terminates TLS.</summary>
    public string BindAddress { get; set; } = "127.0.0.1";

    /// <summary>Port for the plain-HTTP listener.</summary>
    public int Port { get; set; } = 443;

    /// <summary>SQLite file. Relative paths are resolved against the content root.</summary>
    public string DatabasePath { get; set; } = "data/tacphone-remote.db";

    /// <summary>
    /// Optional absolute public URL (e.g. <c>https://tacphone.arma3.io</c>) used to
    /// build share links. When empty the URL is derived from the Host and
    /// X-Forwarded-Proto headers of the game connection.
    /// </summary>
    public string PublicBaseUrl { get; set; } = string.Empty;

    /// <summary>
    /// Cache directory for the precompressed <c>index.html</c> variants. Empty
    /// means <c>compressed-static</c> next to the SQLite database, which is the
    /// only writable location on the production systemd unit.
    /// </summary>
    public string CompressedStaticPath { get; set; } = string.Empty;

    /// <summary>
    /// Rolling log file, relative to the content root unless absolute. Leave
    /// empty to disable file logging (console/journald only).
    /// </summary>
    public string LogFile { get; set; } = "logs/tacphone-remote.log";

    /// <summary>Minimum level written to <see cref="LogFile"/>.</summary>
    public LogLevel LogFileMinLevel { get; set; } = LogLevel.Information;

    /// <summary>Rotate the log file when it would exceed this size. 0 disables rotation.</summary>
    public long LogFileMaxBytes { get; set; } = 10L * 1024 * 1024;

    /// <summary>How many rotated log files to keep.</summary>
    public int LogFileKeep { get; set; } = 5;

    /// <summary>
    /// Proxies whose <c>X-Forwarded-For</c>/<c>X-Forwarded-Proto</c> headers are
    /// trusted. Single IPs or CIDR ranges.
    /// </summary>
    public string[] TrustedProxies { get; set; } = ["127.0.0.1", "::1"];

    public LimitsOptions Limits { get; set; } = new();

    /// <summary>In-memory cache for the game's RequestTerrainSVG replies.</summary>
    public TerrainCacheOptions TerrainCache { get; set; } = new();

    /// <summary>Global LRU cache for the game's RequestTexture replies.</summary>
    public TextureCacheOptions TextureCache { get; set; } = new();

    /// <summary>Per-host pinned, content-addressed cache for the game's GetFile replies.</summary>
    public FileCacheOptions FileCache { get; set; } = new();

    /// <summary>The URL passed to <c>UseUrls</c>.</summary>
    public string ListenUrl() => $"http://{FormattedBindAddress()}:{Port}";

    /// <summary>Absolute database path for the given content root.</summary>
    public string ResolveDatabasePath(string contentRootPath)
    {
        ArgumentException.ThrowIfNullOrEmpty(contentRootPath);
        var path = string.IsNullOrWhiteSpace(DatabasePath) ? "data/tacphone-remote.db" : DatabasePath.Trim();
        return Path.IsPathRooted(path) ? Path.GetFullPath(path) : Path.GetFullPath(Path.Combine(contentRootPath, path));
    }

    /// <summary>
    /// Absolute log file path for the given content root; empty disables file logging.
    /// </summary>
    public string ResolveLogFilePath(string contentRootPath)
    {
        if (string.IsNullOrWhiteSpace(LogFile))
            return string.Empty;

        ArgumentException.ThrowIfNullOrEmpty(contentRootPath);
        var path = LogFile.Trim();
        return Path.IsPathRooted(path) ? Path.GetFullPath(path) : Path.GetFullPath(Path.Combine(contentRootPath, path));
    }

    /// <summary>
    /// Absolute directory for the precompressed <c>index.html</c> variants.
    /// Empty <see cref="CompressedStaticPath"/> resolves to
    /// <c>compressed-static</c> next to the database file, which is writable
    /// under the production systemd unit; a configured value is relative to the
    /// content root unless absolute.
    /// </summary>
    public string ResolveCompressedStaticPath(string contentRootPath, string databasePath)
    {
        ArgumentException.ThrowIfNullOrEmpty(contentRootPath);
        ArgumentException.ThrowIfNullOrEmpty(databasePath);

        if (string.IsNullOrWhiteSpace(CompressedStaticPath))
        {
            var directory = Path.GetDirectoryName(Path.GetFullPath(databasePath));
            return Path.Combine(string.IsNullOrEmpty(directory) ? contentRootPath : directory, "compressed-static");
        }

        var path = CompressedStaticPath.Trim();
        return Path.IsPathRooted(path) ? Path.GetFullPath(path) : Path.GetFullPath(Path.Combine(contentRootPath, path));
    }

    /// <summary>
    /// Base URL for <c>#s=</c> share links, without a trailing slash.
    /// </summary>
    public string ResolveShareBaseUrl(HttpRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (!string.IsNullOrWhiteSpace(PublicBaseUrl))
        {
            return PublicBaseUrl.Trim().TrimEnd('/');
        }

        var proto = request.Headers["X-Forwarded-Proto"].FirstOrDefault();
        if (string.IsNullOrWhiteSpace(proto))
        {
            proto = request.Scheme;
        }

        var host = request.Host.HasValue ? request.Host.Value : "localhost";
        return $"{proto}://{host}";
    }

    /// <summary>Fails fast on values that cannot work.</summary>
    public void EnsureValid()
    {
        var problems = new List<string>();

        if (Port is < 1 or > 65535)
        {
            problems.Add($"TacPhone:Port must be 1..65535 (got {Port}).");
        }

        if (string.IsNullOrWhiteSpace(BindAddress))
        {
            problems.Add("TacPhone:BindAddress must not be empty.");
        }

        if (Limits.MaxFrameBytes < 1024)
        {
            problems.Add("TacPhone:Limits:MaxFrameBytes must be at least 1024.");
        }

        if (Limits.MaxFirstFrameBytes < 256)
        {
            problems.Add("TacPhone:Limits:MaxFirstFrameBytes must be at least 256.");
        }

        if (Limits.MaxConcurrentConnections < 1)
        {
            problems.Add("TacPhone:Limits:MaxConcurrentConnections must be at least 1.");
        }

        if (Limits.MaxClientsPerHost < 1)
        {
            problems.Add("TacPhone:Limits:MaxClientsPerHost must be at least 1.");
        }

        if (Limits.MaxHosts < 1)
        {
            problems.Add("TacPhone:Limits:MaxHosts must be at least 1.");
        }

        if (Limits.PairCodeTtlSeconds < 1)
        {
            problems.Add("TacPhone:Limits:PairCodeTtlSeconds must be at least 1.");
        }

        if (Limits.MaxShareTtlSeconds < 60)
        {
            problems.Add("TacPhone:Limits:MaxShareTtlSeconds must be at least 60.");
        }

        if (Limits.IdleTimeoutSeconds < 1)
        {
            problems.Add("TacPhone:Limits:IdleTimeoutSeconds must be at least 1.");
        }

        if (Limits.IdleHostSweepSeconds < 60)
        {
            problems.Add("TacPhone:Limits:IdleHostSweepSeconds must be at least 60.");
        }

        if (TerrainCache.MaxTotalBytes < 0)
        {
            problems.Add("TacPhone:TerrainCache:MaxTotalBytes must not be negative.");
        }

        if (TerrainCache.PendingTimeoutSeconds < 1)
        {
            problems.Add("TacPhone:TerrainCache:PendingTimeoutSeconds must be at least 1.");
        }

        if (TextureCache.MaxTotalBytes < 0)
        {
            problems.Add("TacPhone:TextureCache:MaxTotalBytes must not be negative.");
        }

        if (TextureCache.MaxEntries < 0)
        {
            problems.Add("TacPhone:TextureCache:MaxEntries must not be negative.");
        }

        if (TextureCache.MaxEntryBytes < 0)
        {
            problems.Add("TacPhone:TextureCache:MaxEntryBytes must not be negative.");
        }

        if (TextureCache.PendingTimeoutSeconds < 1)
        {
            problems.Add("TacPhone:TextureCache:PendingTimeoutSeconds must be at least 1.");
        }

        if (FileCache.MaxTotalBytes < 0)
        {
            problems.Add("TacPhone:FileCache:MaxTotalBytes must not be negative.");
        }

        if (FileCache.MaxEntries < 0)
        {
            problems.Add("TacPhone:FileCache:MaxEntries must not be negative.");
        }

        if (FileCache.MaxEntryBytes < 0)
        {
            problems.Add("TacPhone:FileCache:MaxEntryBytes must not be negative.");
        }

        if (FileCache.PendingTimeoutSeconds < 1)
        {
            problems.Add("TacPhone:FileCache:PendingTimeoutSeconds must be at least 1.");
        }

        if (LogFileMaxBytes < 0)
        {
            problems.Add("TacPhone:LogFileMaxBytes must not be negative.");
        }

        if (LogFileKeep < 1)
        {
            problems.Add("TacPhone:LogFileKeep must be at least 1.");
        }

        if (problems.Count > 0)
        {
            throw new InvalidOperationException("Invalid configuration:" + Environment.NewLine + string.Join(Environment.NewLine, problems));
        }
    }

    /// <summary>One-line configuration summary for the startup log (contains no secrets).</summary>
    public string Describe() =>
        $"bind={ListenUrl()} db={DatabasePath} log={(string.IsNullOrWhiteSpace(LogFile) ? "(disabled)" : LogFile)} " +
        $"publicBaseUrl={(string.IsNullOrWhiteSpace(PublicBaseUrl) ? "(derived)" : PublicBaseUrl)} " +
        $"maxFrameBytes={Limits.MaxFrameBytes} maxFirstFrameBytes={Limits.MaxFirstFrameBytes} maxConcurrentConnections={Limits.MaxConcurrentConnections} " +
        $"maxClientsPerHost={Limits.MaxClientsPerHost} maxHosts={Limits.MaxHosts} " +
        $"pairCodeTtl={Limits.PairCodeTtlSeconds}s maxShareTtl={Limits.MaxShareTtlSeconds}s idleTimeout={Limits.IdleTimeoutSeconds}s " +
        $"terrainCache={(TerrainCache.Enabled ? "on" : "off")} " +
        $"terrainCacheMaxBytes={TerrainCache.MaxTotalBytes} terrainCachePendingTimeout={TerrainCache.PendingTimeoutSeconds}s " +
        $"textureCache={(TextureCache.Enabled ? "on" : "off")} " +
        $"textureCacheMaxBytes={TextureCache.MaxTotalBytes} textureCacheMaxEntries={TextureCache.MaxEntries} " +
        $"textureCacheMaxEntryBytes={TextureCache.MaxEntryBytes} textureCachePendingTimeout={TextureCache.PendingTimeoutSeconds}s " +
        $"fileCache={(FileCache.Enabled ? "on" : "off")} " +
        $"fileCacheMaxBytes={FileCache.MaxTotalBytes} fileCacheMaxEntries={FileCache.MaxEntries} " +
        $"fileCacheMaxEntryBytes={FileCache.MaxEntryBytes} fileCachePendingTimeout={FileCache.PendingTimeoutSeconds}s";

    private string FormattedBindAddress()
    {
        var address = BindAddress.Trim();
        if (address is "*" or "+" or "0.0.0.0" or "::")
        {
            return address;
        }

        // IPv6 literals must be bracketed inside a URL authority.
        return address.Contains(':') && !address.StartsWith('[') ? $"[{address}]" : address;
    }
}

/// <summary>Limits section. Defaults match the plan.</summary>
public sealed class LimitsOptions
{
    public long MaxFrameBytes { get; set; } = 32L * 1024 * 1024;

    /// <summary>
    /// Largest accepted first (handshake) control frame, before any
    /// authentication. Handshake frames are tiny control JSON; the cap keeps an
    /// unauthenticated peer from making the server buffer megabytes.
    /// </summary>
    public int MaxFirstFrameBytes { get; set; } = 4096;

    /// <summary>
    /// Cap on simultaneously accepted relay sockets (game hosts and browsers).
    /// A connection beyond it is refused with a plain 503 before the WebSocket
    /// accept, without any per-rejection work.
    /// </summary>
    public int MaxConcurrentConnections { get; set; } = 8192;

    public int MaxClientsPerHost { get; set; } = 64;

    public int MaxHosts { get; set; } = 5000;

    public int PairCodeTtlSeconds { get; set; } = 120;

    public int MaxShareTtlSeconds { get; set; } = 86400;

    public int AttachAttemptsPerMinutePerIp { get; set; } = 10;

    public int AttachAttemptsPerMinutePerShare { get; set; } = 60;

    public int IdleTimeoutSeconds { get; set; } = 120;

    /// <summary>
    /// Hosts that have not authenticated for this long and are not online are
    /// deleted by the maintenance sweep; the FK cascade removes their devices,
    /// shares and pair codes.
    /// </summary>
    public int IdleHostSweepSeconds { get; set; } = 30 * 24 * 60 * 60;

    /// <summary><see cref="MaxFrameBytes"/> clamped to what a single buffer can hold.</summary>
    public int EffectiveMaxFrameBytes => (int)Math.Min(MaxFrameBytes, int.MaxValue);
}

/// <summary>
/// Terrain SVG cache section. Each game host pins the last terrain result of its
/// session; unique payloads are pooled by content hash.
/// </summary>
public sealed class TerrainCacheOptions
{
    /// <summary>When false every terrain request is forwarded as before.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>
    /// Cap on the unique pooled payload bytes. A new payload that would exceed it
    /// is forwarded but not cached or pinned. 0 keeps nothing new.
    /// </summary>
    public long MaxTotalBytes { get; set; } = 256L * 1024 * 1024;

    /// <summary>How long a forwarded request may wait for its reply before it is forgotten.</summary>
    public int PendingTimeoutSeconds { get; set; } = 60;

    /// <summary><see cref="PendingTimeoutSeconds"/> as a duration.</summary>
    public TimeSpan PendingTimeout() => TimeSpan.FromSeconds(Math.Max(1, PendingTimeoutSeconds));
}

/// <summary>
/// Global texture cache section. Entries are keyed by normalized texture path plus
/// <c>maxSize</c> and evicted least-recently-used.
/// </summary>
public sealed class TextureCacheOptions
{
    /// <summary>When false every texture request is forwarded as before.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>Total cap on cached payload characters. 0 caches nothing new.</summary>
    public long MaxTotalBytes { get; set; } = 64L * 1024 * 1024;

    /// <summary>Maximum number of cached entries. 0 caches nothing new.</summary>
    public int MaxEntries { get; set; } = 4096;

    /// <summary>A payload larger than this is forwarded but not cached.</summary>
    public long MaxEntryBytes { get; set; } = 8L * 1024 * 1024;

    /// <summary>How long a forwarded request may wait for its reply before it is forgotten.</summary>
    public int PendingTimeoutSeconds { get; set; } = 60;

    /// <summary><see cref="PendingTimeoutSeconds"/> as a duration.</summary>
    public TimeSpan PendingTimeout() => TimeSpan.FromSeconds(Math.Max(1, PendingTimeoutSeconds));
}

/// <summary>
/// Per-host pinned file cache section. Entries are pinned by normalized path and
/// their content is pooled globally by hash and evicted least-recently-used.
/// </summary>
public sealed class FileCacheOptions
{
    /// <summary>When false every file request is forwarded as before.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>Total cap on pooled content bytes. 0 caches nothing new.</summary>
    public long MaxTotalBytes { get; set; } = 128L * 1024 * 1024;

    /// <summary>Maximum number of pooled content entries. 0 caches nothing new.</summary>
    public int MaxEntries { get; set; } = 512;

    /// <summary>A payload larger than this is pinned but not stored.</summary>
    public long MaxEntryBytes { get; set; } = 16L * 1024 * 1024;

    /// <summary>How long a forwarded request may wait for its reply before it is forgotten.</summary>
    public int PendingTimeoutSeconds { get; set; } = 60;

    /// <summary><see cref="PendingTimeoutSeconds"/> as a duration.</summary>
    public TimeSpan PendingTimeout() => TimeSpan.FromSeconds(Math.Max(1, PendingTimeoutSeconds));
}
