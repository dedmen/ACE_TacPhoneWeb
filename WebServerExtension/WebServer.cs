using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using System.Collections.Concurrent;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;

namespace ArmaServerSide
{


    internal class WebServer
    {
        /// <summary>
        /// Prefix for LAN connection ids. The in-game web UI tells LAN clients
        /// apart from relay peers by this prefix; SQF never parses it.
        /// </summary>
        internal const string LocalConnectionPrefix = "LOCAL_";

        /// <summary>
        /// Prefix for a LAN request forwarded to the game. SQF forwards the whole
        /// string to <c>window.TacPhone.networking.OnTransportMessage</c>, which
        /// strips the prefix and base64-decodes the payload.
        /// </summary>
        internal const string WebhostTransportPrefix = "WEBHOST:";

        /// <summary>Concurrent LAN WebSocket clients; excess upgrades get 503 so one unauthenticated peer cannot pin unbounded sockets/tasks.</summary>
        internal const int MaxConcurrentConnections = 8;

        WebApplication app = null!;

        readonly WebSocketConnectionManager _connections = new();

        /// <summary>Shared with the remote-access service so relay peers use the same routing.</summary>
        internal WebSocketConnectionManager Connections => _connections;

        // Set when the host starts shutting down; every WebSocket wait observes it.
        readonly CancellationTokenSource _stopping = new();

        // A closed remote peer can remain in SQF's target list until the relay
        // reports peer-left. Do not repeat the same delivery warning on every
        // presence/request frame during that window.
        readonly ConcurrentDictionary<string, DateTimeOffset> _lastSendWarnings = new(StringComparer.Ordinal);
        volatile bool _stopped;

        public WebServer(int port)
        {
            var builder = WebApplication.CreateBuilder();

            // Add services to the container
            builder.Services.AddSingleton(_connections);
            builder.Services.AddCors(options =>
            {
                // Cross-origin access is only needed by the local Vite dev server. The
                // production web app is served by this host, so its requests are same-origin
                // and do not need CORS at all.
                options.AddPolicy("AllowWebApp",
                    policy =>
                    {
                        policy.SetIsOriginAllowed(origin => IsLoopbackOrigin(origin))
                              .AllowAnyHeader()
                              .AllowAnyMethod();
                    });
            });

            // A dead WebSocket peer must not hold up a mission restart for the
            // default 30 s shutdown timeout.
            builder.Services.Configure<HostOptions>(
                options => options.ShutdownTimeout = TimeSpan.FromSeconds(2));

            builder.WebHost.UseUrls($"https://[::]:{port}");

            app = builder.Build();

            // Configure the HTTP request pipeline
            if (app.Environment.IsDevelopment())
            {
                app.UseDeveloperExceptionPage();
            }

            app.UseCors("AllowWebApp");

            // Keep-alive frames give the server a periodic write to every
            // connection, so a peer whose link dies without FIN/RST (laptop
            // sleep, NAT churn) is eventually detected: the next keep-alive
            // write fails, Kestrel tears the socket down, and the receive
            // loop in HandleWebSocketAsync takes its normal disconnect path.
            // The .NET WebSocket API exposes no application-level pings or
            // idle timeout, so this is the only liveness signal available.
            app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(30) });

            // WebSocket endpoint
            app.Map("/ws", async context =>
            {
                // The page can be served from any LAN IP or hostname, so accept an Origin
                // whose authority matches this request's Host. Browsers always send Origin;
                // clients without one (curl, scripts) are not part of the app contract.
                var origin = context.Request.Headers.Origin.ToString();
                if (!IsAllowedOrigin(origin, context.Request))
                {
                    ExtensionLog.Warn($"Rejected WebSocket origin '{origin}' for host '{context.Request.Host}'");
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    return;
                }

                if (context.WebSockets.IsWebSocketRequest)
                {
                    if (_connections.Count >= MaxConcurrentConnections)
                    {
                        // Deliberately unlogged: rejection must stay as cheap as the accept it replaces.
                        context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
                        return;
                    }

                    var connectionManager = _connections;

                    var webSocket = await context.WebSockets.AcceptWebSocketAsync();
                    var connectionId = LocalConnectionPrefix + Guid.NewGuid().ToString();

                    await connectionManager.AddConnectionAsync(connectionId, webSocket);
                    await HandleWebSocketAsync(connectionId, webSocket, connectionManager, _stopping.Token);
                }
                else
                {
                    context.Response.StatusCode = 400;
                }
            });

