// The error log: logs\meletiq.log beside the installed program (%LOCALAPPDATA%\MeletiqPDF\logs), outside the
// folder that updates replace. It records every kind of failure: errors in the window, errors in the page and its
// background workers, engine crashes with the memory in use at the time, a window that stops responding, starts
// that fail, and sessions that ended without closing normally. Nothing is kept in memory; each line goes straight
// to disk. Disk use stays under about 4 MB (current + one older file), and the engine's own crash dumps are kept
// to the newest few.

using System.Diagnostics;
using System.Diagnostics.Eventing.Reader;
using System.Runtime.InteropServices;

namespace PDFy;

internal static class CrashLog
{
    private const long MaxLogBytes = 2 * 1024 * 1024;
    private const int KeepDumps = 4;
    private static readonly object Gate = new();
    private static readonly Mutex Turn = new(false, @"Local\MeletiqPDF-log");

    internal static readonly string LogDir = FindLogDir();
    private static string LogPath => Path.Combine(LogDir, "meletiq.log");
    private static string OldLogPath => Path.Combine(LogDir, "meletiq.old.log");

    /// <summary>Beside the program. A test copy logs to its own data folder, and so does a program folder that cannot be written.</summary>
    private static string FindLogDir()
    {
        if (Environment.GetEnvironmentVariable("PDFY_DEV") == "1") return Program.DataDir;
        try
        {
            var here = new DirectoryInfo(AppContext.BaseDirectory);
            // The installer keeps the program in "current" and swaps that folder on every update.
            var root = here.Name.Equals("current", StringComparison.OrdinalIgnoreCase) && here.Parent is { } up ? up : here;
            var dir = Directory.CreateDirectory(Path.Combine(root.FullName, "logs")).FullName;
            var probe = Path.Combine(dir, $"{Environment.ProcessId}.tmp");
            File.WriteAllText(probe, "");
            File.Delete(probe);
            // What was logged before 2026-12-30 comes along, once. Another copy starting at the same moment may do it first.
            var before = Path.Combine(Program.DataDir, "pdfy.log");
            try { if (File.Exists(before) && !File.Exists(Path.Combine(dir, "meletiq.log"))) File.Copy(before, Path.Combine(dir, "meletiq.log")); }
            catch (IOException) { }
            return dir;
        }
        catch { return Program.DataDir; }
    }
    private static string MarkerPath => Path.Combine(Program.DataDir, "session.open");

    public static void Write(string message)
    {
        lock (Gate)
        {
            // The agent connector is a second copy of this program and may be writing too, so they take turns.
            var mine = false;
            try
            {
                try { mine = Turn.WaitOne(1000); } catch (AbandonedMutexException) { mine = true; }
                Directory.CreateDirectory(LogDir);
                // When full, the log moves aside instead of being wiped, so the lines just before a crash survive.
                var info = new FileInfo(LogPath);
                if (info.Exists && info.Length > MaxLogBytes) File.Move(LogPath, OldLogPath, overwrite: true);
                var line = System.Text.Encoding.UTF8.GetBytes($"{DateTime.Now:s} {message}{Environment.NewLine}");
                using (var file = new FileStream(LogPath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite)) file.Write(line);
            }
            catch
            {
                // Logging must never be the thing that fails.
            }
            finally { if (mine) Turn.ReleaseMutex(); }
        }
    }

    /// <summary>Called once at start: notes the session, and reports if the last one ended badly.</summary>
    public static void SessionStarted()
    {
        try
        {
            var version = typeof(CrashLog).Assembly.GetName().Version;
            string? lastStart = File.Exists(MarkerPath) ? File.ReadAllText(MarkerPath).Trim() : null;
            File.WriteAllText(MarkerPath, DateTime.Now.ToString("s"));
            Write($"Started PDFy {version}, Windows {Environment.OSVersion.Version}, {SystemMemory()}");
            if (lastStart is not null)
            {
                Write($"The last session (started {lastStart}) ended without closing normally: a crash, or Windows ended it.");
                var since = DateTime.TryParse(lastStart, out var t) ? t : DateTime.Now.AddDays(-1);
                // Windows keeps a note of hard crashes that PDFy itself cannot catch. Read it off the UI thread.
                new Thread(() => ReportWindowsCrashNotes(since)) { IsBackground = true, Priority = ThreadPriority.BelowNormal }.Start();
            }
            new Thread(PruneDumps) { IsBackground = true, Priority = ThreadPriority.BelowNormal }.Start();
        }
        catch (Exception e)
        {
            Write("Session start note: " + e.Message);
        }
    }

    /// <summary>
    /// Notes when the window stops answering, and when it comes back. Counted in rounds of about a second rather
    /// than by the clock, so a computer that was asleep does not look like a frozen window.
    /// </summary>
    public static void WatchWindow(Control window)
    {
        var answered = 0;
        var watcher = new Thread(() =>
        {
            var waiting = 0;
            while (!window.IsDisposed)
            {
                Interlocked.Exchange(ref answered, 0);
                try { window.BeginInvoke(() => Interlocked.Exchange(ref answered, 1)); } catch { return; }
                do
                {
                    Thread.Sleep(1000);
                    if (Volatile.Read(ref answered) == 1) break;
                    if (++waiting == 8) Write($"The window has not responded for 8 seconds. {SystemMemory()}");
                } while (!window.IsDisposed);
                if (waiting >= 8) Write($"The window responds again after about {waiting} seconds.");
                waiting = 0;
                Thread.Sleep(2000);
            }
        }) { IsBackground = true, Priority = ThreadPriority.BelowNormal, Name = "Window watch" };
        watcher.Start();
    }

