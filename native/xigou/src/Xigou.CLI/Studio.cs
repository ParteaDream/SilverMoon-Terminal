using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Converters;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using static AnimeStudio.Xigou.Exporter;
using System.Globalization;
using System.Xml;

namespace AnimeStudio.Xigou
{
    [Flags]
    public enum MapOpType
    {
        None,
        Load,
        CABMap,
        AssetMap = 4,
        Both = 8,
        All = Both | Load,
    }

    internal static class Studio
    {
        public static Game Game;

        /// <summary>
        /// 导出进度回调：参数为 (已处理, 总数, 阶段描述)。
        /// 由 <see cref="Program"/> 接到 <see cref="Events.Progress"/> 上以产生 NDJSON 进度事件。
        /// </summary>
        public static Action<int, int, string> OnProgress;

        /// <summary>本次导出实际写出的资源数（由 <see cref="ExportAssets"/> 填充）。</summary>
        public static int LastExportedCount;

        /// <summary>本次导出被跳过的资源数（由 <see cref="ExportAssets"/> 填充）。</summary>
        public static int LastSkippedCount;
        public static bool SkipContainer = false;
        public static AssetsManager assetsManager = new AssetsManager() { ResolveDependencies = false };
        public static AssemblyLoader assemblyLoader = new AssemblyLoader();
        public static List<AssetItem> exportableAssets = new List<AssetItem>();

        public static Dictionary<ulong, string> Paths {  get; set; } = new Dictionary<ulong, string>();
        public static List<string> PathStrings { get; set; } = new List<string>();
        public static List<string> VOStrings { get; set; } = new List<string>();
        public static List<string> EventStrings { get; set; } = new List<string>();

        public static int ExtractFolder(string path, string savePath)
        {
            int extractedCount = 0;
            var files = Directory.GetFiles(path, "*.*", SearchOption.AllDirectories);
            for (int i = 0; i < files.Length; i++)
            {
                var file = files[i];
                var fileOriPath = Path.GetDirectoryName(file);
                var fileSavePath = fileOriPath.Replace(path, savePath);
                extractedCount += ExtractFile(file, fileSavePath);
            }
            return extractedCount;
        }

        public static int ExtractFile(string[] fileNames, string savePath)
        {
            int extractedCount = 0;
            for (var i = 0; i < fileNames.Length; i++)
            {
                var fileName = fileNames[i];
                extractedCount += ExtractFile(fileName, savePath);
            }
            return extractedCount;
        }

        public static int ExtractFile(string fileName, string savePath)
        {
            int extractedCount = 0;
            var reader = new FileReader(fileName);
            reader = reader.PreProcessing(Game);
            if (reader.FileType == FileType.BundleFile)
                extractedCount += ExtractBundleFile(reader, savePath);
            else if (reader.FileType == FileType.WebFile)
                extractedCount += ExtractWebDataFile(reader, savePath);
            else if (reader.FileType == FileType.BlkFile)
                extractedCount += ExtractBlkFile(reader, savePath);
            else if (reader.FileType == FileType.BlockFile)
                extractedCount += ExtractBlockFile(reader, savePath);
            else
                reader.Dispose();
            return extractedCount;
        }

        private static int ExtractBundleFile(FileReader reader, string savePath)
        {
            Logger.Info($"Decompressing {reader.FileName} ...");
            try
            {
                var bundleFile = new BundleFile(reader, Game);
                reader.Dispose();
                if (bundleFile.fileList.Count > 0)
                {
                    var extractPath = Path.Combine(savePath, reader.FileName + "_unpacked");
                    return ExtractStreamFile(extractPath, bundleFile.fileList);
                }
            }
            catch (InvalidCastException)
            {
                Logger.Error($"Game type mismatch, Expected {nameof(Mr0k)} but got {Game.Name} ({Game.GetType().Name}) !!");
            }
            return 0;
        }