            // Serve app files (index.html, bundled apps, icons, ...) from the game filesystem.
            // A catch-all is required: the app bundle imports other files by path, and they
            // must be resolvable from whatever origin the page was loaded from.
            app.MapGet("/{**filePath}", async context =>
            {
                // Ask Arma for the file

                var fileName = context.Request.Path.Value;
                if (string.IsNullOrEmpty(fileName))
                {
                    fileName = "/";
                }

                var promise = GetOrCreatePendingFile(fileName, out var created);
                if (created)
                {
                    try
                    {
                        DllEntry.callback("ArmaWebHost", "GetFile", System.Text.Encoding.UTF8.GetBytes(fileName));
                    }
                    catch (Exception ex)
                    {
                        RemovePendingFile(fileName, promise);
                        ExtensionLog.Error("GetFile callback failed", ex);
                        context.Response.StatusCode = StatusCodes.Status500InternalServerError;
                        context.Response.ContentType = "text/plain";
                        await context.Response.WriteAsync("File request failed.");
                        return;
                    }
                }

                // Wait for Arma to reply
                var completed = await Task.WhenAny(promise.Task, Task.Delay(2000));
                if (completed != promise.Task) // Timeout
                {
                    // Stop waiting and remove the stale request so it cannot leak.
                    RemovePendingFile(fileName, promise);
                    promise.TrySetCanceled();

                    context.Response.StatusCode = StatusCodes.Status504GatewayTimeout;
                    context.Response.ContentType = "text/plain";
                    await context.Response.WriteAsync("Timed out waiting for file content.");
                    return;
                }

                string myResult;
                try
                {
                    myResult = await promise.Task;
                }
                catch (OperationCanceledException)
                {
                    // Another request for the same file timed out and cancelled the shared wait.
                    context.Response.StatusCode = StatusCodes.Status504GatewayTimeout;
                    context.Response.ContentType = "text/plain";
                    await context.Response.WriteAsync("Timed out waiting for file content.");
                    return;
                }

                // The game answers with an empty string when the file does not exist.
                if (string.IsNullOrEmpty(myResult))
                {
                    context.Response.StatusCode = StatusCodes.Status404NotFound;
                    context.Response.ContentType = "text/plain";
                    await context.Response.WriteAsync($"File not found: {fileName}");
                    return;
                }

                context.Response.ContentType = GetContentType(fileName);
                await context.Response.Body.WriteAsync(System.Text.Encoding.UTF8.GetBytes(myResult));
            });

