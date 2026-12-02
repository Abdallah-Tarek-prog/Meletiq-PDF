using Microsoft.Win32;
using System.Runtime.InteropServices;

namespace PDFy;

internal static class InstallerHooks
{
    private const string Document = @"Software\Classes\PDFy.Document";
    private const string ApplicationKey = @"Software\Classes\Applications\PDFy.exe";
    private const string Progids = @"Software\Classes\.pdf\OpenWithProgids";
    private const string Capabilities = @"Software\PDFy\Capabilities";
    private const string RegisteredApps = @"Software\RegisteredApplications";
    private const string AppPath = @"Software\Microsoft\Windows\CurrentVersion\App Paths\PDFy.exe";
    private const string OpenWith = @"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.pdf\OpenWithList";

    internal static bool TryHandle(string[] args)
    {
        var hook = args.FirstOrDefault();
        if (hook == "--veloapp-obsolete") return true;
        if (hook is not ("--veloapp-install" or "--veloapp-updated" or "--veloapp-uninstall")) return false;
        try
        {
            var exe = Environment.ProcessPath ?? throw new IOException("The executable path is missing.");
            if (hook == "--veloapp-uninstall") Unregister(exe);
            else Register(exe);
            SHChangeNotify(0x08000000, 0x1000, IntPtr.Zero, IntPtr.Zero);
        }
        catch (Exception e)
        {
            // Hooks must never open a window or write to the MCP output stream.
            Program.Log("Installer hook: " + e);
            Environment.ExitCode = 1;
        }
        return true;
    }

    private static string? Read(string path, string name = "")
    {
        using var key = Registry.CurrentUser.OpenSubKey(path);
        return key?.GetValue(name) as string;
    }

    private static void Write(string path, string name, string value)
    {
        using var key = Registry.CurrentUser.CreateSubKey(path);
        key.SetValue(name, value, RegistryValueKind.String);
    }

    private static void RemoveValue(string path, string name)
    {
        using var key = Registry.CurrentUser.OpenSubKey(path, true);
        key?.DeleteValue(name, false);
    }

    private static bool Same(string? a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);

    private static void Register(string exe)
    {
        var command = $"\"{exe}\" \"%1\"";
        var icon = $"\"{exe}\",0";
        Write(Document, "", "PDF document");
        Write(Document, "AppUserModelID", ShellIdentity.AppId);
        Write(Document + @"\DefaultIcon", "", icon);
        Write(Document + @"\shell\open\command", "", command);
        Write(ApplicationKey, "FriendlyAppName", "Meletiq PDF");
        Write(ApplicationKey + @"\SupportedTypes", ".pdf", "");
        Write(ApplicationKey + @"\DefaultIcon", "", icon);
        Write(ApplicationKey + @"\shell\open\command", "", command);
        // CreateSubKey opens existing keys without removing the other applications' values.
        Write(Progids, "PDFy.Document", "");
        Write(Capabilities, "ApplicationName", "Meletiq PDF");
        Write(Capabilities, "ApplicationDescription", "PDF editor and study workspace");
        Write(Capabilities, "ApplicationIcon", icon);
        Write(Capabilities + @"\FileAssociations", ".pdf", "PDFy.Document");
        Write(RegisteredApps, "Meletiq PDF", Capabilities);
        Write(AppPath, "", exe);

        using var list = Registry.CurrentUser.CreateSubKey(OpenWith);
        var letters = list.GetValueNames().Where(n => n.Length == 1 && n[0] is >= 'a' and <= 'z').ToArray();
        var slot = letters.FirstOrDefault(n => Same(list.GetValue(n) as string, "PDFy.exe"))
            ?? "abcdefghijklmnopqrstuvwxyz".Select(c => c.ToString()).FirstOrDefault(n => !letters.Contains(n));
        if (slot is not null)
        {
            list.SetValue(slot, "PDFy.exe");
            list.SetValue("MRUList", slot + ((string?)list.GetValue("MRUList") ?? "").Replace(slot, ""));
        }
    }

    private static void Unregister(string exe)
    {
        var command = $"\"{exe}\" \"%1\"";
        // Another copy can take over each registration independently. Check each owner separately.
        if (Same(Read(Document + @"\shell\open\command"), command))
        {
            Registry.CurrentUser.DeleteSubKeyTree(Document, false);
            RemoveValue(Progids, "PDFy.Document");
        }
        if (Same(Read(ApplicationKey + @"\shell\open\command"), command))
        {
            Registry.CurrentUser.DeleteSubKeyTree(ApplicationKey, false);
            using var list = Registry.CurrentUser.OpenSubKey(OpenWith, true);
            if (list is not null)
            {
                var mru = (string?)list.GetValue("MRUList") ?? "";
                foreach (var slot in list.GetValueNames().Where(n => n.Length == 1 && n[0] is >= 'a' and <= 'z'))
                {
                    if (!Same(list.GetValue(slot) as string, "PDFy.exe")) continue;
                    list.DeleteValue(slot);
                    mru = mru.Replace(slot, "");
                }
                list.SetValue("MRUList", mru);
            }
        }
        if (Same(Read(Capabilities, "ApplicationIcon"), $"\"{exe}\",0"))
        {
            Registry.CurrentUser.DeleteSubKeyTree(Capabilities, false);
            foreach (var name in new[] { "Meletiq PDF", "PDFy" })
                if (Same(Read(RegisteredApps, name), Capabilities)) RemoveValue(RegisteredApps, name);
        }
        if (Same(Read(AppPath), exe)) Registry.CurrentUser.DeleteSubKeyTree(AppPath, false);
    }

    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(uint eventId, uint flags, IntPtr item1, IntPtr item2);
}
