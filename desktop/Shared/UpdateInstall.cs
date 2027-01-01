using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using static StarBoxCore.RuntimeFiles;

namespace StarBoxCore;

// The current executable starts an identical helper beside the installation. An optional second
// product has the same transaction ID and commit point, so either failure restores both programs.
internal static partial class SecureUpdate
{
    sealed record Plan(string ProductName, string File, string Current, string Goal, int BuildId, int Pid,
        long Started, string OldHash, string Phase, string? BridgeFile = null, string? BridgeHash = null);

    static string Exe => Path.GetFullPath(Environment.ProcessPath!);
    static string Dir => Path.GetDirectoryName(Exe)!;
    static string BridgeHome => Path.Combine(Profile, "StarBox");
    static string PanelHome => Path.Combine(Profile, "StarBoxDesktop");
    static string Pointer => Path.Combine(Home, "update-session.json");
    static string OtherPointer => Path.Combine(Bridge ? PanelHome : BridgeHome, "update-session.json");
    static string Session(string id, string? owner = null) => Path.Combine(Dir, "." + (owner ?? Product) + "-update-" + id);
    static string? Active;
    static string? ReadyFile;
    static string? MonitorFile;
    internal static bool Updating => ReadyFile != null;
    static bool IsSession(string value) => Regex.IsMatch(value, @"^[a-f0-9]{32}\z");
    static bool IsBridgeFile(string file) => file.Equals("StarBridge.exe", StringComparison.OrdinalIgnoreCase) ||
        file.Equals("StarBoxBridge.exe", StringComparison.OrdinalIgnoreCase);
    static bool AllowedFilename(string file) => Bridge ? IsBridgeFile(file) : file.Equals(Asset, StringComparison.OrdinalIgnoreCase);
    internal static string StopEvent(string bridge) => @"Local\StarBoxBridgeUpdate." +
        GetHash(Encoding.UTF8.GetBytes(Path.GetFullPath(bridge).ToUpperInvariant()))[..20] + Instance;

    static Process Launch(string file, params string[] args)
    {
        var start = new ProcessStartInfo(file)
        {
            UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(file)!, CreateNoWindow = true,
            WindowStyle = Probe || file.EndsWith("apply.exe", StringComparison.OrdinalIgnoreCase)
                ? ProcessWindowStyle.Hidden : ProcessWindowStyle.Normal
        };
        foreach (var arg in args) start.ArgumentList.Add(arg);
        return Process.Start(start) ?? throw new IOException("无法启动更新进程");
    }

    static void Journal(string folder, Plan plan)
    {
        WriteAtomic(Path.Combine(folder, "plan.json"), JsonSerializer.Serialize(plan));
        ProbeEvent("update-" + plan.Phase, new { plan.Current, plan.Goal, joint = plan.BridgeFile != null });
    }

    static Plan ReadPlan(string folder)
    {
        var plan = JsonSerializer.Deserialize<Plan>(Read(Path.Combine(folder, "plan.json"), 16384)) ?? throw new InvalidDataException();
        if (plan.BridgeFile != null && (plan.ProductName != "StarBox" || !IsBridgeFile(plan.BridgeFile) ||
            plan.BridgeHash == null || !Regex.IsMatch(plan.BridgeHash, @"^[a-f0-9]{64}\z")))
            throw new InvalidDataException("配套星桥记录无效");
        return plan;
    }

    static Offer Companion(Offer offer) => Validate(offer.Raw, offer.Signature, offer.Offline, "StarBridge");

    static Offer InstalledBridge(string path)
    {
        // A matching display version or filename alone is insufficient evidence for recovery.
        foreach (var catalog in new[] { Path.Combine(BridgeHome, "installed"), Path.GetDirectoryName(path)! })
        {
            try
            {
                var prior = Local(catalog, "StarBridge");
                if (prior.Tag != RuntimeFiles.Version || prior.Number != Build) continue;
                VerifyBinary(prior, path);
                return prior;
            }
            catch (Exception ex) when (ex is IOException or InvalidDataException or JsonException or FormatException or UnauthorizedAccessException) { }
        }
        throw new InvalidDataException("当前星桥缺少同版本安装清单，无法安全回退。请单独更新星桥，或使用完整安装包。");
    }