        private static int ExtractWebDataFile(FileReader reader, string savePath)
        {
            Logger.Info($"Decompressing {reader.FileName} ...");
            var webFile = new WebFile(reader);
            reader.Dispose();
            if (webFile.fileList.Count > 0)
            {
                var extractPath = Path.Combine(savePath, reader.FileName + "_unpacked");
                return ExtractStreamFile(extractPath, webFile.fileList);
            }
            return 0;
        }

        private static int ExtractBlkFile(FileReader reader, string savePath)
        {
            int total = 0;
            Logger.Info($"Decompressing {reader.FileName} ...");
            try
            {
                using var stream = BlkUtils.Decrypt(reader, (Blk)Game);
                do
                {
                    stream.Offset = stream.AbsolutePosition;
                    var dummyPath = Path.Combine(reader.FullPath, stream.AbsolutePosition.ToString("X8"));
                    var subReader = new FileReader(dummyPath, stream, true);
                    var subSavePath = Path.Combine(savePath, reader.FileName + "_unpacked");
                    switch (subReader.FileType)
                    {
                        case FileType.BundleFile:
                            total += ExtractBundleFile(subReader, subSavePath);
                            break;
                        case FileType.MhyFile:
                            total += ExtractMhyFile(subReader, subSavePath);
                            break;
                    }
                } while (stream.Remaining > 0);
            }
            catch (InvalidCastException)
            {
                Logger.Error($"Game type mismatch, Expected {nameof(Blk)} but got {Game.Name} ({Game.GetType().Name}) !!");
            }
            return total;
        }

        private static int ExtractBlockFile(FileReader reader, string savePath)
        {
            int total = 0;
            Logger.Info($"Decompressing {reader.FileName} ...");
            using var stream = new OffsetStream(reader.BaseStream, 0);
            do
            {
                stream.Offset = stream.AbsolutePosition;
                var subSavePath = Path.Combine(savePath, reader.FileName + "_unpacked");
                var dummyPath = Path.Combine(reader.FullPath, stream.AbsolutePosition.ToString("X8"));
                var subReader = new FileReader(dummyPath, stream, true);
                total += ExtractBundleFile(subReader, subSavePath);
            } while (stream.Remaining > 0);
            return total;
        }

        private static int ExtractMhyFile(FileReader reader, string savePath)
        {
            Logger.Info($"Decompressing {reader.FileName} ...");
            try
            {
                var mhy0File = new MhyFile(reader, (Mhy)Game);
                reader.Dispose();
                if (mhy0File.fileList.Count > 0)
                {
                    var extractPath = Path.Combine(savePath, reader.FileName + "_unpacked");
                    return ExtractStreamFile(extractPath, mhy0File.fileList);
                }
            }
            catch (InvalidCastException)
            {
                Logger.Error($"Game type mismatch, Expected {nameof(Mhy)} but got {Game.Name} ({Game.GetType().Name}) !!");
            }
            return 0;
        }

        private static int ExtractStreamFile(string extractPath, List<StreamFile> fileList)
        {
            int extractedCount = 0;
            foreach (var file in fileList)
            {
                var filePath = Path.Combine(extractPath, file.path);
                var fileDirectory = Path.GetDirectoryName(filePath);
                if (!Directory.Exists(fileDirectory))
                {
                    Directory.CreateDirectory(fileDirectory);
                }
                if (!File.Exists(filePath))
                {
                    using (var fileStream = File.Create(filePath))
                    {
                        file.stream.CopyTo(fileStream);
                    }
                    extractedCount += 1;
                }
                file.stream.Dispose();
            }
            return extractedCount;
        }

