using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;

namespace AnimeStudio.Xigou
{
    /// <summary>
    /// 析构万理 · 命令行入口。
    ///
    /// 上游 AnimeStudio.CLI 直接输出人类可读文本、并用 System.CommandLine + App.config
    /// 做参数与设置。本移植改为：
    ///   * 手写参数解析（去掉 System.CommandLine / System.Configuration 依赖）
    ///   * stdout 输出 NDJSON 事件流，供 Electron 渲染进程消费（见 <see cref="Events"/>）
    ///   * 面向人的文本走 stderr，不污染协议流
    ///
    /// 用法：
    ///   xigou &lt;input...&gt; --output &lt;dir&gt; [--game GI] [--types Texture2D,TextAsset]
    ///         [--names &lt;regex&gt;] [--containers &lt;regex&gt;] [--group-assets ByType]
    ///         [--export-type Convert] [--model-format obj|gltf|glb] [--list-games]
    /// </summary>
    public static class Program
    {
        public static int Main(string[] args)
        {
            Console.OutputEncoding = new UTF8Encoding(false);

            Options options;
            try
            {
                options = Options.Parse(args);
            }
            catch (ArgumentException e)
            {
                Events.Error(e.Message);
                PrintUsage();
                return 2;
            }

            // 事件模式必须在任何输出之前确定，否则 --list-games --text 之类会走错分支
            Events.Ndjson = options.Ndjson;

            if (options.ShowHelp)
            {
                PrintUsage();
                return 0;
            }

            if (options.ListGames)
            {
                ListGames();
                return 0;
            }

            if (options.SelfTestPtAdpcm)
            {
                return SelfTestPtAdpcm();
            }

            var sw = Stopwatch.StartNew();

            try
            {
                return Run(options, sw);
            }
            catch (Exception e)
            {
                Events.Error(e.Message, e.ToString());
                return 1;
            }
        }

