// File handles cross WebView2's normal message bridge. The agent never writes a PDF itself.
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;

namespace PDFy;

internal sealed partial class MainForm
{
    private readonly CancellationTokenSource _agentsStop = new();
    private readonly Dictionary<string, TaskCompletionSource<JsonObject>> _agentReplies = new();
    private bool _agentsEnabled;

    private void StartAgents()
    {
        var service = new AgentService(Program.DataDir, ForwardAgent);
        _ = service.Start(_agentsStop.Token);
        FormClosed += (_, _) => { _agentsStop.Cancel(); ResetAgentRequests(); _agentsStop.Dispose(); };
    }

    private Task<JsonObject> ForwardAgent(JsonObject request)
    {
        var done = new TaskCompletionSource<JsonObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            BeginInvoke(() =>
            {
                try
                {
                    if (!_pageReady || _web.CoreWebView2 is null) throw new InvalidOperationException("Meletiq PDF is still starting or recovering. Try again when a document is visible.");
                    if (!_agentsEnabled) throw new InvalidOperationException("AI agent access is off. Turn it on in Meletiq PDF → Settings → General and help → AI agents.");
                    var tool = request["tool"]?.GetValue<string>() ?? "";
                    if (!AgentMcp.Tools().Any(t => t?["name"]?.ToString() == tool)) throw new InvalidOperationException("Unknown tool: " + tool);
                    var args = request["args"] as JsonObject ?? throw new InvalidOperationException("arguments must be an object.");
                    var handles = new List<object>();
                    if (tool is "pin_file" or "open_document" or "add_image" or "add_video" || (tool is "insert_excalidraw" or "add_figures" or "add_lesson" or "update_lesson") && args.ContainsKey("path"))
                    {
                        var path = args["path"]?.GetValue<string>() ?? "";
                        if (!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\") || path.StartsWith("//")) throw new InvalidOperationException("Use a full local disk path, not a network path.");
                        path = Path.GetFullPath(path);
                        var info = new FileInfo(path);
                        if (!info.Exists) throw new FileNotFoundException("File not found: " + path);
                        if (tool == "open_document" && !Path.GetExtension(path).Equals(".pdf", StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("open_document accepts PDF files only.");
                        if (tool == "add_image" && (info.Length > 20 * 1024 * 1024 ||
                            Path.GetExtension(path).ToLowerInvariant() is not (".png" or ".jpg" or ".jpeg")))
                            throw new InvalidOperationException("Use a PNG or JPEG up to 20 MB.");
                        if (tool == "insert_excalidraw" && (info.Length > 20 * 1024 * 1024 || !Path.GetExtension(path).Equals(".excalidraw", StringComparison.OrdinalIgnoreCase)))
                            throw new InvalidOperationException("Use an .excalidraw file up to 20 MB.");
                        if (tool == "add_figures" && (info.Length > 20 * 1024 * 1024 || !Path.GetExtension(path).Equals(".excalidrawlib", StringComparison.OrdinalIgnoreCase)))
                            throw new InvalidOperationException("Use an .excalidrawlib file up to 20 MB.");
                        if (tool is "add_lesson" or "update_lesson" && (info.Length > 20 * 1024 * 1024 || !path.EndsWith(".lesson.json", StringComparison.OrdinalIgnoreCase)))
                            throw new InvalidOperationException("Use a .lesson.json file up to 20 MB.");
                        if (tool == "add_video" && (info.Length > 100 * 1024 * 1024 ||
                            Path.GetExtension(path).ToLowerInvariant() is not (".mp4" or ".m4v" or ".mov" or ".webm")))
                            throw new InvalidOperationException("Use an MP4, MOV or WebM video up to 100 MB.");
                        if (tool == "pin_file" && info.Length > 50 * 1024 * 1024) throw new InvalidOperationException("Pinned files are limited to 50 MB per call.");
                        handles.Add((_env ?? throw new InvalidOperationException("The engine is not ready.")).CreateWebFileSystemFileHandle(path,
                            tool == "open_document" ? CoreWebView2FileSystemHandlePermission.ReadWrite : CoreWebView2FileSystemHandlePermission.ReadOnly));
                        if (tool == "open_document") RememberKnownFile(path);
                    }
                    string id = Guid.NewGuid().ToString("N");
                    _agentReplies[id] = done;
                    var message = new JsonObject { ["type"] = "agent-request", ["id"] = id, ["tool"] = tool, ["args"] = args.DeepClone(), ["client"] = request["client"]?.DeepClone() };
                    try
                    {
                        if (handles.Count == 0) _web.CoreWebView2.PostWebMessageAsJson(message.ToJsonString());
                        else _web.CoreWebView2.PostWebMessageAsJson(message.ToJsonString(), handles);
                    }
                    catch { _agentReplies.Remove(id); throw; }
                }
                catch (Exception e) { done.TrySetResult(AgentService.Failure(e.Message)); }
            });
        }
        catch (Exception e) { done.TrySetResult(AgentService.Failure(e.Message)); }
        return done.Task;
    }

    private void AgentMessage(CoreWebView2WebMessageReceivedEventArgs e, JsonElement message)
    {
        if (!e.Source.StartsWith($"https://{Host}/", StringComparison.OrdinalIgnoreCase)) return;
        if (message.GetProperty("type").GetString() == "agent-settings") 
        {
            _agentsEnabled = message.GetProperty("enabled").GetBoolean();
            // Settings shows the line that connects an agent to this copy of the app.
            _web.CoreWebView2?.PostWebMessageAsJson(new JsonObject { ["type"] = "agent-info", ["exe"] = Application.ExecutablePath }.ToJsonString());
        }
        else if (message.TryGetProperty("id", out var id) && _agentReplies.Remove(id.GetString() ?? "", out var done))
            done.TrySetResult(JsonNode.Parse(message.GetRawText())!.AsObject());
    }

    private void ResetAgentRequests()
    {
        _agentsEnabled = false;
        foreach (var done in _agentReplies.Values) done.TrySetResult(AgentService.Failure("The app closed or its engine restarted. The call may have applied; inspect the document before retrying."));
        _agentReplies.Clear();
    }
}