        public static void UpdateContainers()
        {
            if (exportableAssets.Count > 0)
            {
                Logger.Info("Updating Containers...");
                foreach (var asset in exportableAssets)
                {
                    if (int.TryParse(asset.Container, out var value))
                    {
                        var last = unchecked((uint)value);
                        var name = Path.GetFileNameWithoutExtension(asset.SourceFile.originalPath);
                        if (uint.TryParse(name, out var id))
                        {
                            var path = ResourceIndex.GetContainer(id, last);
                            if (!string.IsNullOrEmpty(path))
                            {
                                asset.Container = path;
                                if (asset.Type == ClassIDType.MiHoYoBinData)
                                {
                                    asset.Text = Path.GetFileNameWithoutExtension(path);
                                }
                            }
                        }
                    }
                }
                Logger.Info("Updated !!");
            }
        }

        public static void BuildAssetData(ClassIDType[] typeFilters, Regex[] nameFilters, Regex[] containerFilters, ref int i)
        {
            var objectAssetItemDic = new Dictionary<Object, AssetItem>();
            var mihoyoBinDataNames = new List<(PPtr<Object>, string)>();
            var containers = new List<(PPtr<Object>, string)>();
            foreach (var assetsFile in assetsManager.assetsFileList)
            {
                foreach (var asset in assetsFile.Objects)
                {
                    ProcessAssetData(asset, objectAssetItemDic, mihoyoBinDataNames, containers, ref i);
                }
            }
            foreach ((var pptr, var name) in mihoyoBinDataNames)
            {
                if (pptr.TryGet<MiHoYoBinData>(out var obj))
                {
                    var assetItem = objectAssetItemDic[obj];
                    if (int.TryParse(name, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var hash))
                    {
                        assetItem.Text = name;
                        assetItem.Container = hash.ToString();
                    }
                    else assetItem.Text = $"BinFile #{assetItem.m_PathID}";
                }
            }
            if (!SkipContainer)
            {
                foreach ((var pptr, var container) in containers)
                {
                    if (pptr.TryGet(out var obj))
                    {
                        objectAssetItemDic[obj].Container = container;
                    }
                }
                containers.Clear();
                if (Game.Type.IsGISubGroup())
                {
                    UpdateContainers();
                }
            }

            var matches = exportableAssets.Where(x =>
            {
                var isMatchRegex = nameFilters.IsNullOrEmpty() || nameFilters.Any(y => y.IsMatch(x.Text));
                var isFilteredType = typeFilters.IsNullOrEmpty() || typeFilters.Contains(x.Type);
                var isContainerMatch = containerFilters.IsNullOrEmpty() || containerFilters.Any(y => y.IsMatch(x.Container));
                return isMatchRegex && isFilteredType && isContainerMatch;
            }).ToArray();
            exportableAssets.Clear();
            exportableAssets.AddRange(matches);
        }

