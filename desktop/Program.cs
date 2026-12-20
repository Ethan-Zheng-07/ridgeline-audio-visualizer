namespace SavingLightDesktop;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        using var server = new LocalHostServer();
        server.Start();

        // Optional headless self-check flag for automated packaging verification
        if (Environment.GetCommandLineArgs().Any(a => a.Equals("--self-check", StringComparison.OrdinalIgnoreCase)))
        {
            using var client = new HttpClient();
            var health = client.GetStringAsync(server.BaseUrl + "/api/health").GetAwaiter().GetResult();
            var html = client.GetStringAsync(server.BaseUrl + "/").GetAwaiter().GetResult();
            var outPath = Path.Combine(Path.GetTempPath(), "ridgeline_selfcheck.txt");
            File.WriteAllText(outPath, $"PORT={server.Port}\nHEALTH={health}\nHTML_LEN={html.Length}\nHAS_DESKTOP_FLAG={html.Contains("__SAVING_LIGHT_DESKTOP__")}\nHAS_APP={html.Contains("<div id=\"root\">")}\n");
            return;
        }

        using var form = new MainForm(server);
        Application.Run(form);
    }
}