        private static int Run(Options options, Stopwatch sw)
        {
            // ── 游戏 ────────────────────────────────────────────────────────
            var game = ResolveGame(options.GameName);
            if (game == null)
            {
                Events.Error($"未知的游戏标识 '{options.GameName}'。用 --list-games 查看全部可用项。");
                return 2;
            }

            Events.Hello(game.DisplayName ?? game.Name, options.Inputs, options.OutputDir);

            // ── 引擎全局状态 ────────────────────────────────────────────────
            Studio.Game = game;
            Logger.Default = new EventLogger();
            Logger.Flags = options.Verbose
                ? LoggerEvent.Error | LoggerEvent.Warning | LoggerEvent.Info | LoggerEvent.Verbose
                : options.Silent
                    ? LoggerEvent.Warning | LoggerEvent.Error
                    : LoggerEvent.Error | LoggerEvent.Warning | LoggerEvent.Info;
            Logger.FileLogging = false;
            Logger.Silent = false;

            AssetsHelper.Minimal = options.MinimalMap;
            AssetsHelper.SetUnityVersion(options.UnityVersion);
            AssetsHelper.Paths = new Dictionary<ulong, string>();

            ExportSettings.convertTexture = options.ConvertTextures;
            ExportSettings.convertAudio = options.ConvertAudio;
            ExportSettings.convertType = options.ImageFormat;
            ExportSettings.allowDuplicates = options.AllowDuplicates;
            ExportSettings.exportMaterials = options.ExportMaterials;
            ExportSettings.modelFormat = options.ModelFormat;
            ExportSettings.collectAnimations = options.CollectAnimations;
            ExportSettings.exportAnimations = options.ExportAnimations;

            // UnityCN 类游戏（如部分国服包）需要先注入密钥
            if (game is UnityCNGame unityCNGame)
            {
                UnityCN.SetKey(unityCNGame.Key);
                Logger.Info($"[UnityCN] 使用密钥 {unityCNGame.Key.Name}");
            }

            // ── 类型过滤 → TypeFlags ───────────────────────────────────────
            var classTypeFilter = ApplyTypeFilter(options.TypeFilter);

            // 注意：输出目录推迟到「规模闸门」之后创建 —— 输入被拒绝时不该留下空目录
            // ── 收集输入文件 ────────────────────────────────────────────────
            Events.Phase("scan", "扫描输入文件");
            var files = CollectFiles(options.Inputs);
            if (files.Length == 0)
            {
                Events.Error("没有找到任何可读取的输入文件。");
                return 3;
            }

            Events.Log("info", $"共 {files.Length} 个输入文件");

            // ── 音频包分流 ──────────────────────────────────────────────────
            //
            // 原神的音频不在 Unity 资源包里，而是独立的 Wwise 包
            // （StreamingAssets/AudioAssets/Banks*.pck，每个上百 MB）。
            // 它们走的是完全不同的解析链（AKPK → bnk → WEM），
            // 因此在这里先分流，避免把上百 MB 的音频包塞进资源解析器。
            var audioPackages = new List<string>();
            var assetFiles = new List<string>();
            foreach (var f in files)
            {
                if (IsAudioPackage(f)) audioPackages.Add(f);
                else assetFiles.Add(f);
            }

            int audioExported = 0;
            int audioSkipped = 0;
            if (audioPackages.Count > 0)
            {
                // --types 是硬白名单：没点名 AudioClip 就不该去动音频包。
                // --no-audio 则保留导出但跳过解码（拿到原始 .wem，不猜编码）。
                var audioRequested = classTypeFilter.Length == 0
                                     || classTypeFilter.Contains(ClassIDType.AudioClip);

                if (!audioRequested)
                {
                    Events.Log("info", $"[音频] 跳过 {audioPackages.Count} 个音频包（--types 未包含 AudioClip）");
                }
                else
                {
                    (audioExported, audioSkipped) = ExtractAudioPackages(
                        audioPackages, options.OutputDir,
                        mirrorRoot: ResolveMirrorRoot(options),
                        dryRun: options.DryRun,
                        decode: options.ConvertAudio);
                }
            }

            // ── 规模闸门 ────────────────────────────────────────────────────
            //
            // AssetsManager 会把解析出的资源常驻内存，实测每个 45 MB 资源包约占用
            // 140 MB 峰值内存（基线约 400 MB）。而原神的 blocks/ 目录有 55 GB、
            // 1446 个资源包 —— 照单全收需要约 200 GB 内存，结果是机器直接卡死。
            //
            // 界面上「选择资源目录」的引导如果不加这道闸门，就是个陷阱，
            // 因此这里在加载前先估算并明确拒绝，给出可执行的替代做法。
            files = assetFiles.ToArray();

            if (files.Length > 0 && !options.AllowOversizedInput)
            {
                long totalBytes = 0;
                foreach (var f in files) totalBytes += GetEffectiveLength(f);

                var estimateMb = EstimatePeakMemoryMb(files.Length, totalBytes);
                var availableMb = GetAvailableMemoryMb();

                if (estimateMb > availableMb * 0.8)
                {
                    Events.Error(
                        $"输入规模过大，已中止以免耗尽内存：{files.Length} 个文件 / {totalBytes / 1073741824.0:F1} GB，" +
                        $"预计峰值内存约 {estimateMb / 1024.0:F1} GB，而本机可用约 {availableMb / 1024.0:F1} GB。",
                        "解包引擎会把解析出的资源常驻内存（实测每个 45 MB 资源包约 140 MB 峰值）。\n" +
                        "建议改为：\n" +
                        "  · 一次只选一两个具体资源包，而不是整个资源目录；\n" +
                        "  · 或先用 --dry-run 列出内容、再用 --names / --containers 缩小范围；\n" +
                        "  · 确实需要整目录处理时，用脚本分批调用本引擎，每批控制在数十个资源包以内。\n" +
                        "确认机器内存足够时，可加 --allow-oversized-input 跳过本检查。");
                    return 4;
                }

                Events.Log("info", $"规模预估：{files.Length} 个文件 / {totalBytes / 1048576.0:F0} MB，" +
                                   $"预计峰值内存约 {estimateMb / 1024.0:F1} GB（可用 {availableMb / 1024.0:F1} GB）");
            }

            // ── 加载 ────────────────────────────────────────────────────────
            Events.Phase("load", "解析容器与资源包");

            // 过了规模闸门才建输出目录
            if (!options.DryRun) Directory.CreateDirectory(options.OutputDir);

            if (files.Length == 0)
            {
                Events.Phase("done", "完成");
                Events.Summary(audioExported, audioSkipped, audioExported + audioSkipped, sw.ElapsedMilliseconds);
                return 0;
            }
            var loadWatch = Stopwatch.StartNew();
            int lastReported = 0;

            Studio.assetsManager.Game = game;
            Studio.assetsManager.ResolveDependencies = options.ResolveDependencies;

            // 逐文件加载以便上报细粒度进度（大目录下第一次反馈可能是几十秒后，
            // 一次性 LoadFiles 会让前端长时间只看到 0%）
            for (int i = 0; i < files.Length; i++)
            {
                try
                {
                    Studio.assetsManager.LoadFiles(files[i]);
                }
                catch (Exception e)
                {
                    Logger.Error($"加载 {Path.GetFileName(files[i])} 失败: {e.Message}");
                }

                if (i - lastReported >= Math.Max(1, files.Length / 200))
                {
                    lastReported = i;
                    Events.Progress(i + 1, files.Length, "load");
                }
            }

            Events.Progress(files.Length, files.Length, "load");
            loadWatch.Stop();
            Events.Log("info", $"加载完成，用时 {loadWatch.ElapsedMilliseconds} ms，" +
                               $"SerializedFile {Studio.assetsManager.assetsFileList.Count} 个");

            // ── 过滤 ────────────────────────────────────────────────────────
            Events.Phase("filter", "按类型 / 名称 / 容器筛选资源");
            int counter = 0;
            Studio.BuildAssetData(classTypeFilter, options.NameFilters, options.ContainerFilters, ref counter);

            Events.Log("info", $"可导出资源 {Studio.exportableAssets.Count} 项");

            if (options.DryRun)
            {
                foreach (var asset in Studio.exportableAssets)
                {
                    Events.Asset(asset.Text, asset.TypeString, asset.FullSize, asset.Container, asset.SourcePath);
                }

                Events.Summary(0, 0, Studio.exportableAssets.Count, sw.ElapsedMilliseconds);
                return 0;
            }

            // ── 导出 ────────────────────────────────────────────────────────
            Events.Phase("export", "导出资源");

            foreach (var asset in Studio.exportableAssets)
            {
                Events.Asset(asset.Text, asset.TypeString, asset.FullSize, asset.Container, asset.SourcePath);
            }

            Studio.OnProgress = (current, total, stage) => Events.Progress(current, total, stage);
            ImageExtensions.PngZLibLevel = options.PngLevel;
            Studio.ExportAssets(options.OutputDir, Studio.exportableAssets, options.GroupAssets, options.ExportType,
                ResolveMirrorRoot(options));
            Studio.OnProgress = null;

            sw.Stop();
            Events.Phase("done", "完成");
            Events.Summary(Studio.LastExportedCount + audioExported,
                           Studio.LastSkippedCount + audioSkipped,
                           Studio.exportableAssets.Count + audioExported + audioSkipped,
                           sw.ElapsedMilliseconds);
            return 0;
        }

