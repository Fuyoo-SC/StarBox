using System.Text.Json;
using System.Text.Json.Nodes;
using static StarBoxCore.RuntimeFiles;

namespace StarBoxCore;

// The session lives in the user's profile. Neither the application folder nor a portable backup
// receives the browser's LevelDB, the trust ledger, pairing tokens or the voice provider's key.
internal static class UpdatePreferences
{
    static readonly string[] BrowserKeys =
    [
        "scmfd.cockpit.v1", "scmfd.voice.v1", "starbox.atlas.v1", "sb_tutorial_v1",
        "sb_macro_warn_ack", "starbox.bridgeOrigin.v2", "update_skip_version"
    ];
    static readonly string[] VoiceKeys =
    [
        "starbox_voice_schema", "tts", "alert_thresholds", "starvoice", "offline_fallback",
        "alerts_defaults_v3", "hf_defaults_v2"
    ];
    static readonly string[] RadioKeys =
    [
        "schema", "mode", "micOn", "speakerOn", "micVolume", "speakerVolume", "micDevice",
        "speakerDevice", "micDeviceLabel", "speakerDeviceLabel", "strategy", "remembered", "rememberedPhone", "pttKey"
    ];
    static readonly string[] IdentityKeys = ["alias", "relay", "shareIncome", "squadVoiceAlerts"];
    static readonly string[] PanelFiles = ["close-policy.txt"];
    static readonly string[] BridgeFiles =
    [
        "bridge-close-policy.txt", @"state-v2\squad\voice\config.json", @"state-v2\squad\voice\config.json.last-good",
        @"state-v2\squad\.squad-radio.json", @"state-v2\squad\.squad-identity.json"
    ];
    const int MaxBytes = 12 * 1024 * 1024;
    static string Backup(string home, string id) => Path.Combine(home, "update-settings", id);
    static string Pending => Path.Combine(Home, "restore-panel.json");
    internal static string CaptureScript =>
        "(()=>{if(location.origin!=='https://starbox.local'||window!==top)return null;" +
        "return Object.fromEntries(" + JsonSerializer.Serialize(BrowserKeys) + ".map(k=>[k,localStorage.getItem(k)]));})()";

    static string PanelValues(string json)
    {
        if (json.Length > MaxBytes) throw new InvalidDataException("面板设置过大，请检查本机存储");
        var values = JsonSerializer.Deserialize<Dictionary<string, string?>>(json);
        if (values == null || values.Count != BrowserKeys.Length || !BrowserKeys.All(values.ContainsKey))
            throw new InvalidDataException("未能读取星盒设置，已停止升级");
        return JsonSerializer.Serialize(values);
    }

    internal static void CapturePanel(string id, string json) =>
        WriteAtomic(Path.Combine(Backup(Home, id), "panel.json"), PanelValues(json));

    internal static string? PendingRestore()
    {
        if (!File.Exists(Pending)) return null;
        string json = PanelValues(File.ReadAllText(Pending));
        // Restore before the cockpit reads its settings. Limit the operation to the top-level
        // virtual host and acknowledge it only after reading each value back.
        return "(()=>{if(location.origin!=='https://starbox.local'||window!==top)return;" +
            "try{for(const [key,value] of Object.entries(" + json + ")){" +
            "if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);" +
            "if(localStorage.getItem(key)!==value)throw Error();}" +
            "window.chrome.webview.postMessage('settings-restored');}" +
            "catch{window.chrome.webview.postMessage('settings-failed');}})();";
    }

    internal static void ConfirmPanelRestore()
    {
        File.Delete(Pending);
        ProbeEvent("settings-restored");
    }

    static string[]? Keys(string relative) => Path.GetFileName(relative) switch
    {
        "config.json" or "config.json.last-good" => VoiceKeys,
        ".squad-radio.json" => RadioKeys,
        ".squad-identity.json" => IdentityKeys,
        _ => null
    };

    static string? ReadSetting(string path)
    {
        var file = new FileInfo(path);
        if (!file.Exists) return null;
        if ((file.Attributes & FileAttributes.ReparsePoint) != 0 || file.Length > MaxBytes)
            throw new InvalidDataException("配置文件大小或路径异常");
        return File.ReadAllText(path);
    }

    static JsonObject Parse(string raw)
    {
        try { return JsonNode.Parse(raw)!.AsObject(); }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException or NullReferenceException)
        {
            throw new InvalidDataException("设置文件已损坏，请先修复设置再升级", ex);
        }
    }

    internal static void Save(string home, string id, bool bridge)
    {
        var session = Backup(home, id);
        foreach (var relative in bridge ? BridgeFiles : PanelFiles)
        {
            var content = ReadSetting(Path.Combine(home, relative));
            if (content == null) continue;
            if (Keys(relative) is { } allowed)
            {
                var original = Parse(content);
                var copy = new JsonObject();
                foreach (var key in allowed)
                    if (original.ContainsKey(key)) copy[key] = original[key]?.DeepClone();
                content = copy.ToJsonString();
            }
            WriteAtomic(Path.Combine(session, relative), content);
        }
        ProbeEvent("settings-saved", new { bridge });
    }

    internal static void Restore(string home, string id, bool bridge)
    {
        var session = Backup(home, id);
        foreach (var relative in bridge ? BridgeFiles : PanelFiles)
        {
            string path = Path.Combine(home, relative);
            var saved = ReadSetting(Path.Combine(session, relative));
            if (saved == null) continue;
            var current = ReadSetting(path);
            if (Keys(relative) is { } allowed)
            {
                var copy = Parse(saved);
                // Preserve the current identity and private fields, including any changes since backup.
                var live = current == null ? new JsonObject() : Parse(current);
                if (allowed.All(k => live.ContainsKey(k) == copy.ContainsKey(k) && JsonNode.DeepEquals(live[k], copy[k]))) continue;
                foreach (string key in allowed)
                {
                    if (copy.ContainsKey(key)) live[key] = copy[key]?.DeepClone();
                    else live.Remove(key);
                }
                saved = live.ToJsonString();
            }
            if (current != saved) WriteAtomic(path, saved);
        }
        if (!bridge && ReadSetting(Path.Combine(session, "panel.json")) is { } panel)
            WriteAtomic(Path.Combine(home, "restore-panel.json"), PanelValues(panel));
        ProbeEvent("settings-recovered", new { bridge });
    }

    internal static void Discard(string home, string id, bool bridge)
    {
        var folder = Backup(home, id);
        foreach (var file in bridge ? BridgeFiles : PanelFiles.Append("panel.json"))
        {
            try { File.Delete(Path.Combine(folder, file)); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