        public static void ProcessAssetData(Object asset, Dictionary<Object, AssetItem> objectAssetItemDic, List<(PPtr<Object>, string)> mihoyoBinDataNames, List<(PPtr<Object>, string)> containers, ref int i) 
        {
            var assetItem = new AssetItem(asset);
            objectAssetItemDic.Add(asset, assetItem);
            assetItem.UniqueID = "#" + i++;
            var exportable = false;
            switch (asset)
            {
                case GameObject m_GameObject:
                    exportable = ClassIDType.GameObject.CanExport() && m_GameObject.HasModel();
                    break;
                case Texture2D m_Texture2D:
                    if (!string.IsNullOrEmpty(m_Texture2D.m_StreamData?.path))
                        assetItem.FullSize = asset.byteSize + m_Texture2D.m_StreamData.size;
                    exportable = ClassIDType.Texture2D.CanExport();
                    break;
                case AudioClip m_AudioClip:
                    if (!string.IsNullOrEmpty(m_AudioClip.m_Source))
                        assetItem.FullSize = asset.byteSize + m_AudioClip.m_Size;
                    exportable = ClassIDType.AudioClip.CanExport();
                    break;
                case VideoClip m_VideoClip:
                    if (!string.IsNullOrEmpty(m_VideoClip.m_OriginalPath))
                        assetItem.FullSize = asset.byteSize + m_VideoClip.m_ExternalResources.m_Size;
                    exportable = ClassIDType.VideoClip.CanExport();
                    break;
                case MonoBehaviour m_MonoBehaviour:
                    exportable = ClassIDType.MonoBehaviour.CanExport();
                    break;
                case AssetBundle m_AssetBundle:
                    foreach (var m_Container in m_AssetBundle.m_Container)
                    {
                        string container = m_Container.Key;

                        if (ulong.TryParse(container, out var hash) && Paths.TryGetValue(hash, out var path))
                        {
                            container = path;
                        }
                        else if (hash == 0) //Allows HSR or other games with actual containers to extract byContainer, without needing my JSON, or other external files.
                        {
                            container = m_Container.Key;
                        }
                        else
                        {
                            container = null;
                        }

                        var preloadIndex = m_Container.Value.preloadIndex;
                        var preloadSize = m_Container.Value.preloadSize;
                        var preloadEnd = preloadIndex + preloadSize;

                        // 移植补丁：上游此处直接按声明的 preload 区间下标访问
                        // m_PreloadTable，未做边界检查。真实原神资源里存在
                        // preloadIndex + preloadSize 超出实际表长的情况（实测
                        // 00000890.blk 触发），会抛 ArgumentOutOfRangeException 并
                        // 中断整批导出。这里夹紧到实际表长：越界的条目本来就取不到
                        // 对应对象，跳过不影响容器名映射的正确性。
                        if (preloadIndex < 0) preloadIndex = 0;
                        if (preloadEnd > m_AssetBundle.m_PreloadTable.Count)
                        {
                            preloadEnd = m_AssetBundle.m_PreloadTable.Count;
                        }
                        for (int k = preloadIndex; k < preloadEnd; k++)
                        {
                            containers.Add((m_AssetBundle.m_PreloadTable[k], container));
                        }
                    }

                    exportable = ClassIDType.AssetBundle.CanExport();
                    break;
                case IndexObject m_IndexObject:
                    foreach (var index in m_IndexObject.AssetMap)
                    {
                        mihoyoBinDataNames.Add((index.Value.Object, index.Key));
                    }

                    exportable = ClassIDType.IndexObject.CanExport();
                    break;
                case ResourceManager m_ResourceManager:
                    foreach (var m_Container in m_ResourceManager.m_Container)
                    {
                        containers.Add((m_Container.Value, m_Container.Key));
                    }

                    exportable = ClassIDType.GameObject.CanExport();
                    break;
                case Mesh _ when ClassIDType.Mesh.CanExport():
                case TextAsset _ when ClassIDType.TextAsset.CanExport():
                case AnimationClip _ when ClassIDType.Font.CanExport():
                case Font _ when ClassIDType.GameObject.CanExport():
                case MovieTexture _ when ClassIDType.MovieTexture.CanExport():
                case Sprite _ when ClassIDType.Sprite.CanExport():
                case Material _ when ClassIDType.Material.CanExport():
                case MiHoYoBinData _ when ClassIDType.MiHoYoBinData.CanExport():
                case Shader _ when ClassIDType.Shader.CanExport():
                case Animator _ when ClassIDType.Animator.CanExport():
                    exportable = true;
                    break;
            }
            // In a scenario where a specific case doesn't exist, still allows export, without needing a class file for them.
            // Best used when --export_type Raw or Dump.
            if (!exportable && assetItem.Type.CanExport())
            {
                exportable = true;
            }
            if (assetItem.Text == "")
            {
                assetItem.Text = assetItem.TypeString + assetItem.UniqueID;
            }

            if (exportable)
            {
                exportableAssets.Add(assetItem);
            }
        }

