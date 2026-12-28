using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("芙芙启动器 安装程序")]
[assembly: AssemblyProduct("芙芙启动器")]
[assembly: AssemblyCompany("JJJJJJJJaz")]
[assembly: AssemblyDescription("芙芙启动器 Windows 安装向导")]
[assembly: AssemblyVersion("0.12.10.0")]
[assembly: AssemblyFileVersion("0.12.10.0")]

namespace FufuSetup
{
    internal static class Installer
    {
        public static string DefaultDir()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Fufu");
        }

        public static string ArgValue(string[] args, string name)
        {
            foreach (string a in args)
            {
                if (a.StartsWith(name + "=", StringComparison.OrdinalIgnoreCase)) return a.Substring(name.Length + 1).Trim('"');
            }
            return "";
        }

        private static void CreateShortcut(string lnk, string target, string args, string workDir, string icon, string description)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic sc = shell.CreateShortcut(lnk);
            sc.TargetPath = target;
            sc.Arguments = args ?? "";
            sc.WorkingDirectory = workDir;
            sc.IconLocation = icon + ",0";
            sc.Description = description;
            sc.Save();
            Marshal.FinalReleaseComObject(sc);
            Marshal.FinalReleaseComObject(shell);
        }

        public static void ExtractPayload(string exePath, string zipPath)
        {
            long total = new FileInfo(exePath).Length;
            if (total < 16) throw new Exception("安装程序文件不完整。");
            long payloadSize;
            using (FileStream fs = new FileStream(exePath, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                fs.Seek(-8, SeekOrigin.End);
                byte[] sizeBytes = new byte[8];
                fs.Read(sizeBytes, 0, 8);
                payloadSize = BitConverter.ToInt64(sizeBytes, 0);
                if (payloadSize <= 0 || payloadSize > total - 16) throw new Exception("安装包数据损坏。");
                long offset = total - 8 - payloadSize;
                fs.Seek(offset, SeekOrigin.Begin);
                using (FileStream output = new FileStream(zipPath, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    byte[] buffer = new byte[1024 * 512];
                    long remaining = payloadSize;
                    while (remaining > 0)
                    {
                        int want = (int)Math.Min(buffer.Length, remaining);
                        int got = fs.Read(buffer, 0, want);
                        if (got <= 0) throw new Exception("读取安装包数据失败。");
                        output.Write(buffer, 0, got);
                        remaining -= got;
                    }
                }
            }
        }

        public static void ExtractZip(string zipPath, string targetDir, Action<int> progress)
        {
            Directory.CreateDirectory(targetDir);
            using (ZipArchive archive = ZipFile.OpenRead(zipPath))
            {
                int total = archive.Entries.Count;
                int done = 0;
                string root = Path.GetFullPath(targetDir).TrimEnd('\\') + "\\";
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string dest = Path.GetFullPath(Path.Combine(targetDir, entry.FullName));
                    if (!dest.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new Exception("安装包包含非法路径。");
                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        Directory.CreateDirectory(dest);
                    }
                    else
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(dest));
                        entry.ExtractToFile(dest, true);
                    }
                    done++;
                    if (progress != null && (done % 8 == 0 || done == total)) progress((int)(done * 100L / Math.Max(1, total)));
                }
            }
        }

        public static void RegisterInstall(string dir)
        {
            string target = Path.Combine(dir, "Fufu.exe");
            string icon = Path.Combine(dir, "fufu.ico");
            string uninstaller = Path.Combine(dir, "FufuUninstall.exe");
            if (!File.Exists(target)) throw new Exception("安装后未找到 Fufu.exe。");
            if (!File.Exists(icon)) icon = target;

            string desktopLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "芙芙启动器.lnk");
            string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            Directory.CreateDirectory(programs);
            string startLnk = Path.Combine(programs, "芙芙启动器.lnk");
            CreateShortcut(desktopLnk, target, "", dir, icon, "芙芙启动器 · 本地 AI");
            CreateShortcut(startLnk, target, "", dir, icon, "芙芙启动器 · 本地 AI");

            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\FufuLauncher"))
            {
                key.SetValue("DisplayName", "芙芙启动器");
                key.SetValue("DisplayVersion", "0.12.10");
                key.SetValue("Publisher", "JJJJJJJJaz");
                key.SetValue("InstallLocation", dir);
                key.SetValue("DisplayIcon", icon);
                key.SetValue("UninstallString", "\"" + uninstaller + "\"");
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        public static void Install(string exePath, string dir, Action<int, string> report)
        {
            dir = Path.GetFullPath(dir);
            string tempZip = Path.Combine(Path.GetTempPath(), "fufu-setup-" + Guid.NewGuid().ToString("N") + ".zip");
            try
            {
                report(1, "正在准备安装数据…");
                ExtractPayload(exePath, tempZip);
                report(8, "正在解压芙芙启动器…");
                ExtractZip(tempZip, dir, p => report(8 + (int)(p * 0.84), "正在解压芙芙启动器…"));
                report(94, "正在创建快捷方式和卸载信息…");
                RegisterInstall(dir);
                report(100, "安装完成");
            }
            finally
            {
                try { if (File.Exists(tempZip)) File.Delete(tempZip); } catch { }
            }
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly TextBox pathBox;
        private readonly Button installButton;
        private readonly Button browseButton;
        private readonly CheckBox launchBox;
        private readonly ProgressBar progress;
        private readonly Label status;
        private bool installed;
        private readonly string exePath;

        public SetupForm(string exePath, string initialDir)
        {
            this.exePath = exePath;
            Text = "芙芙启动器 安装向导";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false; MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(660, 430);
            BackColor = Color.FromArgb(248, 243, 234);
            Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular);
            Icon = Icon.ExtractAssociatedIcon(exePath);

            Panel header = new Panel { Dock = DockStyle.Top, Height = 136, BackColor = Color.FromArgb(37, 28, 22) };
            Label title = new Label { Text = "芙芙启动器", ForeColor = Color.FromArgb(252, 239, 222), Font = new Font("Microsoft YaHei UI", 24f, FontStyle.Bold), AutoSize = true, Location = new Point(30, 22), BackColor = Color.Transparent };
            Label sub = new Label { Text = "本地 AI 网关桌面入口 · Windows 安装向导", ForeColor = Color.FromArgb(224, 153, 109), Font = new Font("Microsoft YaHei UI", 10.5f), AutoSize = true, Location = new Point(33, 77), BackColor = Color.Transparent };
            Label version = new Label { Text = "v0.12.10", ForeColor = Color.FromArgb(232, 187, 146), Font = new Font("Consolas", 10f), AutoSize = true, Location = new Point(580, 29), BackColor = Color.Transparent };
            header.Controls.Add(title); header.Controls.Add(sub); header.Controls.Add(version); Controls.Add(header);

            Label intro = new Label { Text = "把芙芙安装到这台电脑：\r\n• 生成桌面与开始菜单快捷方式，可在系统托盘后台运行\r\n• 独立窗口打开电脑控制台，随包提供 Node 网关与网页应用\r\n• 支持开机自启、阻止睡眠；保留已有用户数据", AutoSize = false, Location = new Point(34, 158), Size = new Size(590, 82), ForeColor = Color.FromArgb(78, 64, 52) };
            Controls.Add(intro);
            Label label = new Label { Text = "安装位置", AutoSize = true, Location = new Point(34, 248), ForeColor = Color.FromArgb(120, 74, 49), Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold) };
            Controls.Add(label);
            pathBox = new TextBox { Text = initialDir, Location = new Point(34, 274), Width = 488, Height = 30, Font = new Font("Consolas", 10f) };
            Controls.Add(pathBox);
            browseButton = new Button { Text = "浏览…", Location = new Point(532, 272), Size = new Size(92, 32), FlatStyle = FlatStyle.Flat, BackColor = Color.White, ForeColor = Color.FromArgb(70, 54, 42), Cursor = Cursors.Hand };
            browseButton.FlatAppearance.BorderColor = Color.FromArgb(214, 196, 177);
            Controls.Add(browseButton);
            progress = new ProgressBar { Location = new Point(34, 324), Size = new Size(590, 18), Minimum = 0, Maximum = 100 };
            Controls.Add(progress);
            status = new Label { Text = "准备就绪。点击“开始安装”写入程序文件。", Location = new Point(34, 350), Size = new Size(590, 24), ForeColor = Color.FromArgb(91, 105, 92) };
            Controls.Add(status);
            launchBox = new CheckBox { Text = "安装完成后立即启动芙芙启动器", Checked = true, AutoSize = true, Location = new Point(34, 386), ForeColor = Color.FromArgb(78, 64, 52) };
            Controls.Add(launchBox);
            installButton = new Button { Text = "开始安装", Location = new Point(500, 374), Size = new Size(124, 38), FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(212, 105, 64), ForeColor = Color.White, Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold), Cursor = Cursors.Hand };
            installButton.FlatAppearance.BorderSize = 0;
            Controls.Add(installButton);

            browseButton.Click += delegate {
                using (FolderBrowserDialog dlg = new FolderBrowserDialog())
                {
                    dlg.Description = "选择芙芙启动器安装目录";
                    dlg.SelectedPath = pathBox.Text;
                    if (dlg.ShowDialog(this) == DialogResult.OK) pathBox.Text = dlg.SelectedPath;
                }
            };
            installButton.Click += delegate {
                if (installed)
                {
                    string launchDir = Path.GetFullPath(pathBox.Text.Trim());
                    if (launchBox.Checked && File.Exists(Path.Combine(launchDir, "Fufu.exe")))
                    {
                        try { Process.Start(new ProcessStartInfo(Path.Combine(launchDir, "Fufu.exe")) { WorkingDirectory = launchDir, UseShellExecute = true }); } catch { }
                    }
                    Close();
                    return;
                }
                string installDir = pathBox.Text.Trim();
                if (installDir.Length == 0) { MessageBox.Show(this, "请填写安装目录。", "芙芙启动器"); return; }
                try { installDir = Path.GetFullPath(installDir); } catch { MessageBox.Show(this, "安装目录格式无效。", "芙芙启动器"); return; }
                installButton.Enabled = false; browseButton.Enabled = false; pathBox.Enabled = false; progress.Value = 0; status.Text = "正在启动安装…";
                Thread worker = new Thread(new ThreadStart(delegate {
                    try
                    {
                        Installer.Install(exePath, installDir, delegate(int value, string text) {
                            try { BeginInvoke(new Action(delegate { progress.Value = Math.Min(100, Math.Max(0, value)); status.Text = text; })); } catch { }
                        });
                        BeginInvoke(new Action(delegate {
                            installed = true; progress.Value = 100; status.Text = "安装完成！已创建桌面与开始菜单快捷方式。"; status.ForeColor = Color.FromArgb(56, 125, 83);
                            installButton.Enabled = true; installButton.Text = "完成"; installButton.BackColor = Color.FromArgb(61, 111, 86);
                        }));
                    }
                    catch (Exception ex)
                    {
                        try { BeginInvoke(new Action(delegate {
                            installButton.Enabled = true; browseButton.Enabled = true; pathBox.Enabled = true; status.Text = "安装失败"; status.ForeColor = Color.Firebrick;
                            MessageBox.Show(this, ex.Message, "芙芙启动器安装失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        })); } catch { }
                    }
                }));
                worker.IsBackground = true; worker.Start();
            };
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            bool silent = false, noLaunch = false, noShortcuts = false;
            foreach (string a in args)
            {
                if (a.Equals("/S", StringComparison.OrdinalIgnoreCase)) silent = true;
                if (a.Equals("/NOLAUNCH", StringComparison.OrdinalIgnoreCase)) noLaunch = true;
                if (a.Equals("/NOSHORTCUTS", StringComparison.OrdinalIgnoreCase)) noShortcuts = true;
            }
            string dir = Installer.ArgValue(args, "/DIR");
            if (dir.Length == 0) dir = Installer.DefaultDir();
            string exe = Assembly.GetExecutingAssembly().Location;
            if (silent)
            {
                try
                {
                    if (noShortcuts)
                    {
                        string tempZip = Path.Combine(Path.GetTempPath(), "fufu-setup-" + Guid.NewGuid().ToString("N") + ".zip");
                        try { Installer.ExtractPayload(exe, tempZip); Installer.ExtractZip(tempZip, dir, null); }
                        finally { try { if (File.Exists(tempZip)) File.Delete(tempZip); } catch { } }
                    }
                    else Installer.Install(exe, dir, delegate(int p, string t) { });
                    if (!noLaunch && File.Exists(Path.Combine(dir, "Fufu.exe"))) Process.Start(new ProcessStartInfo(Path.Combine(dir, "Fufu.exe")) { WorkingDirectory = dir, UseShellExecute = true });
                    Environment.ExitCode = 0;
                }
                catch (Exception ex)
                {
                    string log = Path.Combine(Path.GetTempPath(), "fufu-setup-error.txt");
                    try { File.WriteAllText(log, ex.ToString()); } catch { }
                    Environment.ExitCode = 1;
                }
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try { Application.Run(new SetupForm(exe, dir)); }
            catch (Exception ex) { MessageBox.Show(ex.Message, "芙芙启动器安装失败"); }
        }
    }
}
