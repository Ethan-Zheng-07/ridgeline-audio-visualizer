using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text;
using System.Text.Json;

namespace SavingLightDesktop;

/// <summary>
/// Embedded localhost HTTP server + built-in NetEase Cloud Music gateway (/api/netease/*)
/// + official WebView2 login popup bridge (/api/desktop/web-login)
/// + CORS-free API/Audio stream proxy (/api/proxy), bound strictly to 127.0.0.1.
/// </summary>
public sealed class LocalHostServer : IDisposable
{
    private readonly HttpListener _listener = new();
    private readonly HttpClient _http;
    private readonly NeteaseGateway _netease = new();
    private readonly byte[] _htmlBytes;
    private readonly CancellationTokenSource _cts = new();
    private Task? _loopTask;

    public Func<string, Task<string?>>? WebLoginHandler { get; set; }
    public int Port { get; }
    public string BaseUrl => $"http://127.0.0.1:{Port}";

    public LocalHostServer()
    {
        var handler = new HttpClientHandler
        {
            AllowAutoRedirect = true,
            AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate,
        };
        _http = new HttpClient(handler)
        {
            Timeout = TimeSpan.FromSeconds(25),
        };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("RidgelineAudioVisualizer/2.0 (Windows Desktop)");

        _htmlBytes = LoadEmbeddedHtmlWithDesktopFlag();
        Port = StartListenerOnPreferredPort();
    }