        /// <param name="mirrorRoot">
        /// 非 null 时，每个资源的输出位置会加上「源文件相对于该根的目录」这一层。
        /// 用于全量解包：让输出结构与游戏目录一一对应，而不是把所有资源包的内容
        /// 全混在同一层里（实测 2000 个包混在一起后根本没法用）。
        /// </param>
        public static void ExportAssets(string savePath, List<AssetItem> toExportAssets, AssetGroupOption assetGroupOption, ExportType exportType, string mirrorRoot = null)
        {
            int toExportCount = toExportAssets.Count;
            int exportedCount = 0;
            int lastExportedCount = 0;
            int skippedCount = 0;
            // 内存观测。调用方（管理器）要靠它决定批次大小与并发度 ——
            // 导出期的内存与**输入体积不成比例**：实测 45 MB 的资源包峰值 3.9 GB，
            // 而同样这个包在不导出的 dry-run 下只要 0.5 GB，说明大头在导出阶段
            // （233 张 2048×2048 贴图的解码/编码缓冲），不是解析。
            //
            // 试过每 20 项强制 GC：实测 3965 MB，与不回收的 3984 MB 无差别 ——
            // 说明这些内存是**活跃引用**而非可回收垃圾，因此没有保留那段代码。
            long peakWorkingSetMb = 0;
            int sinceSample = 0;

            foreach (var asset in toExportAssets)
            {
                if (++sinceSample >= 20)
                {
                    sinceSample = 0;
                    var ws = Environment.WorkingSet / (1024 * 1024);
                    if (ws > peakWorkingSetMb) peakWorkingSetMb = ws;
                }
                // 镜像模式下，先按「源文件路径（含文件名）」下钻，再套用分组规则。
                //
                // 文件名也作为一层目录是刻意的：blocks/00 下有近 2000 个资源包，
                // 若只镜像到目录一级，所有包的贴图会全部堆进 blocks/00/Texture2D/，
                // 重名互相覆盖、单目录上万文件也没法浏览。加上包名这一层后，
                // 每个包的内容各自成目录，输出结构与游戏目录一一对应。
                var assetSavePath = savePath;
                if (mirrorRoot != null && asset.SourceFile != null)
                {
                    try
                    {
                        // originalPath 才是用户真正选中的那个包（.blk / .pck）；
                        // fullName 对于资源包内层是合成的「<目录>/CAB-xxx」，
                        // 单独用它会让 00000890.blk 在输出里凭空变成 CAB-17b8...，
                        // 用户没法把产物对应回自己选的包。
                        var src = !string.IsNullOrEmpty(asset.SourceFile.originalPath)
                            ? asset.SourceFile.originalPath
                            : asset.SourceFile.fullName;

                        if (!string.IsNullOrEmpty(src))
                        {
                            var rel = Path.GetRelativePath(mirrorRoot, src);
                            if (!string.IsNullOrEmpty(rel) && !rel.StartsWith(".."))
                            {
                                // 去掉扩展名作为目录名，如 .../blocks/00/00000890/
                                var parts = Path.ChangeExtension(rel, null);

                                // 一个资源包可含多个 CAB，彼此的资源可能重名，
                                // 因此把 CAB 名再作为一层，保证互不覆盖。
                                var cab = asset.SourceFile.fileName;
                                if (!string.IsNullOrEmpty(cab) &&
                                    !string.Equals(cab, Path.GetFileName(src), StringComparison.Ordinal))
                                {
                                    parts = Path.Combine(parts, cab);
                                }

                                assetSavePath = Path.Combine(savePath, parts);
                            }
                        }
                    }
                    catch
                    {
                        // 路径无法相对化（跨盘符等）时退回不镜像，不因此中断导出
                    }
                }

                string exportPath;
                switch (assetGroupOption)
                {
                    case AssetGroupOption.ByType: //type name
                        exportPath = Path.Combine(assetSavePath, asset.TypeString);
                        break;
                    case AssetGroupOption.ByContainer: //container path
                        if (!string.IsNullOrEmpty(asset.Container))
                        {
                            exportPath = Path.HasExtension(asset.Container) ? Path.Combine(assetSavePath, Path.GetDirectoryName(asset.Container)) : Path.Combine(assetSavePath, asset.Container);
                        }
                        else
                        {
                            exportPath = Path.Combine(assetSavePath, asset.TypeString);
                        }
                        break;
                    case AssetGroupOption.BySource: //source file
                        if (string.IsNullOrEmpty(asset.SourceFile.originalPath))
                        {
                            exportPath = Path.Combine(assetSavePath, asset.SourceFile.fileName + "_export");
                        }
                        else
                        {
                            exportPath = Path.Combine(assetSavePath, Path.GetFileName(asset.SourceFile.originalPath) + "_export", asset.SourceFile.fileName);
                        }
                        break;
                    default:
                        exportPath = assetSavePath;
                        break;
                }
                exportPath += Path.DirectorySeparatorChar;
                Logger.Info($"[{exportedCount}/{toExportCount}] Exporting {asset.TypeString}: {asset.Text}");
                OnProgress?.Invoke(exportedCount, toExportCount, asset.TypeString);
                try
                {
                    Exporter.ResetLastWrittenPath();
                    bool ok;
                    switch (exportType)
                    {
                        case ExportType.Raw:
                            ok = ExportRawFile(asset, exportPath);
                            break;
                        case ExportType.Dump:
                            ok = ExportDumpFile(asset, exportPath);
                            break;
                        case ExportType.Convert:
                            ok = ExportConvertFile(asset, exportPath);
                            break;
                        case ExportType.JSON:
                            ok = ExportJSONFile(asset, exportPath);
                            break;
                        default:
                            ok = false;
                            break;
                    }

                    if (ok)
                    {
                        exportedCount++;
                    }
                    else
                    {
                        // 导出方法返回 false 且没有抛异常 —— 上游在这里什么都不做，
                        // 结果是「资源数 5、导出 3、跳过 0」，两条无声消失。
                        // 这类「数字对不上但没有线索」的现象最难排查，因此显式归因。
                        skippedCount++;
                        var reason = File.Exists(Exporter.LastWrittenPath ?? string.Empty) ||
                                     Directory.Exists(Exporter.LastWrittenPath ?? string.Empty)
                            ? "同名文件已存在（加 --allow-duplicates 可保留全部，或换 --group-assets 分组方式）"
                            : "该资源无可导出数据（例如字体无字形数据、动画无曲线）";
                        Events.Skipped(asset.Text, asset.TypeString, reason);
                    }

                    // 只有真正写出文件时才上报；路径取 Exporter 记录的真实落盘位置，
                    // 而不是导出目录 —— 前端要靠它定位文件（贴图缩略图、文本预览）。
                    if (exportedCount > lastExportedCount)
                    {
                        lastExportedCount = exportedCount;
                        var writtenPath = Exporter.LastWrittenPath ?? exportPath;
                        Events.Exported(asset.Text, asset.TypeString, writtenPath);
                    }
                }
                catch (FileNotFoundException ex)
                {
                    // 流式贴图/音频的数据存放在独立的 .resS 资源文件里。只加载单个资源包时
                    // 该文件可能不在其中 —— 这是预期内情况，给出可操作的说明而不是堆栈。
                    skippedCount++;
                    Events.Skipped(asset.Text, asset.TypeString,
                        $"缺少流式资源文件（{ex.Message}）。请改为加载游戏资源目录，或一并载入包含该 .resS 的资源包。");
                }
                catch (EndOfStreamException)
                {
                    // 流式资源存在但长度不足：通常是资源包被分片（.split）而未合并，
                    // 或该资源的数据分布在未加载的其他分片里。
                    skippedCount++;
                    Events.Skipped(asset.Text, asset.TypeString,
                        "流式资源数据不完整（读取越界）。该资源包可能被分片存放，建议加载完整游戏资源目录。");
                }
                catch (NotSupportedException ex)
                {
                    skippedCount++;
                    Events.Skipped(asset.Text, asset.TypeString, ex.Message);
                }
                catch (Exception ex)
                {
                    skippedCount++;
                    // Events.Skipped 已经把原因带给界面并按类型聚合了，
                    // 这里再打一遍**完整堆栈**属于重复，而且一条就是十几行 ——
                    // 实测单个资源包几百条失败就能刷满终端。降到 Verbose，
                    // 且只留首个栈帧：定位「哪个类型不兼容」够用了。
                    Events.Skipped(asset.Text, asset.TypeString, ex.Message);
                    var frame = (ex.StackTrace ?? string.Empty)
                        .Split('\n')
                        .Select(l => l.Trim())
                        .FirstOrDefault(l => l.StartsWith("at ")) ?? "?";
                    Logger.Verbose($"Export {asset.Type}:{asset.Text} 失败  {ex.GetType().Name}: {ex.Message} @ {frame}");
                }
            }

            var finalWs = Environment.WorkingSet / (1024 * 1024);
            if (finalWs > peakWorkingSetMb) peakWorkingSetMb = finalWs;
            if (peakWorkingSetMb > 0)
            {
                Logger.Info($"导出峰值内存约 {peakWorkingSetMb} MB（共 {toExportCount} 项）。");
            }

            var statusText = exportedCount == 0 ? "Nothing exported." : $"Finished exporting {exportedCount} assets.";

            if (toExportCount > exportedCount)
            {
                statusText += $" {toExportCount - exportedCount} assets skipped (not extractable or files already exist)";
            }

            Logger.Info(statusText);

            // 把统计结果交给上层，供 NDJSON summary 事件上报
            LastExportedCount = exportedCount;
            LastSkippedCount = skippedCount;
        }

