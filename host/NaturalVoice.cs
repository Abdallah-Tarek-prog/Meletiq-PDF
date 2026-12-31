// Read aloud's natural voice: Kokoro-82M, a free (Apache 2.0) speech model that runs on this PC.
// Nothing that is read leaves the computer. The page turns text into phoneme numbers (src/speech/g2p.ts);
// this class downloads the voice files once, checks them, and turns the numbers into sound.

using System.Net;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;

namespace PDFy;

internal sealed class NaturalVoice(string folder) : IDisposable
{
    internal const int SampleRate = 24000;
    private const int StyleSize = 256;
    private const int StyleRows = 510;
    /// <summary>The model reads at most 512 numbers at a time, two of which only mark the ends.</summary>
    internal const int MaxTokens = 510;

    // One exact published revision, so the files can never change underneath the checksums below.
    private const string Source = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/";
    private sealed record VoiceFile(string Name, string From, long Size, string Sha256);
    // The 8-bit edition. The 16-bit one overflows on ordinary processors: about one sentence in six came out silent.
    private const string Model = "kokoro.onnx";
    private static readonly VoiceFile[] Files =
    [
        new(Model, "onnx/model_quantized.onnx", 92361116, "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478"),
        new("af_heart.bin", "voices/af_heart.bin", 522240, "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b"),
        new("af_bella.bin", "voices/af_bella.bin", 522240, "f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b"),
        new("af_sarah.bin", "voices/af_sarah.bin", 522240, "4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a"),
        new("am_michael.bin", "voices/am_michael.bin", 522240, "1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1"),
        new("am_fenrir.bin", "voices/am_fenrir.bin", 522240, "c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43"),
        new("am_puck.bin", "voices/am_puck.bin", 522240, "fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0"),
    ];

    internal static long TotalBytes => Files.Sum(f => f.Size);
    internal bool Installed => Files.All(Present);
    private string PathOf(string name) => Path.Combine(folder, name);
    private bool Present(VoiceFile f) => new FileInfo(PathOf(f.Name)) is { Exists: true } info && info.Length == f.Size;

    // ---- Downloading ----

    /// <summary>
    /// Fetches what is missing. A file only gets its real name after its checksum matches, and a
    /// download that was cut off carries on from where it stopped.
    /// </summary>
    internal async Task DownloadAsync(Action<long> progress, CancellationToken stop)
    {
        Directory.CreateDirectory(folder);
        using var client = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("Meletiq-PDF");
        long before = 0;
        foreach (var f in Files)
        {
            if (!Present(f)) await FetchAsync(client, f, got => progress(before + got), stop);
            before += f.Size;
            progress(before);
        }
    }