    private static byte[] LoadEmbeddedHtmlWithDesktopFlag()
    {
        var asm = Assembly.GetExecutingAssembly();
        using var stream = asm.GetManifestResourceStream("RidgelineApp.html")
            ?? throw new InvalidOperationException("Embedded RidgelineApp.html resource missing.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        var html = reader.ReadToEnd();
        const string inject = "<script>window.__SAVING_LIGHT_DESKTOP__=true;</script></head>";
        html = html.Replace("</head>", inject, StringComparison.OrdinalIgnoreCase);
        return Encoding.UTF8.GetBytes(html);
    }

    private int StartListenerOnPreferredPort()
    {
        for (int p = 19570; p <= 19579; p++)
        {
            try
            {
                _listener.Prefixes.Clear();
                _listener.Prefixes.Add($"http://127.0.0.1:{p}/");
                _listener.Start();
                return p;
            }
            catch
            {
                // Port busy, try next
            }
        }

        using var sock = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
        sock.Start();
        int freePort = ((IPEndPoint)sock.LocalEndpoint).Port;
        sock.Stop();

        _listener.Prefixes.Clear();
        _listener.Prefixes.Add($"http://127.0.0.1:{freePort}/");
        _listener.Start();
        return freePort;
    }

    public void Start()
    {
        _loopTask = Task.Run(() => ListenLoopAsync(_cts.Token));
    }

    private async Task ListenLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && _listener.IsListening)
        {
            HttpListenerContext? ctx = null;
            try
            {
                ctx = await _listener.GetContextAsync().WaitAsync(ct);
            }
            catch
            {
                break;
            }

            if (ctx != null)
            {
                _ = Task.Run(() => HandleRequestAsync(ctx, ct), ct);
            }
        }
    }

    private async Task HandleRequestAsync(HttpListenerContext ctx, CancellationToken ct)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        try
        {
            var path = req.Url?.AbsolutePath ?? "/";

            if (path == "/" || path.Equals("/index.html", StringComparison.OrdinalIgnoreCase))
            {
                res.StatusCode = 200;
                res.ContentType = "text/html; charset=utf-8";
                res.Headers["Cache-Control"] = "no-store";
                res.ContentLength64 = _htmlBytes.Length;
                await res.OutputStream.WriteAsync(_htmlBytes, ct);
                return;
            }

            if (path.Equals("/api/health", StringComparison.OrdinalIgnoreCase))
            {
                var json = Encoding.UTF8.GetBytes(
                    "{\"desktopHost\":true,\"version\":\"2.1.0\",\"proxyAvailable\":true,\"neteaseGateway\":true,\"webLoginPopup\":true}");
                res.StatusCode = 200;
                res.ContentType = "application/json; charset=utf-8";
                res.Headers["Access-Control-Allow-Origin"] = "*";
                res.ContentLength64 = json.Length;
                await res.OutputStream.WriteAsync(json, ct);
                return;
            }

            if (await _netease.TryHandleAsync(req, res, ct))
            {
                return;
            }

            if (path.Equals("/api/desktop/web-login", StringComparison.OrdinalIgnoreCase))
            {
                res.Headers["Access-Control-Allow-Origin"] = "*";
                res.Headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
                res.Headers["Access-Control-Allow-Headers"] = "Content-Type";
                if (req.HttpMethod.Equals("OPTIONS", StringComparison.OrdinalIgnoreCase))
                {
                    res.StatusCode = 204;
                    return;
                }
                var platform = req.QueryString["platform"] ?? "netease";
                string? cookie = null;
                if (WebLoginHandler != null)
                {
                    cookie = await WebLoginHandler(platform);
                }
                var payload = JsonSerializer.Serialize(new
                {
                    ok = !string.IsNullOrWhiteSpace(cookie),
                    cookie = cookie ?? "",
                    cancelled = string.IsNullOrWhiteSpace(cookie),
                });
                var bytes = Encoding.UTF8.GetBytes(payload);
                res.StatusCode = 200;
                res.ContentType = "application/json; charset=utf-8";
                res.ContentLength64 = bytes.Length;
                await res.OutputStream.WriteAsync(bytes, ct);
                return;
            }

            if (path.Equals("/api/proxy", StringComparison.OrdinalIgnoreCase))
            {
                await HandleProxyAsync(req, res, ct);
                return;
            }

            res.StatusCode = 404;
        }
        catch
        {
            try { res.StatusCode = 502; } catch { }
        }
        finally
        {
            try { res.OutputStream.Close(); } catch { }
        }
    }

    private async Task HandleProxyAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        res.Headers["Access-Control-Allow-Origin"] = "*";
        res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
        res.Headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, Range";
        res.Headers["Access-Control-Expose-Headers"] = "Content-Length, Content-Range, Accept-Ranges, Content-Type";

        if (req.HttpMethod.Equals("OPTIONS", StringComparison.OrdinalIgnoreCase))
        {
            res.StatusCode = 204;
            return;
        }

        var rawTarget = req.QueryString["url"];
        if (string.IsNullOrWhiteSpace(rawTarget) ||
            !Uri.TryCreate(rawTarget, UriKind.Absolute, out var targetUri) ||
            (targetUri.Scheme != Uri.UriSchemeHttp && targetUri.Scheme != Uri.UriSchemeHttps))
        {
            res.StatusCode = 400;
            var err = Encoding.UTF8.GetBytes("{\"error\":\"Invalid target URL\"}");
            res.ContentType = "application/json";
            await res.OutputStream.WriteAsync(err, ct);
            return;
        }

        var method = req.HttpMethod.Equals("POST", StringComparison.OrdinalIgnoreCase)
            ? HttpMethod.Post
            : HttpMethod.Get;

        using var upstreamReq = new HttpRequestMessage(method, targetUri);

        if (req.Headers["Authorization"] is string auth && !string.IsNullOrWhiteSpace(auth))
        {
            upstreamReq.Headers.TryAddWithoutValidation("Authorization", auth);
        }
        if (req.Headers["Range"] is string range && !string.IsNullOrWhiteSpace(range))
        {
            upstreamReq.Headers.TryAddWithoutValidation("Range", range);
        }

        if (method == HttpMethod.Post && req.HasEntityBody)
        {
            using var ms = new MemoryStream();
            await req.InputStream.CopyToAsync(ms, ct);
            var bodyContent = new ByteArrayContent(ms.ToArray());
            if (!string.IsNullOrWhiteSpace(req.ContentType))
            {
                bodyContent.Headers.ContentType = MediaTypeHeaderValue.Parse(req.ContentType);
            }
            upstreamReq.Content = bodyContent;
        }

        using var upstreamRes = await _http.SendAsync(
            upstreamReq,
            HttpCompletionOption.ResponseHeadersRead,
            ct);

        res.StatusCode = (int)upstreamRes.StatusCode;
        if (upstreamRes.Content.Headers.ContentType is { } contentType)
        {
            res.ContentType = contentType.ToString();
        }
        if (upstreamRes.Content.Headers.ContentRange is { } contentRange)
        {
            res.Headers["Content-Range"] = contentRange.ToString();
        }
        if (upstreamRes.Headers.AcceptRanges.Count > 0)
        {
            res.Headers["Accept-Ranges"] = string.Join(", ", upstreamRes.Headers.AcceptRanges);
        }
        if (upstreamRes.Content.Headers.ContentLength is long contentLen)
        {
            res.ContentLength64 = contentLen;
        }

        await using var stream = await upstreamRes.Content.ReadAsStreamAsync(ct);
        await stream.CopyToAsync(res.OutputStream, 65536, ct);
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _listener.Stop(); } catch { }
        try { _listener.Close(); } catch { }
        try { _loopTask?.Wait(500); } catch { }
        _netease.Dispose();
        _http.Dispose();
        _cts.Dispose();
    }
}
