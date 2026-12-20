using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using QRCoder;

namespace SavingLightDesktop;

/// <summary>
/// Built-in local NetEase Cloud Music gateway running directly inside SavingLight-v2.exe.
/// Speaks standard NeteaseCloudMusicApi-compatible endpoints under /api/netease/* so real
/// QR scan login, user profile, user playlists, track lists, search, and authorized stream URLs
/// work out-of-the-box without installing Node.js or running an external server.
/// </summary>
public sealed class NeteaseGateway : IDisposable
{
    private const string BrowserUA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    private readonly HttpClient _http;

    public NeteaseGateway()
    {
        var handler = new HttpClientHandler
        {
            UseCookies = false, // Capture Set-Cookie headers explicitly for QR 803 login!
            AllowAutoRedirect = true,
            AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate,
        };
        _http = new HttpClient(handler)
        {
            Timeout = TimeSpan.FromSeconds(15),
        };
    }

    public async Task<bool> TryHandleAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var path = req.Url?.AbsolutePath ?? "";
        if (!path.StartsWith("/api/netease/", StringComparison.OrdinalIgnoreCase))
            return false;

        res.Headers["Access-Control-Allow-Origin"] = "*";
        res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
        res.Headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
        res.Headers["Cache-Control"] = "no-store";

        if (req.HttpMethod.Equals("OPTIONS", StringComparison.OrdinalIgnoreCase))
        {
            res.StatusCode = 204;
            return true;
        }

