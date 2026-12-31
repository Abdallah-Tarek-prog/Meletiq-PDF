// The page's side of the natural voice: what is installed, downloading, removing and speaking.

using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace PDFy;

internal sealed partial class MainForm
{
    private readonly NaturalVoice _voice = new(Path.Combine(Program.DataDir, "voice"));
    private CancellationTokenSource? _voiceDownload;
    private long _voiceDone;
    private string? _voiceError;
    /// <summary>Sentences up to this number are no longer wanted: reading stopped or jumped.</summary>
    private int _voiceForgotten;

    /// <summary>Handles the page's voice messages. Returns false for any other message.</summary>
    private bool VoiceMessage(CoreWebView2WebMessageReceivedEventArgs e, string? type, JsonElement message)
    {
        if (type?.StartsWith("voice-", StringComparison.Ordinal) != true) return false;
        if (!e.Source.StartsWith($"https://{Host}/", StringComparison.OrdinalIgnoreCase)) return true;
        switch (type)
        {
            case "voice-state": SendVoiceState(); break;
            case "voice-download": _ = DownloadVoiceAsync(); break;
            case "voice-download-cancel": _voiceDownload?.Cancel(); break;
            case "voice-remove": _ = RemoveVoiceAsync(); break;
            case "voice-forget": _voiceForgotten = Math.Max(_voiceForgotten, message.GetProperty("upTo").GetInt32()); break;
            case "voice-speak":
                _ = SpeakAsync(message.GetProperty("id").GetInt32(),
                    message.GetProperty("tokens").EnumerateArray().Take(NaturalVoice.MaxTokens + 1).Select(t => t.GetInt64()).ToArray(),
                    message.GetProperty("voice").GetString() ?? "", message.GetProperty("speed").GetSingle());
                break;
        }
        return true;
    }

    private void PostVoice(object message)
    {
        if (IsDisposed) return;
        try { _web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(message)); }
        catch (Exception e) { Program.Log("Voice reply: " + e.Message); }
    }

    private void SendVoiceState() => PostVoice(new
    {
        type = "voice-state", installed = _voice.Installed, downloading = _voiceDownload is not null,
        done = _voiceDone, total = NaturalVoice.TotalBytes, error = _voiceError,
    });

    private async Task DownloadVoiceAsync()
    {
        if (_voiceDownload is not null) return;
        using var stop = _voiceDownload = new CancellationTokenSource();
        _voiceDone = 0;
        _voiceError = null;
        SendVoiceState();
        // Shown a few times a second; the download itself reports far more often.
        using var show = new System.Windows.Forms.Timer { Interval = 300 };
        show.Tick += (_, _) => SendVoiceState();
        show.Start();
        try
        {
            await Task.Run(() => _voice.DownloadAsync(n => Interlocked.Exchange(ref _voiceDone, n), stop.Token));
        }
        catch (OperationCanceledException) { _voiceError = "cancelled"; }
        catch (Exception e)
        {
            Program.Log("Voice download: " + e);
            _voiceError = e is HttpRequestException ? "The internet could not be reached." : e.Message;
        }
        _voiceDownload = null;
        SendVoiceState();
    }

    private async Task RemoveVoiceAsync()
    {
        _voiceError = null;
        try { await _voice.RemoveAsync(); }
        catch (Exception e) { Program.Log("Voice removal: " + e); _voiceError = "The voice files are in use. Try again in a moment."; }
        SendVoiceState();
    }

    private async Task SpeakAsync(int id, long[] tokens, string voice, float speed)
    {
        try
        {
            var wav = await _voice.SpeakAsync(tokens, voice, speed, () => id > _voiceForgotten);
            if (wav is not null) PostVoice(new { type = "voice-audio", id, audio = Convert.ToBase64String(wav) });
        }
        catch (Exception e)
        {
            Program.Log("Voice: " + e);
            PostVoice(new { type = "voice-audio", id, error = "The natural voice could not speak: " + e.Message });
        }
    }
}
