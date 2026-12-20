using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SavingLightDesktop;

/// <summary>
/// Native WebView2 official-website login popup (for NetEase anti-risk fallback & official QQ Music QR scan).
/// The user logs into their own legitimate account directly on the official website (handling any slider/SMS
/// verification themselves), and once the official session cookie is issued, it is returned cleanly to the player.
/// </summary>
public sealed class WebLoginForm : Form
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly string _platform;
    private readonly string _targetUrl;
    private readonly string _cookieOrigin;
    private readonly WebView2 _webView;
    private readonly System.Windows.Forms.Timer _pollTimer;
    private readonly Label _statusBar;

    public string? CapturedCookie { get; private set; }

    public WebLoginForm(string platform)
    {
        _platform = platform.ToLowerInvariant();
        if (_platform == "qqmusic")
        {
            _targetUrl = "https://y.qq.com/";
            _cookieOrigin = "https://y.qq.com";
            Text = "QQ 音乐官方网页登录 · 登录后自动同步会话";
        }
        else
        {
            _targetUrl = "https://music.163.com/";
            _cookieOrigin = "https://music.163.com";
            Text = "网易云音乐官方网页登录 · 登录后自动同步会话";
        }

        BackColor = Color.FromArgb(10, 13, 20);
        StartPosition = FormStartPosition.CenterParent;
        Size = new Size(1100, 740);
        MinimumSize = new Size(800, 560);

        _statusBar = new Label
        {
            Dock = DockStyle.Top,
            Height = 34,
            BackColor = Color.FromArgb(14, 18, 28),
            ForeColor = Color.FromArgb(235, 208, 123),
            Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular),
            TextAlign = ContentAlignment.MiddleLeft,
            Padding = new Padding(12, 0, 12, 0),
            Text = _platform == "qqmusic"
                ? "请在下方 QQ 音乐官方页面点击右上角「登录」并扫码，登录成功后窗口将自动关闭并回传会话。"
                : "请在下方网易云音乐官方页面点击右上角「登录」并扫码，登录成功后窗口将自动关闭并回传会话。",
        };

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(10, 13, 20),
        };

        Controls.Add(_webView);
        Controls.Add(_statusBar);

        _pollTimer = new System.Windows.Forms.Timer { Interval = 900 };
        _pollTimer.Tick += OnPollCookies;

        Load += OnLoad;
        FormClosed += (_, _) => _pollTimer.Stop();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int dark = 1;
        _ = DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
    }

    private async void OnLoad(object? sender, EventArgs e)
    {
        try
        {
            var userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SavingLightPlayer",
                "WebLogin_" + _platform
            );
            Directory.CreateDirectory(userDataDir);

            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
            await _webView.EnsureCoreWebView2Async(env);

            // Clear stale auth cookies so user always signs in cleanly when opening the official login popup
            var existing = await _webView.CoreWebView2.CookieManager.GetCookiesAsync(_cookieOrigin);
            foreach (var c in existing)
            {
                if (c.Name.Equals("MUSIC_U", StringComparison.OrdinalIgnoreCase) ||
                    c.Name.Equals("qqmusic_key", StringComparison.OrdinalIgnoreCase) ||
                    c.Name.Equals("qm_keyst", StringComparison.OrdinalIgnoreCase))
                {
                    _webView.CoreWebView2.CookieManager.DeleteCookie(c);
                }
            }

            _webView.CoreWebView2.Navigate(_targetUrl);
            _pollTimer.Start();
        }
        catch (Exception ex)
        {
            _statusBar.Text = "官方登录窗口初始化失败：" + ex.Message;
        }
    }

    private async void OnPollCookies(object? sender, EventArgs e)
    {
        if (_webView.CoreWebView2 == null) return;
        try
        {
            var cookies = await _webView.CoreWebView2.CookieManager.GetCookiesAsync(_cookieOrigin);
            if (_platform == "qqmusic")
            {
                var hasKey = cookies.Any(c =>
                    (c.Name.Equals("qqmusic_key", StringComparison.OrdinalIgnoreCase) ||
                     c.Name.Equals("qm_keyst", StringComparison.OrdinalIgnoreCase)) &&
                    !string.IsNullOrWhiteSpace(c.Value));
                if (hasKey)
                {
                    CapturedCookie = string.Join("; ", cookies.Select(c => $"{c.Name}={c.Value}"));
                    _pollTimer.Stop();
                    DialogResult = DialogResult.OK;
                    Close();
                }
            }
            else
            {
                var hasMusicU = cookies.Any(c =>
                    c.Name.Equals("MUSIC_U", StringComparison.OrdinalIgnoreCase) &&
                    !string.IsNullOrWhiteSpace(c.Value));
                if (hasMusicU)
                {
                    CapturedCookie = string.Join("; ", cookies.Select(c => $"{c.Name}={c.Value}"));
                    _pollTimer.Stop();
                    DialogResult = DialogResult.OK;
                    Close();
                }
            }
        }
        catch
        {
            // ignore transient navigation poll error
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _pollTimer.Dispose();
            _webView.Dispose();
        }
        base.Dispose(disposing);
    }
}