        public static void ExportAssetsMap(string savePath, List<AssetEntry> toExportAssets, string exportListName, ExportListType exportListType)
        {
            string filename;
            switch (exportListType)
            {
                case ExportListType.XML:
                    filename = Path.Combine(savePath, $"{exportListName}.xml");
                    var settings = new XmlWriterSettings() { Indent = true };
                    using (XmlWriter writer = XmlWriter.Create(filename, settings))
                    {
                        writer.WriteStartDocument();
                        writer.WriteStartElement("Assets");
                        writer.WriteAttributeString("filename", filename);
                        writer.WriteAttributeString("createdAt", DateTime.UtcNow.ToString("s"));
                        foreach (var asset in toExportAssets)
                        {
                            writer.WriteStartElement("Asset");
                            writer.WriteElementString("Name", asset.Name);
                            writer.WriteElementString("Container", asset.Container);
                            writer.WriteStartElement("Type");
                            writer.WriteAttributeString("id", ((int)asset.Type).ToString());
                            writer.WriteValue(asset.Type.ToString());
                            writer.WriteEndElement();
                            writer.WriteElementString("PathID", asset.PathID.ToString());
                            writer.WriteElementString("Source", asset.Source);
                            writer.WriteEndElement();
                        }
                        writer.WriteEndElement();
                        writer.WriteEndDocument();
                    }
                    break;
                case ExportListType.JSON:
                    filename = Path.Combine(savePath, $"{exportListName}.json");
                    using (StreamWriter file = File.CreateText(filename))
                    {
                        JsonSerializer serializer = new JsonSerializer() { Formatting = Newtonsoft.Json.Formatting.Indented };
                        serializer.Converters.Add(new StringEnumConverter());
                        serializer.Serialize(file, toExportAssets);
                    }
                    break;
            }

            var statusText = $"Finished exporting asset list with {toExportAssets.Count()} items.";

            Logger.Info(statusText);

            Logger.Info($"AssetMap build successfully !!");
        }

        public static TypeTree MonoBehaviourToTypeTree(MonoBehaviour m_MonoBehaviour)
        {
            return m_MonoBehaviour.ConvertToTypeTree(assemblyLoader);
        }
    }
}
