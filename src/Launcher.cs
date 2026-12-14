using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Codex 逐条统计")]
[assembly: AssemblyVersion("1.1.0.0")]

class Launcher
{
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);

    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string State = Path.Combine(Local, "CodexReplyMeter");
    static readonly string Alias = Path.Combine(Local, @"Microsoft\WindowsApps\OpenAI.Codex_2p2nqsd0c76g0\chatgpt-desktop.exe");

    static string FindNode()
    {
        string system = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"nodejs\node.exe");

        string bundled = Path.Combine(Local, @"OpenAI\Codex\runtimes\cua_node");
        if (Directory.Exists(bundled))
            foreach (string dir in Directory.GetDirectories(bundled))
            {
                string exe = Path.Combine(dir, @"bin\node.exe");
                if (File.Exists(exe)) return exe;
            }
        if (File.Exists(system)) return system;
        throw new FileNotFoundException("请先安装 Node.js 20 或更高版本。");
    }

    // The profile is dedicated to this launcher. Leave the ordinary desktop app alone.
    static void Reopen()
    {
        string file = Path.Combine(State, "pid");
        int pid;
        if (!File.Exists(file) || !int.TryParse(File.ReadAllText(file), out pid)) return;
        Process app;
        try { app = Process.GetProcessById(pid); } catch (ArgumentException) { return; }
        if (app.ProcessName != "ChatGPT") return;
        IntPtr h = app.MainWindowHandle;
        if (h == IntPtr.Zero)
        {
            var start = new ProcessStartInfo(Alias, "--user-data-dir=\"" + Path.Combine(State, "profile") + "\"");
            start.UseShellExecute = false;
            Process.Start(start);
            return;
        }
        if (IsIconic(h)) ShowWindow(h, 9);
        SetForegroundWindow(h);
    }

    static void Run(string[] args)
    {
        Directory.CreateDirectory(State);
        string stop = Path.Combine(State, "disabled");
        if (args.Length > 0 && args[0] == "off")
        {
            File.WriteAllText(stop, "");
            return;
        }
        if (!File.Exists(Alias)) throw new FileNotFoundException("找不到 chatgpt-desktop.exe。请检查 Codex 安装及 Windows 应用执行别名。");
        if (File.Exists(stop)) File.Delete(stop);
        bool first;
        using (var mutex = new Mutex(true, @"Local\CodexReplyMeter", out first))
        {
            if (!first) { Reopen(); return; }
            var assembly = Assembly.GetExecutingAssembly();
            string runtime = Path.Combine(State, "runtime", assembly.GetName().Version.ToString());
            Directory.CreateDirectory(runtime);
            foreach (string name in new [] {"pipe.cjs", "main.cjs", "usage.cjs", "renderer.js","model.cjs"})
                using (var source = assembly.GetManifestResourceStream(name))
                using (var dest = File.Create(Path.Combine(runtime, name))) source.CopyTo(dest);
            var start = new ProcessStartInfo(FindNode(), "main.cjs") {
                WorkingDirectory = runtime, UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true
            };
            using (var process = Process.Start(start))
            {
                process.OutputDataReceived += (sender, e) => {
                    if (String.IsNullOrEmpty(e.Data)) return;
                    var a = e.Data.Split('|');
                    if (a.Length != 4) return;
                    string kind = a[0] == "server" ? "服务端回报不同" : a[0] == "route" ? "明确改路由" : "本地模型记录不一致";
                    string text = kind + "   ·   会话 " + a[1] + "\n\n请求   " + a[2] + "\n记录   " + a[3];
                    var notice = new Thread(() => MessageBox.Show(text, "Codex 模型提醒", MessageBoxButtons.OK, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button1, MessageBoxOptions.DefaultDesktopOnly));
                    notice.IsBackground = true;
                    notice.Start();
                };
                process.BeginOutputReadLine();
                string pidPath = Path.Combine(State, "pid");
                bool seen = false;
                int hiddenTicks = 0;
                int id = 0;
                while (!process.WaitForExit(750))
                {
                    try {
                        if (!File.Exists(pidPath) || !int.TryParse(File.ReadAllText(pidPath), out id)) continue;
                        using (var app = Process.GetProcessById(id)) {
                            if (app.ProcessName != "ChatGPT" || app.StartTime < process.StartTime.AddSeconds(-1)) continue;
                            if (app.MainWindowHandle != IntPtr.Zero) { seen = true; hiddenTicks = 0; }
                            else if (seen && ++hiddenTicks >= 6) {
                                process.StandardInput.WriteLine("quit");
                                process.WaitForExit();
                                break;
                            }
                        }
                    } catch (ArgumentException) {} catch (IOException) {} catch (InvalidOperationException) {}
                }
                if (File.Exists(pidPath) && File.ReadAllText(pidPath) == id.ToString()) File.Delete(pidPath);
                if (process.ExitCode != 0)
                    MessageBox.Show("统计版进程已退出。请检查桌面版与 Node.js 安装，完全退出统计版后重试。","Codex 逐条统计");
            }
        }
    }
    [STAThread] static void Main(string[] args)
    {
        try { Run(args); }
        catch (Exception e) { MessageBox.Show(e.Message, "Codex 逐条统计"); }
    }
}