            // Listening is started explicitly by Start(), so the caller can report
            // bind and certificate failures to the game instead of failing silently.
        }

        /// <summary>Starts listening. Throws when the port or the TLS certificate is unusable.</summary>
        public void Start()
        {
            app.StartAsync().GetAwaiter().GetResult();
        }

        /// <summary>
        /// Origin validation for the WebSocket endpoint. The web app is served by this
        /// server, so a legitimate Origin is <c>https://&lt;Host header&gt;</c> regardless
        /// of which LAN address (IP or hostname) the client used to reach us. Loopback
        /// origins are always allowed so the Vite dev server can connect.
        /// </summary>
        private static bool IsAllowedOrigin(string origin, HttpRequest request)
        {
            if (string.IsNullOrEmpty(origin) || string.Equals(origin, "null", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri))
            {
                return false;
            }

            if (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp)
            {
                return false;
            }

            if (IsLoopbackHost(uri.Host))
            {
                return true;
            }

            if (uri.Scheme != Uri.UriSchemeHttps)
            {
                return false;
            }

            // Compare host and port, treating a missing port as the scheme default.
            if (!string.Equals(uri.Host, request.Host.Host, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            var originPort = uri.IsDefaultPort ? 443 : uri.Port;
            var requestPort = request.Host.Port ?? (request.IsHttps ? 443 : 80);
            return originPort == requestPort;
        }

        private static bool IsLoopbackOrigin(string origin)
        {
            return Uri.TryCreate(origin, UriKind.Absolute, out var uri)
                && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp)
                && IsLoopbackHost(uri.Host);
        }

        private static bool IsLoopbackHost(string host)
        {
            if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            // Uri.Host keeps IPv6 literals bracketed ([::1]), which IPAddress cannot parse.
            var addressText = host.Length > 1 && host[0] == '[' && host[^1] == ']'
                ? host[1..^1]
                : host;

            return IPAddress.TryParse(addressText, out var address) && IPAddress.IsLoopback(address);
        }

        /// <summary>
        /// Content type for app files. Modules must be served as JavaScript or the browser
        /// refuses to execute them, so this is not merely cosmetic.
        /// </summary>
        /// <remarks>Only text-based formats are supported. Binary assets (images, fonts, WASM)
        /// cannot be handled due to UTF-8 string conversion limitations in the C++ bridge.</remarks>
        private static string GetContentType(string fileName)
        {
            // The root is served as the app entry point (index.html).
            if (fileName.Length == 0 || fileName == "/")
            {
                return "text/html; charset=utf-8";
            }

            var extension = Path.GetExtension(fileName).ToLowerInvariant();

            return extension switch
            {
                ".html" or ".htm" => "text/html; charset=utf-8",
                ".js" or ".mjs" => "text/javascript; charset=utf-8",
                ".css" => "text/css; charset=utf-8",
                ".json" => "application/json; charset=utf-8",
                ".map" => "application/json; charset=utf-8",
                ".svg" => "image/svg+xml",
                _ => "application/octet-stream",
            };
        }


        public void Stop()
        {
            _stopped = true;

            try { _stopping.Cancel(); }
            catch (Exception) { /* already disposed */ }

            try
            {
                // Bounded: StopAsync must not block the Arma main thread on a dead peer.
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                app.StopAsync(cts.Token).GetAwaiter().GetResult();
            }
            catch (Exception ex)
            {
                // Do not risk a blocking DisposeAsync after a failed stop.
                ExtensionLog.Error("WebServer stop failed", ex);
                return;
            }

            // Bounded like StopAsync: a stuck disposal must not hang the Arma main thread.
            try
            {
                if (!app.DisposeAsync().AsTask().Wait(TimeSpan.FromSeconds(3)))
                    ExtensionLog.Warn("WebServer dispose timed out");
            }
            catch (Exception ex) { ExtensionLog.Error("WebServer dispose failed", ex); }
        }



        static async Task HandleWebSocketAsync(string connectionId, WebSocket webSocket, WebSocketConnectionManager connectionManager, CancellationToken stopping)
        {
            const int receiveBufferSize = 1024 * 4;
            const int maxMessageSize = 30 * 1024 * 1024;
            var buffer = new byte[receiveBufferSize];

            try
            {
                // Send welcome message
                await connectionManager.SendMessageToConnectionAsync(connectionId, $"{{\"type\": \"welcome\", \"message\": \"Connection {connectionId} established!\"}}");

                while (!stopping.IsCancellationRequested && (webSocket.State == WebSocketState.Open || webSocket.State == WebSocketState.CloseReceived))
                {
                    using var messageStream = new MemoryStream();
                    WebSocketReceiveResult result;

                    // A message can span multiple frames, so keep receiving until EndOfMessage.
                    do
                    {
                        result = await webSocket.ReceiveAsync(new ArraySegment<byte>(buffer), stopping);

                        if (result.MessageType == WebSocketMessageType.Close)
                        {
                            break;
                        }

                        if (messageStream.Length + result.Count > maxMessageSize)
                        {
                            await WebSocketConnectionManager.CloseSafelyAsync(webSocket, WebSocketCloseStatus.MessageTooBig, "Message too large");
                            await connectionManager.RemoveConnectionAsync(connectionId, notifyGame: true, closeTransport: false);
                            return;
                        }

                        messageStream.Write(buffer, 0, result.Count);
                    }
                    while (!result.EndOfMessage);

                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        await connectionManager.RemoveConnectionAsync(connectionId, notifyGame: true, closeTransport: false);
                        await WebSocketConnectionManager.CloseSafelyAsync(webSocket, result.CloseStatus ?? WebSocketCloseStatus.NormalClosure, result.CloseStatusDescription);
                        return;
                    }

                    if (result.MessageType == WebSocketMessageType.Text)
                    {
                        var messageJson = Encoding.UTF8.GetString(messageStream.GetBuffer(), 0, (int)messageStream.Length);

                        // This should be format { k: "keystring", d: {...} }, same as what usually goes direct to Arma.
                        // The manager adds "s" so the game knows where to send the reply, then
                        // prefixes the base64-encoded frame with WEBHOST: for the in-game web UI.
                        connectionManager.DispatchWebhostRequest(connectionId, messageJson);
                    }
                }

                await connectionManager.RemoveConnectionAsync(connectionId, notifyGame: true, closeTransport: false);
            }
            catch (OperationCanceledException)
            {
                // Host is shutting down (mission restart): drop the connection now
                // instead of waiting for a peer that may never answer.
                webSocket.Abort();
                await connectionManager.RemoveConnectionAsync(connectionId, notifyGame: true, closeTransport: false);
            }
            catch (WebSocketException)
            {
                // A browser/tab killed without a close frame or a dropped network
                // link is a normal disconnect, not a web-host error.
                webSocket.Abort();
                await connectionManager.RemoveConnectionAsync(connectionId, notifyGame: true, closeTransport: false);
            }
            catch (IOException)
            {
                // Some platform socket resets surface as IOException instead of
                // WebSocketException. Treat them the same way.
                webSocket.Abort();
                await connectionManager.RemoveConnectionAsync(connectionId, notifyGame: true, closeTransport: false);
            }
            catch (Exception ex)
            {
                ExtensionLog.Error($"Error handling WebSocket connection {connectionId}", ex);
                webSocket.Abort();
                await connectionManager.RemoveConnectionAsync(connectionId, notifyGame: true, closeTransport: false);
            }
        }

        ConcurrentDictionary<string, TaskCompletionSource<string>> _filesWaiting = new();

        private TaskCompletionSource<string> GetOrCreatePendingFile(string fileName, out bool created)
        {
            while (true)
            {
                if (_filesWaiting.TryGetValue(fileName, out var existing))
                {
                    created = false;
                    return existing;
                }

                var promise = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
                if (_filesWaiting.TryAdd(fileName, promise))
                {
                    created = true;
                    return promise;
                }
            }
        }

        private void RemovePendingFile(string fileName, TaskCompletionSource<string> promise)
        {
            // Only remove the entry if it still belongs to this request.
            ((ICollection<KeyValuePair<string, TaskCompletionSource<string>>>)_filesWaiting)
                .Remove(new KeyValuePair<string, TaskCompletionSource<string>>(fileName, promise));
        }

        internal void HandleFileContent(string fileName, string content)
        {
            // The game sent us content for a file
            if (_stopped) return;

            try
            {
                if (_filesWaiting.TryRemove(fileName, out var compSource))
                {
                    compSource.TrySetResult(content);
                }
            }
            catch (Exception ex)
            {
                ExtensionLog.Error("HandleFileContent failed", ex);
            }

            //#TODO cache it, files don't change. Also needs to be threadsafe And if not in cache, need to reuse the existing promise
        }

        /// <summary>
        /// Sends content to a list of targets (connection ids or wildcards).
        /// - Content is delivered via asynchronous sends; this returns immediately.
        /// - Returns the number of targets that were successfully connected and open.
        /// - "*" means broadcast to all currently open sockets; other remote ids are ignored when "*" is present.
        /// - Empty/whitespace target ids are skipped. Explicit ids that are not connected are counted as undelivered and logged once per call.
        /// </summary>
        internal int SendTo(IReadOnlyList<string> targets, string content)
        {
            if (_stopped) return 0;

            try
            {
                var connectionManager = _connections;

                // Normalize targets: drop empty/whitespace, dedupe (Ordinal), handle "*"
                var normalizedTargets = new HashSet<string>(StringComparer.Ordinal);
                
                foreach (var target in targets)
                {
                    string? trimmed = target?.Trim();
                    if (!string.IsNullOrEmpty(trimmed))
                    {
                        normalizedTargets.Add(trimmed);
                    }
                }

                // If "*" is present, collapse to broadcast and ignore other remote ids
                int delivered;
                if (normalizedTargets.Contains("*"))
                {
                    // Broadcast to all open connections
                    // Fire-and-forget, consistent with the explicit-target path below.
                    _ = connectionManager.BroadcastAsync(content, null);
                    delivered = connectionManager.CountOpenConnections();
                }
                else
                {
                    delivered = 0;
                    foreach (var target in normalizedTargets)
                    {
                        // Send to specific connection (fire-and-forget for async)
                        _ = connectionManager.SendMessageToConnectionAsync(target, content);
                        
                        // Count only if the connection exists and is open
                        if (connectionManager._connections.TryGetValue(target, out var conn) && 
                            conn.Transport.IsOpen)
                        {
                            delivered++;
                        }
                    }

                    if (delivered < normalizedTargets.Count)
                    {
                        var description = DescribeSendContent(content);
                        var warningKey = description.StartsWith("command ", StringComparison.Ordinal)
                            ? description
                            : "reply";
                        var now = DateTimeOffset.UtcNow;

                        // Drop stale entries before inserting: a Clear() after the
                        // insert would wipe the new key and defeat the 10 s throttle.
                        if (_lastSendWarnings.Count > 100)
                            _lastSendWarnings.Clear();

                        if (!_lastSendWarnings.TryGetValue(warningKey, out var last) ||
                            now - last >= TimeSpan.FromSeconds(10))
                        {
                            _lastSendWarnings[warningKey] = now;

                            ExtensionLog.Warn(
                                $"SendTo: {normalizedTargets.Count - delivered} of {normalizedTargets.Count} target(s) were not connected " +
                                $"for {description}");
                        }
                    }
                }

                return delivered;
            }
            catch (Exception ex)
            {
                ExtensionLog.Error("SendTo failed", ex);
                return 0;
            }
        }

        /// <summary>
        /// Short description of a frame for delivery diagnostics: command app and
        /// name for game pushes, reply key for request replies.
        /// </summary>
        private static string DescribeSendContent(string content)
        {
            try
            {
                using var document = JsonDocument.Parse(content);
                var root = document.RootElement;

                if (root.ValueKind == JsonValueKind.Object &&
                    root.TryGetProperty("k", out var kind))
                {
                    var kindText = kind.ValueKind == JsonValueKind.String ? kind.GetString() : kind.ToString();

                    if (kindText == "command" &&
                        root.TryGetProperty("d", out var data) &&
                        data.ValueKind == JsonValueKind.Object)
                    {
                        var app = data.TryGetProperty("a", out var appElement) && appElement.ValueKind == JsonValueKind.String
                            ? appElement.GetString()
                            : null;
                        var command = data.TryGetProperty("c", out var commandElement) && commandElement.ValueKind == JsonValueKind.String
                            ? commandElement.GetString()
                            : null;

                        return $"command {app ?? "?"}.{command ?? "?"}";
                    }

                    return $"message k={kindText}";
                }
            }
            catch
            {
                // Fall through to the bounded raw payload.
            }

            const int maxPreview = 80;
            return content.Length <= maxPreview ? content : content[..maxPreview] + "...";
        }
    }
}