    public static void SessionEnded()
    {
        Write("Closed normally.");
        try { File.Delete(MarkerPath); } catch { /* Next start just reports one false alarm. */ }
    }

    /// <summary>What an engine exit code means, in plain words.</summary>
    public static string Explain(int code) => unchecked((uint)code) switch
    {
        0x80000003 => "the engine stopped itself on an internal check (a bug or a limit it hit, sometimes memory)",
        0xE0000008 or 0xC0000017 or 0x8007000E => "out of memory",
        0xC0000005 => "access violation (a bug in the engine or a plug-in)",
        0xC0000409 => "fail-fast stop (the engine detected corrupted state)",
        0xC00000FD => "stack overflow (very deep recursion, often a malformed file)",
        0xC0000374 => "memory corruption detected",
        0x1 or 0x0 => "normal exit code",
        _ => "unknown code",
    };

    /// <summary>Free and total memory on the computer, for every crash line.</summary>
    public static string SystemMemory()
    {
        var m = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
        if (!GlobalMemoryStatusEx(ref m)) return "memory unknown";
        return $"computer memory {m.AvailPhys / 1048576:N0} MB free of {m.TotalPhys / 1048576:N0} MB";
    }

    /// <summary>Percent of the computer's memory still free, or -1 if unknown.</summary>
    public static int FreeMemoryPercent()
    {
        var m = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
        return GlobalMemoryStatusEx(ref m) ? 100 - (int)m.MemoryLoad : -1;
    }

    /// <summary>The newest engine crash dump, so a log line can point at it.</summary>
    public static string? NewestDump()
    {
        try
        {
            var dir = new DirectoryInfo(Path.Combine(Program.DataDir, "engine", "EBWebView", "Crashpad", "reports"));
            if (!dir.Exists) return null;
            return dir.GetFiles("*.dmp").OrderByDescending(f => f.LastWriteTimeUtc).FirstOrDefault()?.Name;
        }
        catch { return null; }
    }

    // Each engine crash leaves a dump of about 6.5 MB, and the engine never removes them.
    private static void PruneDumps()
    {
        try
        {
            var dir = new DirectoryInfo(Path.Combine(Program.DataDir, "engine", "EBWebView", "Crashpad", "reports"));
            if (!dir.Exists) return;
            foreach (var old in dir.GetFiles("*.dmp").OrderByDescending(f => f.LastWriteTimeUtc).Skip(KeepDumps))
            {
                try { old.Delete(); } catch { /* In use; next start. */ }
            }
        }
        catch (Exception e)
        {
            Write("Dump cleanup: " + e.Message);
        }
    }

    private static void ReportWindowsCrashNotes(DateTime since)
    {
        try
        {
            var ms = Math.Max(0, (long)(DateTime.Now - since).TotalMilliseconds) + 60_000;
            // "Application Error" (1000) and ".NET Runtime" (1026) are Windows' own notes of a hard crash.
            var query = new EventLogQuery("Application", PathType.LogName,
                $"*[System[(EventID=1000 or EventID=1026) and TimeCreated[timediff(@SystemTime) <= {ms}]]]");
            using var reader = new EventLogReader(query);
            var found = 0;
            for (var record = reader.ReadEvent(); record is not null && found < 5; record = reader.ReadEvent())
            {
                using (record)
                {
                    var text = record.FormatDescription() ?? "";
                    if (!text.Contains(UpdatePackage.ExecutableName, StringComparison.OrdinalIgnoreCase) &&
                        !text.Contains(UpdatePackage.LegacyExecutableName, StringComparison.OrdinalIgnoreCase)) continue;
                    found++;
                    var brief = string.Join(" | ", text.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0).Take(8));
                    Write($"Windows crash note ({record.TimeCreated:s}): {Trim(brief, 1500)}");
                }
            }
            if (found == 0) Write("Windows has no crash note for PDFy in that time, so it was probably ended by Windows, a shutdown, or Task Manager.");
        }
        catch (Exception e)
        {
            Write("Could not read Windows' crash notes: " + e.Message);
        }
    }

    public static string Trim(string text, int max) => text.Length <= max ? text : text[..max] + "…";

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatus
    {
        public uint Length, MemoryLoad;
        public ulong TotalPhys, AvailPhys, TotalPageFile, AvailPageFile, TotalVirtual, AvailVirtual, AvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);

    /// <summary>Memory used by PDFy itself plus its engine processes, in MB.</summary>
    public static long ProcessMemoryMb(IEnumerable<int> engineProcessIds)
    {
        long bytes = 0;
        using (var self = Process.GetCurrentProcess()) bytes += self.PrivateMemorySize64;
        foreach (var id in engineProcessIds)
        {
            try { using var p = Process.GetProcessById(id); bytes += p.PrivateMemorySize64; }
            catch { /* Already gone. */ }
        }
        return bytes / 1048576;
    }
}
