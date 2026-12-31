using System.Runtime.InteropServices;

namespace PDFy;

internal static class ShellIdentity
{
    internal const string AppId = "Meletiq.PDF";
    internal static string IconPath => Path.Combine(AppContext.BaseDirectory, "Meletiq.ico");
    private static readonly Guid PropertySet = new("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");

    internal static void SetProcess() => Marshal.ThrowExceptionForHR(SetCurrentProcessExplicitAppUserModelID(AppId));

    // Update this app's links only. A separate ICO path avoids Explorer's old executable-icon cache.
    internal static void RepairShortcuts(string? programsFolder = null, string? pinnedFolder = null)
    {
        if (!File.Exists(IconPath)) return;
        var exe = Application.ExecutablePath;
        var legacyExe = Path.Combine(AppContext.BaseDirectory, UpdatePackage.LegacyExecutableName);
        var programs = programsFolder ?? Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        var pinned = pinnedFolder ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar");
        var links = new List<string> { Path.Combine(programs, "Meletiq PDF.lnk") };
        if (Directory.Exists(pinned)) links.AddRange(Directory.GetFiles(pinned, "*.lnk"));
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")!)!;
        dynamic explorer = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application")!)!;
        bool anyChanged = false;
        try
        {
            foreach (var path in links)
            {
                bool changed = false;
                dynamic link = shell.CreateShortcut(path);
                try
                {
                    if (File.Exists(path) && !string.Equals((string)link.TargetPath, exe, StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals((string)link.TargetPath, legacyExe, StringComparison.OrdinalIgnoreCase)) continue;
                    const string description = "Meletiq PDF - meletiq pdf reader, PDF editor, annotations and study workspace";
                    if (!File.Exists(path) || (string)link.TargetPath != exe || (string)link.WorkingDirectory != AppContext.BaseDirectory ||
                        (string)link.Description != description || !string.Equals((string)link.IconLocation, IconPath + ",0", StringComparison.OrdinalIgnoreCase))
                    {
                        link.TargetPath = exe; link.WorkingDirectory = AppContext.BaseDirectory;
                        link.Description = description; link.IconLocation = IconPath + ",0"; link.Save(); changed = true;
                    }
                }
                finally { Marshal.FinalReleaseComObject(link); }
                try
                {
                    dynamic folder = explorer.NameSpace(Path.GetDirectoryName(path));
                    dynamic item = folder.ParseName(Path.GetFileName(path));
                    bool appDiffers, wordsDiffer;
                    string[] words = ["meletiq", "meletiq pdf", "pdf", "pdf reader", "pdf editor", "annotations", "study"];
                    try
                    {
                        appDiffers = (string?)item.ExtendedProperty("System.AppUserModel.ID") != AppId;
                        var oldWords = item.ExtendedProperty("System.Keywords") as Array;
                        wordsDiffer = oldWords == null || !oldWords.Cast<object>().Select(Convert.ToString).SequenceEqual(words);
                    }
                    finally { Marshal.FinalReleaseComObject(item); Marshal.FinalReleaseComObject(folder); }
                    if (appDiffers || wordsDiffer)
                    {
                        var iid = typeof(IPropertyStore).GUID;
                        Marshal.ThrowExceptionForHR(SHGetPropertyStoreFromParsingName(path, IntPtr.Zero, 2, ref iid, out var store));
                        try
                        {
                            // Failure of optional keywords must not prevent identity repair or later pins.
                            if (appDiffers) try { Set(store, 5, AppId); store.Commit(); changed = true; } catch (COMException) { }
                            if (wordsDiffer) try { SetKeywords(store, words); store.Commit(); changed = true; } catch (COMException) { }
                        }
                        finally { Marshal.FinalReleaseComObject(store); }
                    }
                }
                catch (COMException) { /* An inaccessible pin is left alone. */ }
                if (!changed) continue;
                anyChanged = true;
                var name = Marshal.StringToCoTaskMemUni(path);
                try { SHChangeNotify(0x2000, 5, name, IntPtr.Zero); }
                finally { Marshal.FreeCoTaskMem(name); }
            }
        }
        finally { Marshal.FinalReleaseComObject(explorer); Marshal.FinalReleaseComObject(shell); }
        if (anyChanged) SHChangeNotify(0x08000000, 0x1000, IntPtr.Zero, IntPtr.Zero);
    }

    private static void Set(IPropertyStore store, uint id, string text)
    {
        var key = new PropertyKey { Format = PropertySet, Id = id };
        var value = new PropVariant { Type = 31, Pointer = Marshal.StringToCoTaskMemUni(text) };
        try { store.SetValue(ref key, ref value); }
        finally { Marshal.FreeCoTaskMem(value.Pointer); }
    }

    private static void SetKeywords(IPropertyStore store, string[] words)
    {
        var key = new PropertyKey { Format = new Guid("F29F85E0-4FF9-1068-AB91-08002B27B3D9"), Id = 5 };
        var strings = words.Select(Marshal.StringToCoTaskMemUni).ToArray();
        var items = Marshal.AllocCoTaskMem(IntPtr.Size * strings.Length);
        try
        {
            Marshal.Copy(strings, 0, items, strings.Length);
            var value = new PropVariant { Type = 0x101f, Count = (uint)strings.Length, Items64 = IntPtr.Size == 8 ? items : IntPtr.Zero, Items32 = IntPtr.Size == 4 ? items.ToInt32() : 0 }; // VT_VECTOR | VT_LPWSTR
            store.SetValue(ref key, ref value);
        }
        finally { foreach (var text in strings) Marshal.FreeCoTaskMem(text); Marshal.FreeCoTaskMem(items); }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropertyKey { public Guid Format; public uint Id; }
    [StructLayout(LayoutKind.Explicit, Size = 24)]
    private struct PropVariant { [FieldOffset(0)] public ushort Type; [FieldOffset(8)] public IntPtr Pointer; [FieldOffset(8)] public uint Count; [FieldOffset(12)] public int Items32; [FieldOffset(16)] public IntPtr Items64; }
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        void GetCount(out uint count);
        void GetAt(uint index, out PropertyKey key);
        void GetValue(ref PropertyKey key, out PropVariant value);
        void SetValue(ref PropertyKey key, ref PropVariant value);
        void Commit();
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHGetPropertyStoreFromParsingName(string path, IntPtr bind, uint flags, ref Guid iid, out IPropertyStore store);
    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(uint eventId, uint flags, IntPtr first, IntPtr second);
}