        // ─────────────────────────────────────────────────────────────────────
        // 辅助
        // ─────────────────────────────────────────────────────────────────────

        private static Game ResolveGame(string name)
        {
            if (string.IsNullOrWhiteSpace(name)) return GameManager.GetGame(GameType.GI);

            // 1) 精确匹配内部名（如 "GI"、"SR"）
            var byName = GameManager.GetGame(name);
            if (byName != null) return byName;

            // 2) 匹配显示名（如 "Live"、"Pack"），同显示名时优先 GI 主分组
            var byDisplay = GameManager.GetGames()
                .Where(g => string.Equals(g.DisplayName, name, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(g => g.Type.IsGI() ? 1 : 0)
                .FirstOrDefault();
            if (byDisplay != null) return byDisplay;

            // 3) 序号
            if (int.TryParse(name, out var idx))
            {
                try { return GameManager.GetGame(idx); } catch (ArgumentException) { }
            }

            return null;
        }

        private static void ListGames()
        {
            if (!Events.Ndjson)
            {
                Console.WriteLine("可用游戏标识（--game 取值）：");
                foreach (var g in GameManager.GetGames())
                {
                    Console.WriteLine($"  {g.Name,-28} {g.DisplayName}  [{g.Category}]");
                }
                return;
            }

            var items = GameManager.GetGames().Select(g => new
            {
                name = g.Name,
                display = g.DisplayName,
                category = g.Category.ToString(),
            });

            Console.WriteLine(JsonConvert.SerializeObject(new { type = "games", items }, Formatting.None));
        }

        /// <summary>
        /// 估算解析全部输入后的峰值内存（MB）。
        ///
        /// 模型来自实测：1 个 45 MB 资源包 → 579 MB，3 个 → 693 MB，5 个 → 1110 MB。
        /// 拟合为「固定基线约 400 MB + 输入体积 × 3」；系数取 3 偏保守，
        /// 宁可高估触发提示，也不要低估到把机器跑死。
        /// </summary>
        private static double EstimatePeakMemoryMb(int fileCount, long totalBytes)
        {
            const double baselineMb = 400.0;
            double perByte = 3.0 / 1048576.0;
            return baselineMb + totalBytes * perByte;
        }

        /// <summary>
        /// 求某个输入文件在镜像输出中的相对目录（不含盘符、去掉扩展名）。
        /// 不在基准目录下（或未启用镜像）时返回 null。
        /// </summary>
        private static string MirrorPathFor(string mirrorRoot, string file)
        {
            if (string.IsNullOrEmpty(mirrorRoot) || string.IsNullOrEmpty(file)) return null;
            try
            {
                var rel = Path.GetRelativePath(mirrorRoot, Path.GetFullPath(file));
                if (string.IsNullOrEmpty(rel) || rel.StartsWith("..")) return null;
                return Path.ChangeExtension(rel, null);
            }
            catch
            {
                return null;
            }
        }

        /// <summary>
        /// 计算镜像基准目录。
        ///
        /// 给了 --mirror-root 就直接用（分批调用时必须显式给：否则每批只会相对
        /// 本批文件的公共父目录镜像，不同批次落到不同层级，拼不回原来的结构）。
        /// 否则取所有输入的公共祖先目录。
        /// </summary>
        private static string ResolveMirrorRoot(Options o)
        {
            if (!o.MirrorStructure) return null;
            if (!string.IsNullOrEmpty(o.MirrorRoot)) return Path.GetFullPath(o.MirrorRoot);
            if (o.Inputs == null || o.Inputs.Length == 0) return null;

            // 目录输入直接以它为准；文件输入取其所在目录
            var starts = new List<string>();
            foreach (var input in o.Inputs)
            {
                try
                {
                    var full = Path.GetFullPath(input);
                    starts.Add(Directory.Exists(full) ? full : Path.GetDirectoryName(full));
                }
                catch { /* 无效路径忽略 */ }
            }

            starts.RemoveAll(string.IsNullOrEmpty);
            if (starts.Count == 0) return null;
            if (starts.Count == 1) return starts[0];

            // 多输入：逐段求公共前缀
            var split = starts.Select(p => p.Split(Path.DirectorySeparatorChar)).ToList();
            var common = new List<string>();
            for (int i = 0; ; i++)
            {
                string seg = null;
                foreach (var parts in split)
                {
                    if (i >= parts.Length) { seg = null; break; }
                    if (seg == null) seg = parts[i];
                    else if (!string.Equals(seg, parts[i], StringComparison.Ordinal)) { seg = null; break; }
                }
                if (seg == null) break;
                common.Add(seg);
            }

            var root = string.Join(Path.DirectorySeparatorChar, common);
            return string.IsNullOrEmpty(root) ? null : root;
        }

        /// <summary>
        /// 取文件的有效大小（跟随符号链接）。
        ///
        /// 必须显式解析链接：实测 .NET 的 <c>FileInfo.Length</c> 对符号链接返回的是
        /// **链接本身的大小**（一个 22 字节的链接指向 1 MB 文件，Length 报 22）。
        /// 若直接用它求和，把游戏目录做成软链的用户会得到「0 MB」的估算，
        /// 规模闸门形同虚设 —— 这正是我第一次写这道闸门时踩的坑。
        /// </summary>
        private static long GetEffectiveLength(string path)
        {
            try
            {
                var target = File.ResolveLinkTarget(path, returnFinalTarget: true);
                if (target is FileInfo fi) return fi.Length;
                return new FileInfo(path).Length;
            }
            catch
            {
                return 0;   // 取不到就按 0 计（宁可漏算也不因此中断）
            }
        }

        /// <summary>本机可用内存（MB）。取 .NET 判定的可用上限，拿不到时退回一个保守值。</summary>
        private static double GetAvailableMemoryMb()
        {
            try
            {
                var info = GC.GetGCMemoryInfo();
                if (info.TotalAvailableMemoryBytes > 0)
                {
                    return info.TotalAvailableMemoryBytes / 1048576.0;
                }
            }
            catch { /* 平台不支持时走默认值 */ }

            return 4096.0;   // 保守假设 4 GB
        }

        /// <summary>
        /// 判断文件是否为 Wwise 音频包（AKPK）。只读前 4 字节，不加载整个文件
        /// —— 音频包动辄上百 MB，先整包读进来再判断是浪费。
        /// </summary>
        private static bool IsAudioPackage(string path)
        {
            try
            {
                using var fs = File.OpenRead(path);
                Span<byte> magic = stackalloc byte[4];
                if (fs.Read(magic) != 4) return false;
                return magic[0] == (byte)'A' && magic[1] == (byte)'K'
                       && magic[2] == (byte)'P' && magic[3] == (byte)'K';
            }
            catch
            {
                return false;
            }
        }

        /// <summary>
        /// 导出 Wwise 音频包（.pck）。返回成功导出的媒体条数。
        /// </summary>
        private static (int Exported, int Skipped) ExtractAudioPackages(
            List<string> packages, string outputDir, string mirrorRoot, bool dryRun, bool decode)
        {
            Events.Phase("audio", dryRun ? "枚举 Wwise 音频包（试跑，不写盘）" : "导出 Wwise 音频包");
            int totalExported = 0;
            int totalSkipped = 0;

            foreach (var path in packages)
            {
                var name = Path.GetFileNameWithoutExtension(path);
                var fileInfo = new FileInfo(path);
                Events.Log("info", $"读取音频包 {name}（{fileInfo.Length / 1048576} MB）");

                byte[] data;
                try
                {
                    data = File.ReadAllBytes(path);
                }
                catch (Exception e)
                {
                    Events.Skipped(name, "AudioPackage", $"读取失败: {e.Message}");
                    continue;
                }

                // 镜像模式下音频也落到与游戏目录对应的位置（<out>/StreamingAssets/AudioAssets/BanksN/），
                // 否则全量解包时音视频与资源包会各用一套目录约定，找起来很割裂。
                string outDir;
                var mirrored = MirrorPathFor(mirrorRoot, path);
                outDir = mirrored != null
                    ? Path.Combine(outputDir, mirrored)
                    : Path.Combine(outputDir, "Audio", name);

                int lastPercent = -1;
                var result = WwiseAudioPackage.Extract(
                    data,
                    outDir,
                    name,
                    onProgress: (current, total) =>
                    {
                        var percent = total > 0 ? current * 100 / total : 0;
                        // 每个 bank 都上报会让事件洪泛，界面是按百分比推进的
                        if (percent != lastPercent)
                        {
                            lastPercent = percent;
                            Events.Progress(current, total, "audio");
                        }
                    },
                    dryRun: dryRun,
                    decode: decode);

                totalExported += result.MediaExported;
                totalSkipped += result.MediaSkipped;

                foreach (var written in result.Written)
                {
                    Events.Exported(Path.GetFileName(written), "AudioClip", written);
                }

                if (result.IndexPath != null)
                {
                    Events.Exported("index.json", "AudioIndex", result.IndexPath);
                }

                if (result.MediaExported == 0 && result.MediaSkipped == 0)
                {
                    Events.Skipped(name, "AudioPackage",
                        "未导出任何媒体：可能是纯事件库，或目录未通过完整性校验");
                }

                // 逐类汇总跳过原因 —— 否则「导出数变少」是个没有线索的现象
                if (result.SkipReasons != null)
                {
                    foreach (var (reason, count) in result.SkipReasons)
                    {
                        Events.Skipped(name, "AudioClip", $"{count} 条：{reason}");
                    }
                }

                // 编码分布对使用者有实际意义（决定产物是 .wav 还是 .wem）
                var codecSummary = string.Join("、", result.CodecHistogram.Select(kv => $"{kv.Key} {kv.Value}"));
                Events.Log("info", $"[音频] {name}: {result.BanksParsed} 个 bank，" +
                                   $"导出 {result.MediaExported} 条{(result.MediaSkipped > 0 ? $"，跳过 {result.MediaSkipped} 条" : "")}" +
                                   $"（{codecSummary}）");
            }

            return (totalExported, totalSkipped);
        }

        private static ClassIDType[] ApplyTypeFilter(string[] typeFilter)
        {
            // 先载入上游的默认类型表（决定「不指定 --types 时导出什么」）。
            // 注意不能用 SetTypes(null)：那会变成「全部可导出」，与上游行为不一致 ——
            // 例如 GameObject 在上游是「解析但不导出」，置空后会连容器对象一起导出。
            TypeFlags.SetTypes(
                JsonConvert.DeserializeObject<Dictionary<ClassIDType, (bool, bool)>>(ExportSettings.types));

            if (typeFilter == null || typeFilter.Length == 0)
            {
                return Array.Empty<ClassIDType>();
            }

            var list = new List<ClassIDType>();
            foreach (var raw in typeFilter)
            {
                var typeStr = raw;
                var flag = TypeFlag.Both;

                if (typeStr.Contains(':'))
                {
                    var parts = typeStr.Split(':');
                    typeStr = parts[0];
                    if (!Enum.TryParse<TypeFlag>(parts[1], true, out flag))
                    {
                        Logger.Error($"{raw} 的过滤标记无效，跳过");
                        continue;
                    }
                }

                if (!Enum.TryParse<ClassIDType>(typeStr, true, out var type))
                {
                    Logger.Error($"{typeStr} 不是有效的 ClassIDType，跳过");
                    continue;
                }

                TypeFlags.SetType(type, flag.HasFlag(TypeFlag.Parse), flag.HasFlag(TypeFlag.Export));
                list.Add(type);
            }

            // GameObject / Animator 导出时会把贴图与材质内嵌进模型文件，因此上游在这里
            // 把 Texture2D / Material 降级为「只解析不单独导出」，避免重复产出。
            //
            // 移植补丁：上游是无条件覆盖，于是 `--types Texture2D` 这种**显式**请求会被
            // 静默取消导出（贴图一张都不出，且没有任何提示）。这里改为「显式请求优先」——
            // 用户点名要的类型不参与降级，否则才沿用上游的内嵌语义。
            bool explicitlyRequested(ClassIDType t) => list.Contains(t);

            if (ClassIDType.GameObject.CanExport() || ClassIDType.Animator.CanExport())
            {
                if (!explicitlyRequested(ClassIDType.Texture2D))
                    TypeFlags.SetType(ClassIDType.Texture2D, true, false);

                if (!explicitlyRequested(ClassIDType.Material))
                    TypeFlags.SetType(ClassIDType.Material, true, false);
            }

            return list.ToArray();
        }

        private static string[] CollectFiles(string[] inputs)
        {
            var result = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (var input in inputs)
            {
                if (File.Exists(input))
                {
                    if (seen.Add(Path.GetFullPath(input))) result.Add(input);
                }
                else if (Directory.Exists(input))
                {
                    foreach (var f in Directory.EnumerateFiles(input, "*", SearchOption.AllDirectories))
                    {
                        // 跳过 macOS 元数据与临时文件，避免解析垃圾数据拖慢进度
                        var name = Path.GetFileName(f);
                        if (name.StartsWith("._", StringComparison.Ordinal) || name == ".DS_Store") continue;
                        if (seen.Add(Path.GetFullPath(f))) result.Add(f);
                    }
                }
                else
                {
                    Logger.Error($"输入路径不存在: {input}");
                }
            }

            result.Sort(StringComparer.OrdinalIgnoreCase);
            return result.ToArray();
        }

        /// <summary>
        /// PTADPCM 解码器自检。构造固定的人造帧（index=0，hist1=1000，hist2=500，
        /// 半字节序列为 0x12,0x34,...,0xF0 循环），输出解码样本供外部比对。
        /// </summary>
        private static int SelfTestPtAdpcm()
        {
            const int frameSize = 36;                     // 与实测原神资源一致
            var samplesPerFrame = PtAdpcmDecoder.SamplesPerFrame(frameSize);

            var frame = new byte[frameSize];
            // hist2 = 500, hist1 = 1000（小端 s16）
            frame[0] = 500 & 0xFF; frame[1] = (500 >> 8) & 0xFF;
            frame[2] = 1000 & 0xFF; frame[3] = (1000 >> 8) & 0xFF;
            frame[4] = 0;                                  // index
            for (int i = 5; i < frameSize; i++)
            {
                // 确定性的半字节图案，覆盖高低半字节与多个 index 跳变
                frame[i] = (byte)(((i * 0x12) & 0xF0) | ((i * 7) & 0x0F));
            }

            var decoded = PtAdpcmDecoder.Decode(frame, 1, frameSize);

            var payload = new System.Text.StringBuilder();
            payload.Append("{\"type\":\"selftest\",\"codec\":\"ptadpcm\",");
            payload.Append($"\"frameSize\":{frameSize},\"samplesPerFrame\":{samplesPerFrame},");
            payload.Append("\"frame\":\"");
            foreach (var b in frame) payload.Append(b.ToString("x2"));
            payload.Append("\",\"samples\":[");
            for (int i = 0; i < decoded.Length; i++)
            {
                if (i > 0) payload.Append(',');
                payload.Append(decoded[i]);
            }
            payload.Append("]}");

            Console.Out.WriteLine(payload.ToString());
            Console.Out.Flush();
            return 0;
        }

        private static void PrintUsage()
        {
            Console.Error.WriteLine(@"析构万理 · 解包引擎 (macOS)

用法:
  xigou <输入...> --output <目录> [选项]

输入:
  文件或目录，可给多个。目录会递归扫描。

选项:
  --output <目录>           导出目标目录（必填，除非用 --dry-run）
  --game <标识>             游戏标识，默认 GI。用 --list-games 查看全部
  --types <T1,T2>           只处理指定 ClassIDType，可加 :Parse / :Export / :Both
                            例: --types Texture2D,TextAsset:Export
                            注意：不指定则按内置默认表；指定后为**硬白名单** ——
                            例如未包含 AudioClip 时，Wwise 音频包（.pck）会被整包跳过。
  --names <正则>            名称过滤，可给多个
  --containers <正则>       容器路径过滤，可给多个
  --group-assets <模式>     输出分组: ByType | ByContainer | BySource | None
  --export-type <模式>      导出方式: Convert | Raw | Dump | JSON
  --model-format <格式>     模型格式: obj | gltf | glb
  --image-format <格式>     贴图格式: Png | Jpeg | Tga | Dds ...
  --unity-version <版本>    强制指定 Unity 版本（资源被裁剪时有用）
  --no-textures             不解码贴图，导出原始数据
  --no-audio                音频只导出原始 .wem，不做解码
  --resolve-dependencies    解析跨文件依赖（模型导出需要，但当前受上游数据兼容性限制）
  --png-level <0-9>         PNG 压缩级别（默认 1）。贴图导出耗时大头是 zlib 压缩，
                            调到 0 最快、体积最大；9 最慢最小
  --allow-oversized-input   跳过输入规模闸门（默认在预计耗尽内存时中止）
  --mirror-structure [根]   按源文件目录结构镜像输出（全量解包必需：否则 2000 个
                            资源包的内容会全部混在同一层目录里）
  --mirror-root <目录>      显式指定镜像基准目录（分批调用时必须给，
                            否则每批只会相对本批文件的公共目录镜像）
  --verbose, -v             输出 Verbose 级日志（排查导出失败时用）
  --selftest-ptadpcm        跑内置 PTADPCM 解码器自检后退出（供跨实现验证）
  --materials               额外导出材质 JSON
  --allow-duplicates        允许重名文件（自动加后缀而非跳过）
  --minimal-map             构建资源地图时只保留最小信息
  --dry-run                 只列出将导出的资源，不写盘
  --list-games              列出全部游戏标识后退出
  --text                    输出人类可读文本而非 NDJSON
  --silent                  只输出警告与错误
  -h, --help                显示本帮助
");
        }
    }

    /// <summary>命令行参数。</summary>
    public sealed class Options
    {
        public string[] Inputs = Array.Empty<string>();
        public string OutputDir = ".";
        public string GameName = "GI";
        public string[] TypeFilter = Array.Empty<string>();
        public Regex[] NameFilters = Array.Empty<Regex>();
        public Regex[] ContainerFilters = Array.Empty<Regex>();
        public AssetGroupOption GroupAssets = AssetGroupOption.ByType;
        public ExportType ExportType = ExportType.Convert;
        public ModelFormat ModelFormat = ModelFormat.Obj;
        public ImageFormat ImageFormat = ImageFormat.Png;
        public string UnityVersion = null;

        public bool ConvertTextures = true;
        public bool ConvertAudio = true;
        public bool ExportMaterials = false;
        public bool AllowDuplicates = false;
        public bool MinimalMap = true;
        public bool CollectAnimations = true;
        public bool ExportAnimations = true;

        public bool DryRun = false;

        /// <summary>
        /// 是否解析跨文件依赖。模型（GameObject / Animator）导出必须开启 ——
        /// 网格、材质、贴图通常与 GameObject 不在同一个资源包里，
        /// 关闭时 ModelConverter 只能拿到空引用。
        /// </summary>
        public bool ResolveDependencies = false;

        /// <summary>跳过输入规模闸门（默认会拒绝预计会耗尽内存的输入）。</summary>
        public bool AllowOversizedInput = false;

        /// <summary>按输入文件的目录结构镜像输出（全量解包时用）。</summary>
        public bool MirrorStructure = false;

        /// <summary>镜像的基准目录。为空时取所有输入的公共祖先目录。</summary>
        public string MirrorRoot = null;

        /// <summary>PNG 的 zlib 压缩级别（0–9）。默认 3；越高越小越慢。</summary>
        public int PngLevel = 1;
        public bool ListGames = false;

        /// <summary>
        /// 内置自检：用一个人造 PTADPCM 帧跑解码器并输出结果。
        ///
        /// 目的是让解码器可以被**跨实现**验证 —— 测试脚本用 JS 独立实现同一算法，
        /// 比对逐样本输出。这样音频解码的正确性不再依赖「本机是否装有原神资源包」，
        /// 也不会因为游戏版本更新导致黄金哈希失效。
        /// </summary>
        public bool SelfTestPtAdpcm = false;
        public bool ShowHelp = false;
        public bool Ndjson = true;
        public bool Silent = false;

        /// <summary>输出 Verbose 级日志（排查导出失败时用）。</summary>
        public bool Verbose = false;

        public static Options Parse(string[] args)
        {
            var o = new Options();
            var inputs = new List<string>();
            var types = new List<string>();
            var names = new List<string>();
            var containers = new List<string>();

            for (int i = 0; i < args.Length; i++)
            {
                var a = args[i];

                string Next(string flag)
                {
                    if (i + 1 >= args.Length)
                        throw new ArgumentException($"{flag} 需要一个参数值");
                    return args[++i];
                }

                switch (a)
                {
                    case "-h":
                    case "--help":
                        o.ShowHelp = true;
                        break;

                    case "--output":
                    case "-o":
                        o.OutputDir = Next(a);
                        break;

                    case "--game":
                        o.GameName = Next(a);
                        break;

                    case "--types":
                        types.AddRange(SplitCsv(Next(a)));
                        break;

                    case "--names":
                        names.Add(Next(a));
                        break;

                    case "--containers":
                        containers.Add(Next(a));
                        break;

                    case "--group-assets":
                        o.GroupAssets = ParseEnum<AssetGroupOption>(Next(a), AssetGroupOption.ByType, a);
                        break;

                    case "--export-type":
                        o.ExportType = ParseEnum<ExportType>(Next(a), ExportType.Convert, a);
                        break;

                    case "--model-format":
                        o.ModelFormat = ParseEnum<ModelFormat>(Next(a), ModelFormat.Obj, a);
                        break;

                    case "--png-level":
                        o.PngLevel = int.TryParse(Next(a), out var lvl) ? Math.Clamp(lvl, 0, 9) : 1;
                        break;

                    case "--image-format":
                        o.ImageFormat = ParseEnum<ImageFormat>(Next(a), ImageFormat.Png, a);
                        break;

                    case "--unity-version":
                        o.UnityVersion = Next(a);
                        break;

                    case "--no-textures":
                        o.ConvertTextures = false;
                        break;

                    case "--no-audio":
                        o.ConvertAudio = false;
                        break;

                    case "--no-animations":
                        o.ExportAnimations = false;
                        break;

                    case "--materials":
                        o.ExportMaterials = true;
                        break;

                    case "--allow-duplicates":
                        o.AllowDuplicates = true;
                        break;

                    case "--minimal-map":
                        o.MinimalMap = true;
                        break;

                    case "--dry-run":
                        o.DryRun = true;
                        break;

                    case "--resolve-dependencies":
                        o.ResolveDependencies = true;
                        break;

                    case "--allow-oversized-input":
                        o.AllowOversizedInput = true;
                        break;

                    case "--mirror-structure":
                        o.MirrorStructure = true;
                        if (i + 1 < args.Length && !args[i + 1].StartsWith("--"))
                        {
                            o.MirrorRoot = args[++i];
                        }
                        break;

                    case "--mirror-root":
                        o.MirrorRoot = args[++i];
                        o.MirrorStructure = true;
                        break;

                    case "--list-games":
                        o.ListGames = true;
                        break;

                    case "--selftest-ptadpcm":
                        o.SelfTestPtAdpcm = true;
                        break;

                    case "--text":
                        o.Ndjson = false;
                        break;

                    case "--silent":
                        o.Silent = true;
                        break;

                    case "--verbose":
                    case "-v":
                        o.Verbose = true;
                        break;

                    default:
                        if (a.StartsWith('-'))
                            throw new ArgumentException($"未知选项: {a}");
                        inputs.Add(a);
                        break;
                }
            }

            o.Inputs = inputs.ToArray();
            o.TypeFilter = types.ToArray();
            o.NameFilters = CompileRegexes(names);
            o.ContainerFilters = CompileRegexes(containers);

            // --list-games / --help 不需要输入与输出
            if (!o.ListGames && !o.ShowHelp && !o.SelfTestPtAdpcm)
            {
                if (o.Inputs.Length == 0)
                    throw new ArgumentException("至少需要一个输入路径");

                if (!o.DryRun && string.IsNullOrWhiteSpace(o.OutputDir))
                    throw new ArgumentException("必须指定 --output 导出目录");
            }

            return o;
        }

        private static IEnumerable<string> SplitCsv(string value)
            => value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        private static Regex[] CompileRegexes(List<string> patterns)
        {
            var list = new List<Regex>();
            foreach (var p in patterns)
            {
                try { list.Add(new Regex(p, RegexOptions.IgnoreCase | RegexOptions.Compiled)); }
                catch (ArgumentException e) { throw new ArgumentException($"正则无效 '{p}': {e.Message}"); }
            }
            return list.ToArray();
        }

        private static T ParseEnum<T>(string value, T fallback, string flag) where T : struct, Enum
        {
            if (Enum.TryParse<T>(value, true, out var result)) return result;
            throw new ArgumentException($"{flag} 的取值 '{value}' 无效，可选: {string.Join(" | ", Enum.GetNames<T>())}");
        }
    }
}
