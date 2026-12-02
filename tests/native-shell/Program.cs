using System.Runtime.InteropServices;
using PDFy;

internal static class Test
{
    [STAThread]
    static void Main()
    {
        var folder = Path.Combine(Path.GetTempPath(), "pdfy-shell-" + Guid.NewGuid());
        Directory.CreateDirectory(folder);
        try
        {
            ShellIdentity.RepairShortcuts(folder, Path.Combine(folder, "no-pins"));
            var path = Path.Combine(folder, "Meletiq PDF.lnk");
            dynamic script = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")!)!;
            dynamic link = script.CreateShortcut(path);
            Check((string)link.TargetPath == Application.ExecutablePath, "shortcut target");
            Check(((string)link.Description).Contains("meletiq pdf reader"), "search description");
            Check(((string)link.IconLocation).Contains("Meletiq.ico"), "dedicated icon");
            Marshal.FinalReleaseComObject(link); Marshal.FinalReleaseComObject(script);
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application")!)!;
            dynamic dir = shell.NameSpace(folder), item = dir.ParseName("Meletiq PDF.lnk");
            Check((string)item.ExtendedProperty("System.AppUserModel.ID") == ShellIdentity.AppId, "stable app identity");
            var keywords = string.Join(";", ((Array)item.ExtendedProperty("System.Keywords")).Cast<object>());
            Check(keywords.Contains("meletiq") && keywords.Contains("pdf reader"), "search keywords");
            Marshal.FinalReleaseComObject(item); Marshal.FinalReleaseComObject(dir); Marshal.FinalReleaseComObject(shell);
            var written = File.GetLastWriteTimeUtc(path);
            Thread.Sleep(1100);
            ShellIdentity.RepairShortcuts(folder,Path.Combine(folder,"no-pins"));
            Check(File.GetLastWriteTimeUtc(path)==written,"matching shortcut is not rewritten");
            Check(Directory.GetFiles(folder,"*.lnk").Length==1,"shortcut name is unchanged");
            Console.WriteLine("7 passed, 0 failed. Only a disposable shortcut was touched.");
        }
        finally { Directory.Delete(folder, true); }
    }
    static void Check(bool ok, string what) { if (!ok) throw new Exception(what); Console.WriteLine("ok " + what); }
}