    internal static bool CanUpdateTogether(Offer item)
    {
        if (Bridge || RuntimeFiles.FindBridge(Dir) == null) return false;
        try { Companion(item); return true; }
        catch (InvalidDataException) { return false; }
    }

    internal static async Task Start(Offer item, bool together = false, Func<Task<string>>? capturePanel = null)
    {
        string file = Path.GetFileName(Exe);
        if (!AllowedFilename(file) || item.ProductId != Product) throw new IOException("请先恢复程序文件名 " + Asset);
        if (File.Exists(Pointer) || File.Exists(OtherPointer)) throw new IOException("上一次升级尚未完成，请先重启");
        if (!IsNewer(item.Tag, item.Number)) throw new InvalidDataException("不可重复安装或降级");
        string? bridgePath = null;
        Offer? bridgeOffer = null;
        Offer? previousBridge = null;
        if (together)
        {
            if (Bridge) throw new InvalidDataException("请从星盒发起同时更新");
            bridgePath = RuntimeFiles.FindBridge(Dir) ?? throw new InvalidDataException("未检测到同目录兼容星桥");
            bridgeOffer = Companion(item);
            previousBridge = await Task.Run(() => InstalledBridge(bridgePath));
        }
        var id = Guid.NewGuid().ToString("N");
        var folder = Session(id);
        RequireSpace(new DriveInfo(Path.GetPathRoot(Dir)!).AvailableFreeSpace,
            item.Size + (bridgeOffer?.Size ?? 0), new FileInfo(Exe).Length);
        Directory.CreateDirectory(folder);
        try
        {
            File.WriteAllBytes(Path.Combine(folder, Manifest), item.Raw);
            File.WriteAllBytes(Path.Combine(folder, Manifest + ".sig"), item.Signature);
            await Download(item, Path.Combine(folder, "new.exe"));
            if (bridgeOffer != null) await Download(bridgeOffer, Path.Combine(folder, "new-bridge.exe"));
            string helper = Path.Combine(folder, "apply.exe");
            File.Copy(Exe, helper, false);
            using var me = Process.GetCurrentProcess();
            var plan = new Plan(Product, file, RuntimeFiles.Version, item.Tag, item.Number, Environment.ProcessId,
                me.StartTime.ToUniversalTime().Ticks, Sha(Exe), "verified", Path.GetFileName(bridgePath), previousBridge?.Digest);
            if (Sha(helper) != plan.OldHash) throw new InvalidDataException("更新助手校验失败");
            if (capturePanel != null) UpdatePreferences.CapturePanel(id, await capturePanel());
            Journal(folder, plan);
            using var gate = new Mutex(true, @"Local\StarBox.Stage" + Instance, out bool acquired);
            if (!acquired || File.Exists(OtherPointer)) throw new IOException("另一个程序正在升级，请稍后重试");
            using (var pointer = new FileStream(Pointer, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                pointer.Write(Encoding.ASCII.GetBytes(id));
                pointer.Flush(true);
            }
            Launch(helper, "--apply-signed", id).Dispose();
        }
        catch
        {
            CleanupPointer(id);
            UpdatePreferences.Discard(Home, id, Bridge);
            foreach (string name in new[] { "new.exe", "new-bridge.exe", "apply.exe", Manifest, Manifest + ".sig", "plan.json" })
                try { File.Delete(Path.Combine(folder, name)); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            try { Directory.Delete(folder); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            throw;
        }
    }

    static void AwaitExit(Plan plan)
    {
        try
        {
            using var old = Process.GetProcessById(plan.Pid);
            if (Math.Abs(old.StartTime.ToUniversalTime().Ticks - plan.Started) < 10000 && !old.WaitForExit(30000))
                throw new IOException("旧版本仍在运行");
        }
        catch (ArgumentException) { }
    }

    internal static bool PairedExitRequested()
    {
        if (!Bridge || !File.Exists(OtherPointer)) return false;
        try
        {
            var id = File.ReadAllText(OtherPointer);
            if (!IsSession(id)) return false;
            var folder = Session(id, "StarBox");
            var plan = ReadPlan(folder);
            if (plan.BridgeFile != Path.GetFileName(Exe) || plan.ProductName != "StarBox") return false;
            var next = Local(folder, "StarBridge");
            var current = Sha(Exe);
            return next.Tag == plan.Goal && next.Number == plan.BuildId && (current == next.Digest || current == plan.BridgeHash);
        }
        catch { return false; }
    }

    static void StopCompanion(string path)
    {
        if (!EventWaitHandle.TryOpenExisting(StopEvent(path), out var stop)) return;
        using (stop) stop.Set();
        for (int retry = 0; retry < 120; retry++)
        {
            if (!EventWaitHandle.TryOpenExisting(StopEvent(path), out var pending)) return;
            pending.Dispose();
            Thread.Sleep(125);
        }
        throw new IOException("同目录星桥仍在运行，请关闭后重试");
    }

    static void ReplaceExecutable(string source, string target, string backup)
    {
        // The terminated process image may remain mapped briefly. Retry only before the swap.
        for (int i = 0; ; i++)
        {
            try { File.Replace(source, target, backup); return; }
            catch (Exception ex) when ((ex is UnauthorizedAccessException or IOException) && i < 32 &&
                   File.Exists(source) && File.Exists(target) && !File.Exists(backup))
            {
                if (i == 0) ProbeEvent("retry-replacement", new { type = ex.GetType().Name, code = ex.HResult });
                Thread.Sleep(Math.Min(600, 80 + i * 45));
            }
        }
    }

    static void CleanupPointer(string id)
    {
        if (File.Exists(Pointer) && File.ReadAllText(Pointer) == id) File.Delete(Pointer);
    }

    static void WaitForReady(Process child, string signal, string id, string goal)
    {
        var expected = id + "|" + goal + "|" + child.Id;
        for (int i = 0; i < 480 && !child.HasExited; i++)
        {
            if (File.Exists(signal) && File.ReadAllText(signal) == expected) return;
            Thread.Sleep(250);
        }
        throw new IOException("新版本未通过启动检查");
    }

    static void StopChild(Process? child)
    {
        if (child == null || child.HasExited) return;
        child.Kill(true);
        if (!child.WaitForExit(15000)) throw new IOException("新版仍在运行，停止恢复");
    }

    static void RestoreProgram(string previous, string target, string hash, string failed)
    {
        if (File.Exists(previous))
        {
            if (Sha(previous) != hash) throw new InvalidDataException("旧程序校验失败");
            if (File.Exists(target)) ReplaceExecutable(previous, target, failed);
            else File.Move(previous, target);
        }
        if (!File.Exists(target) || Sha(target) != hash) throw new InvalidDataException("没有可安全恢复的版本");
    }

    static void SaveReceipt(string home, Offer item)
    {
        string folder = Path.Combine(home, "installed");
        Directory.CreateDirectory(folder);
        File.WriteAllBytes(Path.Combine(folder, Manifest), item.Raw);
        File.WriteAllBytes(Path.Combine(folder, Manifest + ".sig"), item.Signature);
    }

    static int Apply(string id, bool recoverOnly)
    {
        if (!IsSession(id) || Path.GetFileName(Dir) != "." + Product + "-update-" + id) return 25;
        if (!File.Exists(Pointer) || File.ReadAllText(Pointer) != id) return 26;
        using var guard = new Mutex(true, @"Local\StarBox.Apply." + id, out bool acquired);
        if (!acquired) return 28;
        var plan = ReadPlan(Dir);
        if (!AllowedFilename(plan.File) || plan.ProductName != Product || plan.Current != RuntimeFiles.Version || Sha(Exe) != plan.OldHash) return 27;
        string parent = Path.GetDirectoryName(Dir)!;
        string target = Path.Combine(parent, plan.File);
        string old = Path.Combine(Dir, "previous.exe");
        string candidate = Path.Combine(Dir, "new.exe");
        string? companion = plan.BridgeFile == null ? null : Path.Combine(parent, plan.BridgeFile);
        string previousBridge = Path.Combine(Dir, "previous-bridge.exe");
        string nextBridge = Path.Combine(Dir, "new-bridge.exe");
        Process? child = null, bridgeChild = null;
        try
        {
            AwaitExit(plan);
            if (recoverOnly) throw new IOException("中断后恢复");
            if (Sha(target) != plan.OldHash) throw new IOException("原版本已变化");
            var offer = Local(Dir);
            if (offer.Tag != plan.Goal || offer.Number != plan.BuildId || !IsNewer(offer.Tag, offer.Number))
                throw new InvalidDataException("签名版本不符");
            VerifyBinary(offer, candidate);
            if (companion != null)
            {
                if (InstalledBridge(companion).Digest != plan.BridgeHash) throw new InvalidDataException("原星桥已变化");
                VerifyBinary(Companion(offer), nextBridge);
                StopCompanion(companion);
                UpdatePreferences.Save(BridgeHome, id, true);
            }
            UpdatePreferences.Save(Home, id, Bridge);
            Journal(Dir, plan with { Phase = "backed-up" });
            if (companion != null)
            {
                ReplaceExecutable(nextBridge, companion, previousBridge);
                VerifyBinary(Companion(offer), companion);
            }
            ReplaceExecutable(candidate, target, old);
            VerifyBinary(offer, target);
            Journal(Dir, plan with { Phase = "checking" });
            if (companion != null)
            {
                bridgeChild = Launch(companion, "--after-pair-update", id);
                WaitForReady(bridgeChild, Path.Combine(Dir, "bridge-ready"), id, plan.Goal);
            }
            child = Launch(target, "--after-update", id);
            WaitForReady(child, Path.Combine(Dir, "ready"), id, plan.Goal);
            if (bridgeChild?.HasExited == true) throw new IOException("星桥在检查期间退出");
            SaveReceipt(Home, offer);
            if (companion != null) SaveReceipt(BridgeHome, Companion(offer));
            Journal(Dir, plan with { Phase = "installed" });
            CleanupPointer(id);
            UpdatePreferences.Discard(Home, id, Bridge);
            if (companion != null) UpdatePreferences.Discard(BridgeHome, id, true);
            return 0;
        }
        catch (Exception problem)
        {
            ProbeEvent("update-recovery", problem.GetType().Name);
            try
            {
                StopChild(child);
                StopChild(bridgeChild);
                if (recoverOnly && companion != null) StopCompanion(companion);
                RestoreProgram(old, target, plan.OldHash, Path.Combine(Dir, "failed.exe"));
                if (companion != null)
                {
                    RestoreProgram(previousBridge, companion, plan.BridgeHash!, Path.Combine(Dir, "failed-bridge.exe"));
                    InstalledBridge(companion);
                    UpdatePreferences.Restore(BridgeHome, id, true);
                }
                UpdatePreferences.Restore(Home, id, Bridge);
                Journal(Dir, plan with { Phase = "restored" });
                CleanupPointer(id);
                if (companion != null) Launch(companion, "--restored-companion").Dispose();
                Launch(target, "--restored").Dispose();
                return 10;
            }
            catch (Exception recovery)
            {
                ProbeEvent("repair-fault", new { type = recovery.GetType().Name, code = recovery.HResult });
                Journal(Dir, plan with { Phase = "repair-required" });
                if (!Probe) StarBoxUI.NoticeDialog.Show(null, "星盒更新", "无法安全恢复，已停止自动启动。请使用完整签名安装包修复。", StarBoxUI.NoticeButtons.Ok, true);
                return 11;
            }
        }
        finally
        {
            child?.Dispose();
            bridgeChild?.Dispose();
        }
    }

    static bool Resume(string id, bool paired)
    {
        if (!IsSession(id) || (paired && !Bridge)) throw new InvalidDataException();
        var folder = Session(id, paired ? "StarBox" : Product);
        var plan = ReadPlan(folder);
        if (File.ReadAllText(paired ? OtherPointer : Pointer) != id ||
            plan.Goal != RuntimeFiles.Version || plan.BuildId != Build ||
            (paired ? plan.BridgeFile : plan.File) != Path.GetFileName(Exe) ||
            plan.ProductName != (paired ? "StarBox" : Product)) throw new InvalidDataException("升级记录不匹配");
        Active = id;
        ReadyFile = Path.Combine(folder, paired ? "bridge-ready" : "ready");
        if (Probe && Environment.GetEnvironmentVariable("SB_PROBE_FAIL") == RuntimeFiles.Version &&
            (Environment.GetEnvironmentVariable("SB_PROBE_PRODUCT") is not { } selected || selected == Product))
        {
            ProbeEvent("injected-cold-start-error");
            Environment.ExitCode = 30;
            return true;
        }
        return false;
    }

    static bool RecoverInterrupted()
    {
        var id = File.ReadAllText(Pointer);
        if (!IsSession(id)) throw new InvalidDataException("更新记录损坏，请用完整包修复");
        var folder = Session(id);
        var plan = ReadPlan(folder);
        if (plan.Phase == "repair-required") throw new InvalidDataException("无法自动恢复，请用完整签名包修复");
        if (Mutex.TryOpenExisting(@"Local\StarBox.Apply." + id, out var running)) { running.Dispose(); return true; }
        if (plan.Phase is "installed" or "restored") { CleanupPointer(id); return false; }
        var helper = Path.Combine(folder, "apply.exe");
        if (!AllowedFilename(plan.File) || plan.ProductName != Product || Sha(helper) != plan.OldHash)
            throw new InvalidDataException("恢复程序校验失败，请手动修复");
        // The journal is only a progress record, never a source of executable trust. Before
        // resuming a prior binary after a process interruption, pin it to a signed receipt.
        if (Sha(Exe) != plan.OldHash && !TrustedPrevious(helper, plan))
            throw new InvalidDataException("未能核对上一版签名，已暂停启动，请使用完整签名包修复。");
        using var me = Process.GetCurrentProcess();
        Journal(folder, plan with { Pid = Environment.ProcessId, Started = me.StartTime.ToUniversalTime().Ticks, Phase = "interrupted" });
        Launch(helper, "--recover-signed", id).Dispose();
        return true;
    }

    static bool TrustedPrevious(string helper, Plan plan)
    {
        foreach (var folder in new[] { Path.Combine(Home, "installed"), Dir })
        {
            try
            {
                var receipt = Local(folder);
                if (receipt.Digest != plan.OldHash || receipt.Tag != plan.Current || receipt.Number < MinimumCompatibleBuild) continue;
                VerifyBinary(receipt, helper);
                return true;
            }
            catch (Exception e) when (e is IOException or InvalidDataException or FormatException or JsonException or UnauthorizedAccessException) { }
        }
        return false;
    }

    internal static bool Dispatch(string[] args)
    {
        try
        {
            if (args.Length == 2 && args[0] is "--apply-signed" or "--recover-signed")
            {
                Environment.ExitCode = Apply(args[1], args[0] == "--recover-signed");
                return true;
            }
            if (args.Length == 2 && args[0] is "--after-update" or "--after-pair-update")
                return Resume(args[1], args[0] == "--after-pair-update");
            if (File.Exists(Pointer)) return RecoverInterrupted();
            if (Bridge && File.Exists(OtherPointer))
            {
                var id = File.ReadAllText(OtherPointer);
                if (IsSession(id) && File.Exists(Path.Combine(Session(id, "StarBox"), "plan.json")) &&
                    ReadPlan(Session(id, "StarBox")).BridgeFile != null)
                    throw new InvalidDataException("星盒和星桥正在同时更新，请先启动星盒完成检查。");
            }
            if (Probe && args.Length == 2 && args[0] is "--test-signed-update" or "--test-signed-pair")
            {
                Directory.CreateDirectory(Home);
                var item = Check(Path.GetFullPath(args[1])).GetAwaiter().GetResult();
                if (item == null) { ProbeEvent("no-update"); Environment.ExitCode = 20; return true; }
                Start(item, args[0] == "--test-signed-pair").GetAwaiter().GetResult();
                return true;
            }
            if (args.Contains("--restored") && !Probe)
                StarBoxUI.NoticeDialog.Show(null, "更新已恢复", "新版本未通过检查，已恢复上一版和兼容的设置。请重新确认连接。");
            return false;
        }
        catch (Exception ex)
        {
            ProbeEvent("update-rejected", Friendly(ex));
            Environment.ExitCode = 21;
            if (!Probe) StarBoxUI.NoticeDialog.Show(null, "星盒更新", "更新未完成。" + Friendly(ex), StarBoxUI.NoticeButtons.Ok, true);
            return true;
        }
    }

    internal static void Ready(string stamp)
    {
        if (ReadyFile != null)
        {
            WriteAtomic(ReadyFile, Active + "|" + RuntimeFiles.Version + "|" + Environment.ProcessId);
            ReadyFile = null;
        }
        if (MonitorFile == stamp) return;
        MonitorFile = stamp;
        ProbeEvent("ready", new { stamp, port = Port });
    }
}
