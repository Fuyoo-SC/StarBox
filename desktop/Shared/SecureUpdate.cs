using System.Diagnostics;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using static StarBoxCore.RuntimeFiles;

namespace StarBoxCore;

internal static partial class SecureUpdate
{
    const string Feed = "https://api.github.com/repos/Fuyoo-SC/StarBox/releases?per_page=30";
    const string Releases = "https://github.com/Fuyoo-SC/StarBox/releases/download/";
    const string Manifest = "starbox-update.json";
    const int MaxManifest = 512000;
    const int MaxSignature = 4096;
    static readonly Regex Label = new(@"^v?(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})(?:-?(Alpha|Beta|RC)([0-9]{1,15})(?:_([0-9]{1,15}))?)?\z", RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);
    static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromMinutes(8) };
    internal sealed record Offer(string ProductId, string Tag, int Number, long Size, string Digest, string Url,
        byte[] Raw, byte[] Signature, string? Offline)
    {
        internal string Filename => ProductId + ".exe";
    }

    internal static int Compare(string x, string y)
    {
        static long[] Parts(string text)
        {
            var match = Label.Match(text);
            if (!match.Success) throw new InvalidDataException("无法识别版本号");
            long Number(int index)
            {
                if (!match.Groups[index].Success) return 0;
                if (long.TryParse(match.Groups[index].Value, out var n) && n <= 9007199254740991L) return n;
                throw new InvalidDataException("版本号无效");
            }
            int level = match.Groups[4].Value.ToLowerInvariant() switch { "alpha" => 0, "beta" => 1, "rc" => 2, _ => 3 };
            return [Number(1), Number(2), Number(3), level, Number(5), Number(6)];
        }
        var a = Parts(x);
        var b = Parts(y);
        for (int i = 0; i < a.Length; i++)
            if (a[i] != b[i]) return a[i].CompareTo(b[i]);
        return 0;
    }

    internal static async Task<HttpResponseMessage> Get(string url, CancellationToken ct, HttpClient? client = null)
    {
        var uri = new Uri(url);
        for (int i = 0; i < 5; i++)
        {
            if (uri.Scheme != "https" || !uri.IsDefaultPort || uri.UserInfo != "" ||
                uri.Host is not ("api.github.com" or "github.com" or "release-assets.githubusercontent.com" or "objects.githubusercontent.com"))
                throw new InvalidDataException("更新地址不受信任");
            using var request = new HttpRequestMessage(HttpMethod.Get, uri);
            request.Headers.UserAgent.ParseAdd("StarBox/17.0.6");
            var reply = await (client ?? Client).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
            if ((int)reply.StatusCode is 301 or 302 or 303 or 307 or 308 && reply.Headers.Location != null)
            {
                uri = new Uri(uri, reply.Headers.Location);
                reply.Dispose();
                continue;
            }
            if (reply.IsSuccessStatusCode) return reply;
            var code = (int)reply.StatusCode;
            reply.Dispose();
            throw new IOException(code switch
            {
                403 or 429 => "更新源限流，请稍后重试",
                404 => "缺少更新清单或附件",
                _ => "更新源不可用 (" + code + ")"
            });
        }
        throw new IOException("更新地址跳转过多");
    }

    static async Task<byte[]> Bytes(string url, int limit)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(24));
        using var response = await Get(url, timeout.Token);
        await using var input = await response.Content.ReadAsStreamAsync(timeout.Token);
        using var output = new MemoryStream();
        byte[] chunk = new byte[32768];
        int count;
        while ((count = await input.ReadAsync(chunk, timeout.Token)) > 0)
        {
            if (output.Length + count > limit) throw new InvalidDataException("更新清单过大");
            output.Write(chunk, 0, count);
        }
        return output.ToArray();
    }

    static byte[] Read(string path, int max)
    {
        var info = new FileInfo(path);
        if (!info.Exists || info.Length < 1 || info.Length > max || (info.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("清单或签名文件缺失或大小异常");
        return File.ReadAllBytes(path);
    }

    internal static void VerifySignature(byte[] raw, byte[] sig)
    {
        using var resource = Assembly.GetEntryAssembly()!.GetManifestResourceStream("release-public.pem")!;
        using var input = new StreamReader(resource, Encoding.ASCII);
        using var key = RSA.Create();
        key.ImportFromPem(input.ReadToEnd());
        if (raw.Length > MaxManifest || sig.Length > MaxSignature ||
            !key.VerifyData(raw, Convert.FromBase64String(Encoding.ASCII.GetString(sig)), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
            throw new InvalidDataException("更新清单签名校验失败，已保留原版本");
    }

    internal static Offer Validate(byte[] raw, byte[] sig, string? folder = null, string? product = null)
    {
        product ??= Product;
        if (product is not ("StarBox" or "StarBridge")) throw new InvalidDataException("程序身份无效");
        VerifySignature(raw, sig);
        using var doc = JsonDocument.Parse(raw);
        var manifest = doc.RootElement;
        string tag = manifest.GetProperty("version").GetString() ?? "";
        int number = manifest.GetProperty("build").GetInt32();
        if (manifest.GetProperty("schema").GetInt32() != 1 || manifest.GetProperty("channel").GetString() != "test" ||
            manifest.GetProperty("minProtocol").GetInt32() is < 1 or > 2 || number < 1 || tag.StartsWith('v'))
            throw new InvalidDataException("渠道或协议不匹配");
        Compare(tag, RuntimeFiles.Version);
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        Offer? offer = null;
        foreach (var artifact in manifest.GetProperty("artifacts").EnumerateArray())
        {
            var name = artifact.GetProperty("name").GetString() ?? "";
            var hash = artifact.GetProperty("sha256").GetString() ?? "";
            var size = artifact.GetProperty("size").GetInt64();
            var url = artifact.GetProperty("url").GetString();
            if (!names.Add(name) || !Regex.IsMatch(name, @"^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,96}\z") ||
                !Regex.IsMatch(hash, @"^[a-f0-9]{64}\z") || size < 1 || size > int.MaxValue || url != Releases + "v" + tag + "/" + name)
                throw new InvalidDataException("附件来源、文件名或摘要格式不匹配");
            if (name != product + ".exe") continue;
            // Earlier test catalogs carry the exact filename and arch only. If product and target
            // are present, neither may contradict that identity.
            if (artifact.GetProperty("arch").GetString() != "win-x64" ||
                (artifact.TryGetProperty("product", out var id) && id.GetString() != product) ||
                (artifact.TryGetProperty("target", out var target) && target.GetString() != "win-x64"))
                throw new InvalidDataException("更新包程序或平台不匹配");
            offer = new(product, tag, number, size, hash, url!, raw, sig, folder);
        }
        return offer ?? throw new InvalidDataException("清单缺少 " + product + ".exe");
    }

    static Offer Local(string folder, string? product = null) => Validate(
        Read(Path.Combine(folder, Manifest), MaxManifest), Read(Path.Combine(folder, Manifest + ".sig"), MaxSignature), folder, product);

    internal static async Task<Offer?> Check(string? offline = null)
    {
        var result = offline == null ? await Discover(Bytes) : Local(offline);
        return IsNewer(result.Tag, result.Number) ? result : null;
    }

    internal static bool IsNewer(string tag, int build)
    {
        int direction = Math.Sign(Compare(tag, RuntimeFiles.Version));
        if (direction != build.CompareTo(Build)) throw new InvalidDataException("版本与构建号冲突，请核对更新清单");
        return direction > 0;
    }

    internal static async Task<Offer> Discover(Func<string, int, Task<byte[]>> read)
    {
        using var doc = JsonDocument.Parse(await read(Feed, 3000000));
        var tags = new List<string>();
        foreach (var release in doc.RootElement.EnumerateArray())
        {
            if (release.GetProperty("draft").GetBoolean()) continue;
            string tag = release.GetProperty("tag_name").GetString() ?? "";
            if (!tag.StartsWith('v') || !Label.IsMatch(tag)) continue;
            var names = release.GetProperty("assets").EnumerateArray().Select(asset => asset.GetProperty("name").GetString()).ToList();
            if (names.Contains(Asset) && names.Contains(Manifest) && names.Contains(Manifest + ".sig")) tags.Add(tag);
        }
        if (tags.Count == 0) throw new InvalidDataException("没有找到带签名的 " + Product + " 附件");
        tags.Sort((a, b) => Compare(b, a));
        var link = Releases + tags[0] + "/" + Manifest;
        var result = Validate(await read(link, MaxManifest), await read(link + ".sig", MaxSignature));
        if (tags[0] != "v" + result.Tag) throw new InvalidDataException("更新标签与签名版本不符");
        return result;
    }

    static void VerifyBinary(Offer item, string file)
    {
        var info = new FileInfo(file);
        if (!info.Exists || (info.Attributes & FileAttributes.ReparsePoint) != 0 || info.Length != item.Size || Sha(file) != item.Digest)
            throw new InvalidDataException("更新文件不完整或摘要不一致");
        var metadata = FileVersionInfo.GetVersionInfo(file);
        if (!string.Equals(metadata.OriginalFilename, item.ProductId + ".dll", StringComparison.OrdinalIgnoreCase) ||
            metadata.ProductVersion != item.Tag || metadata.FilePrivatePart != item.Number)
            throw new InvalidDataException("程序身份、版本或构建号不一致");
    }

    internal static void RequireSpace(long available, long payload, long helper)
    {
        if (available < checked(payload + helper + 67108864)) throw new IOException("安装盘空间不足");
    }

    static async Task Download(Offer item, string target)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(8));
        using var response = item.Offline == null ? await Get(item.Url, timeout.Token) : null;
        await using var input = response != null
            ? await response.Content.ReadAsStreamAsync(timeout.Token)
            : File.OpenRead(Path.Combine(item.Offline!, item.Filename));
        await using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            byte[] buffer = new byte[131072];
            int count;
            while ((count = await input.ReadAsync(buffer, timeout.Token)) > 0)
            {
                if (output.Length + count > item.Size) throw new InvalidDataException("更新包长度不符");
                await output.WriteAsync(buffer.AsMemory(0, count), timeout.Token);
            }
            output.Flush(true);
        }
        await Task.Run(() => VerifyBinary(item, target));
    }

    internal static string Friendly(Exception ex) => ex switch
    {
        HttpRequestException => "无法连接更新源，请检查网络",
        OperationCanceledException => "请求已超时，请检查网络后重试",
        UnauthorizedAccessException => "没有安装目录写入权限",
        InvalidDataException => ex.Message,
        FileNotFoundException or DirectoryNotFoundException => "缺少更新清单或附件",
        IOException => ex.Message,
        _ => "签名或清单内容异常，原程序已保留"
    };
}
