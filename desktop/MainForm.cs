using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SavingLightDesktop;

public sealed class MainForm : Form
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly LocalHostServer _server;
    private readonly WebView2 _webView;
    private bool _isFullscreen;
    private FormWindowState _prevWindowState;
    private FormBorderStyle _prevBorderStyle;
    private Rectangle _prevBounds;

    public MainForm(LocalHostServer server)
    {
        _server = server;

        Text = "Ridgeline Audio Visualizer";
        BackColor = Color.FromArgb(6, 7, 10);
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1440, 840);
        MinimumSize = new Size(960, 560);
        KeyPreview = true;

        var icoStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.ico");
        if (icoStream != null)
        {
            Icon = new Icon(icoStream);
        }

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(6, 7, 10),
        };
        Controls.Add(_webView);

        Load += OnFormLoad;
        KeyDown += OnFormKeyDown;

        // Wire official WebView2 login popup bridge for NetEase (anti-risk fallback) & QQ Music
        _server.WebLoginHandler = platform =>
        {
            var tcs = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
            BeginInvoke(() =>
            {
                try
                {
                    using var loginForm = new WebLoginForm(platform);
                    var result = loginForm.ShowDialog(this);
                    tcs.TrySetResult(result == DialogResult.OK ? loginForm.CapturedCookie : null);
                }
                catch
                {
                    tcs.TrySetResult(null);
                }
            });
            return tcs.Task;
        };
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int dark = 1;
        _ = DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
    }

    private async void OnFormLoad(object? sender, EventArgs e)
    {
        try
        {
            var userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SavingLightPlayer",
                "WebView2"
            );
            Directory.CreateDirectory(userDataDir);

            var options = new CoreWebView2EnvironmentOptions(
                "--autoplay-policy=no-user-gesture-required --disable-features=msWebOOUI"
            );
            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir, options);
            await _webView.EnsureCoreWebView2Async(env);

            var settings = _webView.CoreWebView2.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.AreDevToolsEnabled = true;

            _webView.CoreWebView2.ContainsFullScreenElementChanged += (_, _) =>
            {
                SetFullscreen(_webView.CoreWebView2.ContainsFullScreenElement);
            };

            // Pass through command-line query string if user runs `ridgeline-audio-visualizer.exe --debug`
            var args = Environment.GetCommandLineArgs();
            var url = _server.BaseUrl + "/";
            if (args.Any(a => a.Equals("--debug", StringComparison.OrdinalIgnoreCase)))
            {
                url += "?debug=1";
            }

            _webView.CoreWebView2.Navigate(url);
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"无法初始化 WebView2 运行时，请确认系统已安装 Microsoft Edge WebView2 Runtime。\n\n{ex.Message}",
                "Ridgeline Audio Visualizer",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            Close();
        }
    }

    private void OnFormKeyDown(object? sender, KeyEventArgs e)
    {
        if (e.KeyCode == Keys.F11)
        {
            e.Handled = true;
            SetFullscreen(!_isFullscreen);
        }
        else if (e.KeyCode == Keys.Escape && _isFullscreen)
        {
            e.Handled = true;
            SetFullscreen(false);
        }
    }

    private void SetFullscreen(bool enable)
    {
        if (enable == _isFullscreen) return;
        _isFullscreen = enable;
        SuspendLayout();
        if (enable)
        {
            _prevWindowState = WindowState;
            _prevBorderStyle = FormBorderStyle;
            _prevBounds = Bounds;
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            Bounds = Screen.FromHandle(Handle).Bounds;
            TopMost = false;
        }
        else
        {
            FormBorderStyle = _prevBorderStyle;
            Bounds = _prevBounds;
            WindowState = _prevWindowState;
        }
        ResumeLayout(true);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _webView.Dispose();
        }
        base.Dispose(disposing);
    }
}
