using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("芙芙启动器 卸载程序")]
[assembly: AssemblyProduct("芙芙启动器")]
[assembly: AssemblyCompany("JJJJJJJJaz")]
[assembly: AssemblyVersion("0.12.10.0")]

namespace FufuUninstall
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            bool silent = Array.IndexOf(args, "/S") >= 0;
            string dir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            if (!silent)
            {
                DialogResult answer = MessageBox.Show("确定要卸载「芙芙启动器」吗？\r\n\r\n将删除程序文件、快捷方式和启动项；已保存的聊天记录与账户数据会保留。", "卸载芙芙启动器", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                if (answer != DialogResult.Yes) return;
            }
            try
            {
                string desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "芙芙启动器.lnk");
                string start = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "芙芙启动器.lnk");
                try { if (File.Exists(desktop)) File.Delete(desktop); } catch { }
                try { if (File.Exists(start)) File.Delete(start); } catch { }
                try { Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\FufuLauncher", false); } catch { }
                // 开机自启由 Electron app.setLoginItemSettings 写入 HKCU Run，按应用名只清理本程序值。
                try
                {
                    using (RegistryKey run = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                    {
                        if (run != null)
                        {
                            foreach (string name in run.GetValueNames())
                            {
                                if (name.StartsWith("FufuLauncher", StringComparison.OrdinalIgnoreCase) || name.StartsWith("芙芙启动器", StringComparison.OrdinalIgnoreCase)) run.DeleteValue(name, false);
                            }
                        }
                    }
                }
                catch { }

                // 关闭从当前安装目录正在运行的桌面壳，保留外部脚本启动的网关。
                foreach (Process p in Process.GetProcessesByName("Fufu"))
                {
                    try
                    {
                        string file = p.MainModule.FileName;
                        if (file.StartsWith(dir, StringComparison.OrdinalIgnoreCase)) { p.CloseMainWindow(); Thread.Sleep(600); if (!p.HasExited) p.Kill(); }
                    }
                    catch { }
                }
                // 删除当前安装目录（用户数据在 %APPDATA%\Fufu 或外部数据目录，不在此处）。
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c timeout /t 2 /nobreak >nul & rmdir /s /q \"" + dir + "\"");
                psi.CreateNoWindow = true; psi.UseShellExecute = false; psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
                if (!silent) MessageBox.Show("芙芙启动器已卸载。\r\n用户数据与启用记录已保留，可手动删除数据目录。", "芙芙启动器", MessageBoxButtons.OK, MessageBoxIcon.Information);
                Environment.ExitCode = 0;
            }
            catch (Exception ex)
            {
                if (!silent) MessageBox.Show("卸载失败：" + ex.Message, "芙芙启动器", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Environment.ExitCode = 1;
            }
        }
    }
}