        var sub = path["/api/netease".Length..].TrimEnd('/');
        try
        {
            switch (sub.ToLowerInvariant())
            {
                case "/login/qr/key":
                    await HandleQrKeyAsync(res, ct);
                    return true;
                case "/login/qr/create":
                    await HandleQrCreateAsync(req, res, ct);
                    return true;
                case "/login/qr/check":
                    await HandleQrCheckAsync(req, res, ct);
                    return true;
                case "/login/status":
                    await HandleLoginStatusAsync(req, res, ct);
                    return true;
                case "/user/playlist":
                    await HandleUserPlaylistAsync(req, res, ct);
                    return true;
                case "/playlist/track/all":
                    await HandlePlaylistTracksAsync(req, res, ct);
                    return true;
                case "/song/url/v1":
                    await HandleSongUrlAsync(req, res, ct);
                    return true;
                case "/lyric":
                    await HandleLyricAsync(req, res, ct);
                    return true;
                case "/search":
                    await HandleSearchAsync(req, res, ct);
                    return true;
                default:
                    await WriteJsonAsync(res, 404, "{\"code\":404,\"message\":\"Unknown netease endpoint\"}", ct);
                    return true;
            }
        }
        catch (Exception ex)
        {
            var err = JsonSerializer.Serialize(new { code = 502, message = ex.Message });
            await WriteJsonAsync(res, 502, err, ct);
            return true;
        }
    }

    private async Task<(string Body, string SetCookie)> SendNeteaseAsync(
        HttpMethod method,
        string url,
        string? cookie = null,
        HttpContent? content = null,
        CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(method, url);
        req.Headers.TryAddWithoutValidation("User-Agent", BrowserUA);
        req.Headers.TryAddWithoutValidation("Referer", "https://music.163.com/");
        req.Headers.TryAddWithoutValidation("Origin", "https://music.163.com");
        req.Headers.TryAddWithoutValidation("Accept", "application/json, text/plain, */*");

        var cookieHeader = NormalizeCookie(cookie);
        if (!string.IsNullOrEmpty(cookieHeader))
        {
            req.Headers.TryAddWithoutValidation("Cookie", cookieHeader);
        }
        if (content != null)
        {
            req.Content = content;
        }

        using var resp = await _http.SendAsync(req, ct);
        var body = await resp.Content.ReadAsStringAsync(ct);

        var cookiePairs = new List<string>();
        if (resp.Headers.TryGetValues("Set-Cookie", out var setCookies))
        {
            foreach (var sc in setCookies)
            {
                var firstPart = sc.Split(';')[0].Trim();
                if (!string.IsNullOrEmpty(firstPart) && firstPart.Contains('='))
                {
                    cookiePairs.Add(firstPart);
                }
            }
        }
        return (body, string.Join("; ", cookiePairs));
    }

    private static string NormalizeCookie(string? raw)
    {
        var baseFlags = "os=pc; appver=8.9.75";
        if (string.IsNullOrWhiteSpace(raw)) return baseFlags;
        var clean = raw.Trim();
        if (!clean.Contains("os=", StringComparison.OrdinalIgnoreCase))
        {
            clean = clean.TrimEnd(';') + "; " + baseFlags;
        }
        return clean;
    }

    private static async Task<string> ExtractCookieAsync(HttpListenerRequest req, CancellationToken ct)
    {
        var qCookie = req.QueryString["cookie"];
        if (!string.IsNullOrWhiteSpace(qCookie)) return qCookie;

        if (req.HasEntityBody)
        {
            using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
            var text = await reader.ReadToEndAsync(ct);
            if (!string.IsNullOrWhiteSpace(text))
            {
                try
                {
                    var node = JsonNode.Parse(text);
                    var c = node?["cookie"]?.GetValue<string>();
                    if (!string.IsNullOrWhiteSpace(c)) return c;
                }
                catch
                {
                    // ignore non-json
                }
            }
        }
        return "";
    }

    private async Task HandleQrKeyAsync(HttpListenerResponse res, CancellationToken ct)
    {
        var (body, _) = await SendNeteaseAsync(
            HttpMethod.Get,
            "https://music.163.com/api/login/qrcode/unikey?type=3",
            null,
            null,
            ct);

        var node = JsonNode.Parse(body);
        var unikey = node?["unikey"]?.GetValue<string>() ?? "";
        var code = node?["code"]?.GetValue<int>() ?? 500;
        var wrapped = JsonSerializer.Serialize(new
        {
            code,
            data = new { code, unikey },
        });
        await WriteJsonAsync(res, 200, wrapped, ct);
    }

    private static async Task HandleQrCreateAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var key = req.QueryString["key"] ?? "";
        if (string.IsNullOrWhiteSpace(key))
        {
            await WriteJsonAsync(res, 400, "{\"code\":400,\"message\":\"Missing key\"}", ct);
            return;
        }

        var qrUrl = $"https://music.163.com/login?codekey={Uri.EscapeDataString(key)}";
        using var qrGen = new QRCodeGenerator();
        using var qrData = qrGen.CreateQrCode(qrUrl, QRCodeGenerator.ECCLevel.M);
        var pngQr = new PngByteQRCode(qrData);
        var pngBytes = pngQr.GetGraphic(8, new byte[] { 15, 19, 28 }, new byte[] { 248, 250, 252 });
        var qrImg = "data:image/png;base64," + Convert.ToBase64String(pngBytes);

        var payload = JsonSerializer.Serialize(new
        {
            code = 200,
            data = new { qrurl = qrUrl, qrimg = qrImg },
        });
        await WriteJsonAsync(res, 200, payload, ct);
    }

    private async Task HandleQrCheckAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var key = req.QueryString["key"] ?? "";
        var (body, setCookie) = await SendNeteaseAsync(
            HttpMethod.Get,
            $"https://music.163.com/api/login/qrcode/client/login?type=3&key={Uri.EscapeDataString(key)}",
            null,
            null,
            ct);

        var node = JsonNode.Parse(body)?.AsObject() ?? new JsonObject();
        node["cookie"] = setCookie;
        await WriteJsonAsync(res, 200, node.ToJsonString(), ct);
    }

    private async Task HandleLoginStatusAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var cookie = await ExtractCookieAsync(req, ct);
        var (body, _) = await SendNeteaseAsync(
            HttpMethod.Get,
            "https://music.163.com/api/nuser/account/get",
            cookie,
            null,
            ct);

        var node = JsonNode.Parse(body);
        var wrapped = new JsonObject
        {
            ["data"] = node,
        };
        await WriteJsonAsync(res, 200, wrapped.ToJsonString(), ct);
    }

    private async Task HandleUserPlaylistAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var uid = req.QueryString["uid"] ?? "";
        var cookie = await ExtractCookieAsync(req, ct);
        var (body, _) = await SendNeteaseAsync(
            HttpMethod.Get,
            $"https://music.163.com/api/user/playlist?uid={Uri.EscapeDataString(uid)}&limit=30&offset=0",
            cookie,
            null,
            ct);
        await WriteJsonAsync(res, 200, body, ct);
    }

    private async Task HandlePlaylistTracksAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var id = req.QueryString["id"] ?? "";
        int limit = int.TryParse(req.QueryString["limit"], out var lim) ? Math.Clamp(lim, 1, 200) : 150;
        var cookie = await ExtractCookieAsync(req, ct);

        var (detailBody, _) = await SendNeteaseAsync(
            HttpMethod.Get,
            $"https://music.163.com/api/v6/playlist/detail?id={Uri.EscapeDataString(id)}&n=100",
            cookie,
            null,
            ct);

        var detailNode = JsonNode.Parse(detailBody);
        var playlist = detailNode?["playlist"];
        var tracksArr = playlist?["tracks"]?.AsArray();
        var trackIdsArr = playlist?["trackIds"]?.AsArray();

        if (trackIdsArr != null && trackIdsArr.Count > 0 && (tracksArr == null || tracksArr.Count < Math.Min(limit, trackIdsArr.Count)))
        {
            var allSongs = new JsonArray();
            int totalToFetch = Math.Min(limit, trackIdsArr.Count);
            for (int offset = 0; offset < totalToFetch; offset += 100)
            {
                var idObjs = new List<object>();
                int end = Math.Min(totalToFetch, offset + 100);
                for (int i = offset; i < end; i++)
                {
                    var tid = trackIdsArr[i]?["id"]?.GetValue<long>();
                    if (tid.HasValue) idObjs.Add(new { id = tid.Value });
                }
                if (idObjs.Count == 0) continue;

                var cJson = JsonSerializer.Serialize(idObjs);
                using var form = new FormUrlEncodedContent(new[] { new KeyValuePair<string, string>("c", cJson) });
                var (songsBody, _) = await SendNeteaseAsync(
                    HttpMethod.Post,
                    "https://music.163.com/api/v3/song/detail",
                    cookie,
                    form,
                    ct);
                var batchArr = JsonNode.Parse(songsBody)?["songs"]?.AsArray();
                if (batchArr != null)
                {
                    foreach (var item in batchArr)
                    {
                        if (item != null) allSongs.Add(JsonNode.Parse(item.ToJsonString()));
                    }
                }
            }
            var batchOut = new JsonObject
            {
                ["code"] = 200,
                ["songs"] = allSongs,
            };
            await WriteJsonAsync(res, 200, batchOut.ToJsonString(), ct);
            return;
        }

        var outObj = new JsonObject
        {
            ["code"] = 200,
            ["songs"] = tracksArr != null ? JsonNode.Parse(tracksArr.ToJsonString()) : new JsonArray(),
        };
        await WriteJsonAsync(res, 200, outObj.ToJsonString(), ct);
    }

    private async Task HandleLyricAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var id = req.QueryString["id"] ?? "";
        var cookie = await ExtractCookieAsync(req, ct);
        var (body, _) = await SendNeteaseAsync(
            HttpMethod.Get,
            $"https://music.163.com/api/song/lyric?id={Uri.EscapeDataString(id)}&lv=1&tv=1&kv=1",
            cookie,
            null,
            ct);
        await WriteJsonAsync(res, 200, body, ct);
    }

    private async Task HandleSongUrlAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var id = req.QueryString["id"] ?? "";
        var level = req.QueryString["level"] ?? "exhigh";
        var cookie = await ExtractCookieAsync(req, ct);

        var (body, _) = await SendNeteaseAsync(
            HttpMethod.Get,
            $"https://music.163.com/api/song/enhance/player/url/v1?ids=[{Uri.EscapeDataString(id)}]&level={Uri.EscapeDataString(level)}&encodeType=mp3",
            cookie,
            null,
            ct);

        var node = JsonNode.Parse(body);
        var firstUrl = node?["data"]?[0]?["url"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(firstUrl) && !level.Equals("standard", StringComparison.OrdinalIgnoreCase))
        {
            var (fallbackBody, _) = await SendNeteaseAsync(
                HttpMethod.Get,
                $"https://music.163.com/api/song/enhance/player/url/v1?ids=[{Uri.EscapeDataString(id)}]&level=standard&encodeType=mp3",
                cookie,
                null,
                ct);
            await WriteJsonAsync(res, 200, fallbackBody, ct);
            return;
        }

        await WriteJsonAsync(res, 200, body, ct);
    }

    private async Task HandleSearchAsync(HttpListenerRequest req, HttpListenerResponse res, CancellationToken ct)
    {
        var q = req.QueryString["keywords"] ?? "";
        int limit = int.TryParse(req.QueryString["limit"], out var lim) ? Math.Clamp(lim, 1, 30) : 20;
        var cookie = await ExtractCookieAsync(req, ct);

        using var form = new FormUrlEncodedContent(new[]
        {
            new KeyValuePair<string, string>("s", q),
            new KeyValuePair<string, string>("type", "1"),
            new KeyValuePair<string, string>("limit", limit.ToString()),
            new KeyValuePair<string, string>("offset", "0"),
        });
        var (body, _) = await SendNeteaseAsync(
            HttpMethod.Post,
            "https://music.163.com/api/cloudsearch/pc",
            cookie,
            form,
            ct);

        var node = JsonNode.Parse(body);
        var songs = node?["result"]?["songs"];
        var outObj = new JsonObject
        {
            ["code"] = 200,
            ["songs"] = songs != null ? JsonNode.Parse(songs.ToJsonString()) : new JsonArray(),
        };
        await WriteJsonAsync(res, 200, outObj.ToJsonString(), ct);
    }

    private static async Task WriteJsonAsync(HttpListenerResponse res, int statusCode, string json, CancellationToken ct)
    {
        var bytes = Encoding.UTF8.GetBytes(json);
        res.StatusCode = statusCode;
        res.ContentType = "application/json; charset=utf-8";
        res.ContentLength64 = bytes.Length;
        await res.OutputStream.WriteAsync(bytes, ct);
    }

    public void Dispose()
    {
        _http.Dispose();
    }
}