    private async Task FetchAsync(HttpClient client, VoiceFile f, Action<long> progress, CancellationToken stop)
    {
        var part = PathOf(f.Name) + ".part";
        var have = File.Exists(part) ? new FileInfo(part).Length : 0;
        if (have > f.Size) { File.Delete(part); have = 0; }
        if (have < f.Size)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, Source + f.From);
            if (have > 0) request.Headers.Range = new RangeHeaderValue(have, null);
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, stop);
            response.EnsureSuccessStatusCode();
            if (response.StatusCode != HttpStatusCode.PartialContent) have = 0;
            await using var input = await response.Content.ReadAsStreamAsync(stop);
            await using var output = new FileStream(part, have > 0 ? FileMode.Append : FileMode.Create, FileAccess.Write, FileShare.None);
            var buffer = new byte[128 * 1024];
            while (true)
            {
                // A connection that goes silent must not leave the download waiting for ever.
                using var quiet = CancellationTokenSource.CreateLinkedTokenSource(stop);
                quiet.CancelAfter(TimeSpan.FromSeconds(45));
                int n;
                try { n = await input.ReadAsync(buffer, quiet.Token); }
                catch (OperationCanceledException) when (!stop.IsCancellationRequested) { throw new IOException("The connection stopped answering."); }
                if (n == 0) break;
                have += n;
                if (have > f.Size) throw new InvalidDataException("The voice download is larger than expected.");
                await output.WriteAsync(buffer.AsMemory(0, n), stop);
                progress(have);
            }
        }
        if (have < f.Size) throw new IOException("The connection was lost.");
        string hash;
        await using (var check = File.OpenRead(part)) hash = Convert.ToHexStringLower(await SHA256.HashDataAsync(check, stop));
        if (hash != f.Sha256) { File.Delete(part); throw new InvalidDataException("The voice download was damaged. Try again."); }
        File.Move(part, PathOf(f.Name), true);
    }

    /// <summary>Gives the disk space back. Only the voice's own files are touched.</summary>
    internal async Task RemoveAsync()
    {
        await _gate.WaitAsync();
        try
        {
            Unload();
            foreach (var f in Files)
                foreach (var path in new[] { PathOf(f.Name), PathOf(f.Name) + ".part" })
                    if (File.Exists(path)) File.Delete(path);
            if (Directory.Exists(folder) && !Directory.EnumerateFileSystemEntries(folder).Any()) Directory.Delete(folder);
        }
        finally { _gate.Release(); }
    }

    // ---- Speaking ----

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Dictionary<string, float[]> _styles = [];
    private InferenceSession? _session;
    private System.Threading.Timer? _idle;
    private static bool _engineLoaded;

    /// <summary>One piece of speech as a WAV file, or null if it was no longer wanted when its turn came.</summary>
    internal async Task<byte[]?> SpeakAsync(long[] tokens, string voice, float speed, Func<bool> wanted)
    {
        if (tokens.Length is 0 or > MaxTokens || tokens.Any(t => t is < 0 or > 177)) throw new ArgumentException("That text cannot be spoken.");
        if (!Files.Any(f => f.Name == voice + ".bin")) throw new ArgumentException("That voice does not exist.");
        await _gate.WaitAsync();
        try
        {
            if (!wanted()) return null;
            return await Task.Run(() => Wav(Run(tokens, voice, Math.Clamp(speed, 0.5f, 2f))));
        }
        finally
        {
            // The model holds a few hundred megabytes, so it is let go once reading has stopped for a while.
            _idle ??= new System.Threading.Timer(_ => UnloadWhenFree());
            _idle.Change(TimeSpan.FromMinutes(2), Timeout.InfiniteTimeSpan);
            _gate.Release();
        }
    }

    private float[] Run(long[] tokens, string voice, float speed)
    {
        var session = _session ??= Load();
        if (!_styles.TryGetValue(voice, out var style))
        {
            var bytes = File.ReadAllBytes(PathOf(voice + ".bin"));
            _styles[voice] = style = MemoryMarshal.Cast<byte, float>(bytes).ToArray();
        }
        var ids = new long[tokens.Length + 2];
        tokens.CopyTo(ids, 1);
        // Each voice has one row per text length: how it sounds in short and in long sentences.
        var row = Math.Min(tokens.Length, StyleRows - 1) * StyleSize;
        using var results = session.Run(
        [
            NamedOnnxValue.CreateFromTensor("input_ids", new DenseTensor<long>(ids, [1, ids.Length])),
            NamedOnnxValue.CreateFromTensor("style", new DenseTensor<float>(style.AsMemory(row, StyleSize), [1, StyleSize])),
            NamedOnnxValue.CreateFromTensor("speed", new DenseTensor<float>(new[] { speed }, [1])),
        ]);
        var samples = results.First().AsEnumerable<float>().ToArray();
        // Never pass silence off as a sentence that was read.
        if (samples.Length == 0 || samples.Any(float.IsNaN)) throw new InvalidOperationException("no sound was made for this sentence.");
        return samples;
    }

    private InferenceSession Load()
    {
        if (!_engineLoaded)
        {
            // By full path and first: Windows has an older onnxruntime.dll of its own, which would be found instead.
            NativeLibrary.Load(Path.Combine(AppContext.BaseDirectory, "runtimes", "win-x64", "native", "onnxruntime.dll"));
            _engineLoaded = true;
        }
        using var options = new SessionOptions
        {
            // Half the processors at most, so the pages stay smooth while the next sentence is prepared.
            IntraOpNumThreads = Math.Clamp(Environment.ProcessorCount / 2, 1, 8),
            GraphOptimizationLevel = GraphOptimizationLevel.ORT_ENABLE_ALL,
            LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR,
        };
        options.AddSessionConfigEntry("session.intra_op.allow_spinning", "0");
        return new InferenceSession(PathOf(Model), options);
    }

    private void UnloadWhenFree()
    {
        if (!_gate.Wait(0)) return; // Speaking right now; the timer starts again afterwards.
        try { Unload(); } finally { _gate.Release(); }
    }

    private void Unload()
    {
        _session?.Dispose();
        _session = null;
        _styles.Clear();
    }

    /// <summary>16-bit mono WAV, with the silence at both ends trimmed so the page decides the pauses.</summary>
    internal static byte[] Wav(float[] samples)
    {
        const float quiet = 0.004f;
        int margin = SampleRate / 50, start = 0, end = samples.Length;
        while (start < end && Math.Abs(samples[start]) < quiet) start++;
        while (end > start && Math.Abs(samples[end - 1]) < quiet) end--;
        start = Math.Max(0, start - margin);
        end = Math.Min(samples.Length, end + margin * 3);
        var size = (end - start) * 2;
        using var stream = new MemoryStream(44 + size);
        using var w = new BinaryWriter(stream);
        w.Write("RIFF"u8); w.Write(36 + size); w.Write("WAVEfmt "u8); w.Write(16);
        w.Write((short)1); w.Write((short)1); w.Write(SampleRate); w.Write(SampleRate * 2); w.Write((short)2); w.Write((short)16);
        w.Write("data"u8); w.Write(size);
        for (var i = start; i < end; i++) w.Write((short)Math.Clamp(samples[i] * 32767f, short.MinValue, short.MaxValue));
        w.Flush();
        return stream.ToArray();
    }

    public void Dispose()
    {
        _idle?.Dispose();
        Unload();
    }
}
