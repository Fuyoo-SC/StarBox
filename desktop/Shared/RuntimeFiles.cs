using System.Diagnostics;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
namespace StarBoxCore;

internal static class RuntimeFiles
{
    internal const string Version = "17.0.6-Alpha1260101_1";
    internal const int Build = 90;
    internal const string MinimumCompatibleVersion = "17.0.6-Alpha1261227_8";
    internal const int MinimumCompatibleBuild = 65;
    // 自定义语音构建（17.0.6-Alpha1261231_4）：官方 web-manifest.json 仍由官方私钥
    // 签名为构建 83，本项目无法重新签名，因此 VerifyEmbedded 仅校验网页清单的结构、
    // 版本不高于程序版本以及所有网页文件的大小与 SHA-256，跳过 RSA 签名与版本相等检查。
    // version.json 仍必须与程序 Version/Build 完全一致（见下方 CheckBuild）。
    internal static readonly bool CustomVoiceBuild = true;
    internal static readonly bool Bridge = Assembly.GetEntryAssembly()!.GetName().Name == "StarBridge";
    internal static string Product => Bridge ? "StarBridge" : "StarBox";
    internal static string Asset => Product + ".exe";
    internal static bool Isolated => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("STARBOX_PROFILE_HOME"));
    internal static string Profile => Path.GetFullPath(Isolated ? Environment.GetEnvironmentVariable("STARBOX_PROFILE_HOME")! :
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
    internal static string Home => Path.Combine(Profile, Bridge ? "StarBox" : "StarBoxDesktop");
    internal static string State => Path.Combine(Home, "state-v2");
    internal static int Port => Isolated && int.TryParse(Environment.GetEnvironmentVariable("SB_TEST_PORT"),out int port) && port is >=1024 and <=65535 ? port : 8787;
    internal static string Url => "http://127.0.0.1:" + Port;
    internal static bool Probe => Isolated && Environment.GetEnvironmentVariable("STARBOX_PROBE") == "1";
    internal static string Instance => Isolated ? "-" + GetHash(Encoding.UTF8.GetBytes(Profile))[..12] : "";
    internal static string GetHash(byte[] value) => Convert.ToHexString(SHA256.HashData(value)).ToLowerInvariant();
    internal static string Sha(string path)
    {
        using var f = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(f)).ToLowerInvariant();
    }
    internal static void WriteAtomic(string file, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        string tmp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        bool created = false;
        try
        {
            using (var output = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                output.Write(Encoding.UTF8.GetBytes(text));
                output.Flush(true);
            }
            File.Move(tmp, file, true);
        }
        finally
        {
            if (created) try { File.Delete(tmp); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
    }
    internal static void ProbeEvent(string kind, object? info = null)
    {
        if (!Probe) return;
        try
        {
            // An operating system exception can contain an absolute path. Keep test logs portable.
            if (info is string message && (message.Contains(":\\") || message.Contains(@"\\") ||
                message.Contains(Profile, StringComparison.OrdinalIgnoreCase))) info = "本机文件或目录访问失败";
            Directory.CreateDirectory(Home);
            File.AppendAllText(Path.Combine(Home, "probe.jsonl"),
                JsonSerializer.Serialize(new {utc=DateTimeOffset.UtcNow,version=Version,build=Build,product=Product,pid=Environment.ProcessId,kind,info}) + "\n");
        }
        catch { }
    }
    static bool Busy(Exception e) => e is UnauthorizedAccessException ||
        e is IOException && (e.HResult & 0xffff) is 5 or 32 or 33;
    internal static void CommitDirectory(string source, string target)
    {
        // On Windows a short-lived reader can prevent renaming the completed directory.
        // Retry only the same atomic, same-parent move. Never merge, replace, or change ACLs.
        if (!string.Equals(Path.GetDirectoryName(Path.GetFullPath(source)), Path.GetDirectoryName(Path.GetFullPath(target)),
            StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("内置资源目录不匹配。");
        int[] delays = [60, 100, 160, 250, 400, 600, 800, 1000, 1200];
        for (int retry = 0; ; retry++)
        {
            try
            {
                Directory.Move(source, target);
                if (retry != 0) ProbeEvent("cache-move-recovered", new { retries = retry });
                return;
            }
            catch (Exception ex) when (Busy(ex))
            {
                int code = ex.HResult & 0xffff;
                if (retry == delays.Length || !Directory.Exists(source) || Path.Exists(target))
                {
                    ProbeEvent("cache-move-blocked", new { retries = retry, code });
                    throw new InvalidDataException("内置资源目录被占用或无写入权限。请关闭占用该目录的程序，检查数据目录权限后重启。", ex);
                }
                if (retry == 0) ProbeEvent("cache-move-retry", new { code });
                Thread.Sleep(delays[retry]);
            }
        }
    }
    internal static (string root,string stamp) Prepare()
    {
        var elapsed = Stopwatch.StartNew();
        ProbeEvent("cache-opening");
        var assembly = Assembly.GetEntryAssembly()!;
        using var source = assembly.GetManifestResourceStream(Bridge ? "runtime.zip" : "StarBoxDesktop.web.zip")
            ?? throw new FileNotFoundException("缺少程序内置资源，请重新获取完整安装包");
        string stamp = Convert.ToHexString(SHA256.HashData(source)).ToLowerInvariant();
        source.Position = 0;
        var parent = Path.Combine(Home, Bridge ? "runtimes" : "panels");
        Directory.CreateDirectory(parent);
        string root = Path.Combine(parent, stamp);
        using var archive = new ZipArchive(source, ZipArchiveMode.Read);
        using var mutex = new Mutex(false, @"Local\StarBox.Extract." + stamp[..24] + Instance);
        try { if (!mutex.WaitOne(TimeSpan.FromMinutes(3))) throw new IOException("其它窗口正在整理资源，请稍后重试"); }
        catch (AbandonedMutexException) { }
        try
        {
            var entries = new Dictionary<string,ZipArchiveEntry>(StringComparer.OrdinalIgnoreCase);
            foreach (var e in archive.Entries)
            {
                if (e.FullName.EndsWith('/')) continue;
                var rel=e.FullName.Replace('/', Path.DirectorySeparatorChar);
                if (Path.IsPathRooted(rel)||rel.Contains(':')||rel.Split(Path.DirectorySeparatorChar).Any(s=>s is "." or ".." or "")||!entries.TryAdd(rel,e))
                    throw new InvalidDataException("内置文件路径重复或无效");
            }
            var required=Bridge ? new[]{@"app\server.js",@"app\squad-api.js",@"app\public\index.html",@"app\node_modules\@grpc\grpc-js\build\src\index.js",
                @"app\release-public.pem",@"node\node.exe",@"voice\starvoice_worker.py",@"voice\runtime\python\python.exe",
                "version.json","StarBox.apk","starbox-update.json","starbox-update.json.sig"}
                : new[]{"index.html","locations.json","cockpit-data.js","lang.js","bridge-client.js","cockpit.js","fleet.js","atlas.js","sw.js"};
            foreach (var file in required)
            {
                if (entries.ContainsKey(file)) continue;
                var name = file == @"node\node.exe" ? "内置 Node.js" : "组件 " + file;
                throw new InvalidDataException("缺少" + name + "，请重新获取完整签名包。");
            }
            VerifyEmbedded(entries);
            ProbeEvent("cache-embedded-verified", new { count = entries.Count, ms = elapsed.ElapsedMilliseconds });
            if (Directory.Exists(root))
            {
                ProbeEvent("cache-verifying",new { count = entries.Count, ms = elapsed.ElapsedMilliseconds });
                if (Matches(root,entries))
                {
                    ProbeEvent("cache-verified",new { count = entries.Count, ms = elapsed.ElapsedMilliseconds });
                    return (root,stamp);
                }
                // Retain a damaged cache for inspection rather than mixing old and new files.
                CommitDirectory(root,root+".invalid-"+Guid.NewGuid().ToString("N"));
                ProbeEvent("cache-repaired",stamp);
            }
            var stage=Path.Combine(parent,".extract-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(stage);
            ProbeEvent("cache-extracting",new { count = entries.Count, ms = elapsed.ElapsedMilliseconds });
            try
            {
                foreach (var (relative,entry) in entries)
                {
                    var file=Path.Combine(stage,relative);
                    Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                    using var input=entry.Open();
                    using var output=new FileStream(file,FileMode.CreateNew,FileAccess.Write,FileShare.None);
                    input.CopyTo(output);
                    if(output.Length!=entry.Length)throw new InvalidDataException("资源解压不完整");
                }
                ProbeEvent("cache-committing",new { count = entries.Count, ms = elapsed.ElapsedMilliseconds });
                CommitDirectory(stage,root);
                ProbeEvent("cache-extracted",new { count = entries.Count, ms = elapsed.ElapsedMilliseconds });
            }
            catch
            {
                try { Directory.Delete(stage,true); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    ProbeEvent("cache-cleanup-pending",new { code=ex.HResult });
                }
                throw;
            }
            return (root,stamp);
        }
        finally { mutex.ReleaseMutex(); }
    }
    static void VerifyEmbedded(Dictionary<string, ZipArchiveEntry> entries)
    {
        string prefix = Bridge ? @"app\public\" : "";
        byte[] ReadEntry(string path)
        {
            if (!entries.TryGetValue(path, out var entry) || entry.Length is < 1 or > 512000)
                throw new InvalidDataException("内置版本资料不完整");
            using var input = entry.Open();
            using var bytes = new MemoryStream();
            input.CopyTo(bytes);
            return bytes.ToArray();
        }
        void CheckBuild(JsonElement root)
        {
            if (root.GetProperty("version").GetString() != Version || root.GetProperty("build").GetInt32() != Build ||
                root.GetProperty("channel").GetString() != "test" || root.GetProperty("protocol").GetInt32() != 2)
                throw new InvalidDataException("程序与内置资源版本不符，请检查完整包");
        }
        if (Bridge)
        {
            using var runtime = JsonDocument.Parse(ReadEntry("version.json"));
            CheckBuild(runtime.RootElement);
        }
        var raw = ReadEntry(prefix + "web-manifest.json");
        if (CustomVoiceBuild)
        {
            // 自定义构建：不验证官方签名，只要求清单不高于当前程序版本且渠道/协议一致。
            using var customDoc = JsonDocument.Parse(raw);
            var custom = customDoc.RootElement;
            if (custom.GetProperty("schema").GetInt32() != 1 || custom.GetProperty("product").GetString() != "StarBox-Web" ||
                custom.GetProperty("channel").GetString() != "test" || custom.GetProperty("protocol").GetInt32() != 2 ||
                custom.GetProperty("build").GetInt32() is < 1 or > Build)
                throw new InvalidDataException("内置网页清单版本或标识无效，请检查完整包");
            // 自定义版本号可能低于官方母本版本（如 Alpha1260101_1 对应官方 Alpha1261231_3），
            // 只按 build 上限与标识校验，不再要求版本号高于官方内置网页清单。
        }
        else
        {
            SecureUpdate.VerifySignature(raw, ReadEntry(prefix + "web-manifest.json.sig"));
            using var signedDoc = JsonDocument.Parse(raw);
            CheckBuild(signedDoc.RootElement);
        }
        using var doc = JsonDocument.Parse(raw);
        var manifest = doc.RootElement;
        if (manifest.GetProperty("schema").GetInt32() != 1 || manifest.GetProperty("product").GetString() != "StarBox-Web")
            throw new InvalidDataException("内置网页标识无效");
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var file in manifest.GetProperty("files").EnumerateArray())
        {
            var key = prefix + file.GetProperty("name").GetString()!.Replace('/', Path.DirectorySeparatorChar);
            if (!seen.Add(key) || !entries.TryGetValue(key, out var entry) || entry.Length != file.GetProperty("size").GetInt64())
                throw new InvalidDataException("内置网页资源不完整");
            using var content = entry.Open();
            if (Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant() != file.GetProperty("sha256").GetString())
                throw new InvalidDataException("内置网页摘要不符");
        }
        if (seen.Count + 2 != entries.Keys.Count(k => k.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)))
            throw new InvalidDataException("内置网页存在未登记文件");
    }
    static bool Matches(string root, Dictionary<string,ZipArchiveEntry> entries)
    {
        try
        {
            if ((File.GetAttributes(root)&FileAttributes.ReparsePoint)!=0) return false;
            var dirs=new Stack<string>();dirs.Push(root);
            int count=0;
            while (dirs.Count>0)
            {
                foreach (var item in new DirectoryInfo(dirs.Pop()).EnumerateFileSystemInfos())
                {
                    if((item.Attributes&FileAttributes.ReparsePoint)!=0) return false;
                    if(item is DirectoryInfo di){
                        if(string.Equals(di.Name,"__pycache__",StringComparison.OrdinalIgnoreCase))continue;
                        dirs.Push(item.FullName);continue;
                    }
                    var rel=Path.GetRelativePath(root,item.FullName);
                    if(rel.EndsWith(".pyc",StringComparison.OrdinalIgnoreCase))continue;
                    count++;
                    if(!entries.TryGetValue(rel,out var entry)||((FileInfo)item).Length!=entry.Length)return false;
                    using var file=File.OpenRead(item.FullName);
                    using var src=entry.Open();
                    if(!SHA256.HashData(file).AsSpan().SequenceEqual(SHA256.HashData(src)))return false;
                }
            }
            return count==entries.Count;
        }
        catch (Exception ex) when (Busy(ex))
        {
            throw new InvalidDataException("无法核验内置资源。请解除文件占用，检查数据目录读取权限后重启。", ex);
        }
        catch (IOException) { return false; }
    }
    internal static string? FindBridge(string directory)
    {
        foreach(var file in new[]{"StarBridge.exe","StarBoxBridge.exe"})
        {
            var target=Path.Combine(directory,file);
            if(!File.Exists(target))continue;
            try
            {
                var ver=FileVersionInfo.GetVersionInfo(target);
                var v=ver.ProductVersion;
                if(!string.Equals(ver.OriginalFilename,"StarBridge.exe",StringComparison.OrdinalIgnoreCase)
                    &&!string.Equals(ver.OriginalFilename,"StarBoxBridge.exe",StringComparison.OrdinalIgnoreCase)
                    &&!string.Equals(ver.OriginalFilename,"StarBridge.dll",StringComparison.OrdinalIgnoreCase)
                    &&!string.Equals(ver.OriginalFilename,"StarBoxBridge.dll",StringComparison.OrdinalIgnoreCase))continue;
                if (v != null && ver.FilePrivatePart >= MinimumCompatibleBuild &&
                    SecureUpdate.Compare(v, MinimumCompatibleVersion) >= 0) return target;
            }
            catch { }
        }
        return null;
    }
}
