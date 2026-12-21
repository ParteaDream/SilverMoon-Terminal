using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace AnimeStudio
{
    /// <summary>
    /// 音频包导出：<c>.pck</c> → 各 <c>.bnk</c> → 内嵌 WEM，并落盘。
    ///
    /// 这是原神音频的完整导出路径（Genshin 用 Wwise，不是 FMOD）：
    ///   <c>AudioAssets/Banks*.pck</c> → AKPK 目录 → <c>.bnk</c> → DIDX/DATA → WEM
    ///
    /// 产物布局：
    /// <code>
    /// &lt;输出目录&gt;/
    ///   banks/&lt;语言&gt;/&lt;bank序号&gt;_&lt;mediaId&gt;.wem    原始媒体（零损失）
    ///   index.json                                  每个媒体的元数据索引
    /// </code>
    ///
    /// 之所以连原始 <c>.wem</c> 一起导出并附索引：PTADPCM 与 Wwise Vorbis 都还没解码，
    /// 原始媒体是唯一无损且能被外部工具（vgmstream / foobar2000）直接使用的形态；
    /// 索引让上层界面不必重新解析资源包就能列出「这条音频是什么编码、多长、多少声道」。
    /// </summary>
    public static class WwiseAudioPackage
    {
        public sealed class ExtractResult
        {
            public int BanksParsed;
            public int MediaExported;
            public int MediaSkipped;
            public long BytesWritten;
            public Dictionary<string, int> CodecHistogram = new();
            public List<string> Written = new();
            public string IndexPath;

            /// <summary>跳过原因 → 次数（用于把「导出数变少」变成可定位的线索）。</summary>
            public Dictionary<string, int> SkipReasons;
        }

        public static bool LooksLikePackage(byte[] data) => AkpkArchive.LooksLikeAkpk(data);

        /// <summary>
        /// 从一个 .pck 中导出全部音频媒体。
        /// </summary>
        /// <param name="packageData">.pck 的完整字节</param>
        /// <param name="outputDir">输出根目录</param>
        /// <param name="packageName">用于命名子目录（一般是文件名）</param>
        /// <param name="onProgress">(已处理 bank 数, 总 bank 数)</param>
        public static ExtractResult Extract(
            byte[] packageData,
            string outputDir,
            string packageName,
            Action<int, int> onProgress = null,
            Func<bool> shouldCancel = null,
            bool dryRun = false,
            bool decode = true)
        {
            var result = new ExtractResult();
            var index = new JsonArray();

            var package = AkpkArchive.Parse(packageData);
            if (package == null)
            {
                Logger.Error($"[音频] {packageName} 不是可识别的 Wwise 包（AKPK），跳过");
                return result;
            }

            if (!package.Validated)
            {
                // 目录校验没过就不该继续 —— 偏移可能是错的，硬解会产出错位的垃圾
                Logger.Error($"[音频] {packageName} 的目录未通过完整性校验，为避免导出错位数据已跳过");
                return result;
            }

            var banksDir = Path.Combine(outputDir, "banks");
            if (!dryRun) Directory.CreateDirectory(banksDir);

            int total = package.Entries.Count;
            for (int i = 0; i < total; i++)
            {
                if (shouldCancel != null && shouldCancel())
                {
                    Logger.Info("[音频] 已取消");
                    break;
                }

                var entry = package.Entries[i];

                byte[] bankData;
                try
                {
                    bankData = new byte[entry.Size];
                    Array.Copy(packageData, entry.Offset, bankData, 0, entry.Size);
                }
                catch (Exception e)
                {
                    Logger.Verbose($"[音频] 读取 bank #{i} 失败: {e.Message}");
                    result.MediaSkipped++;
                    continue;
                }

                var bank = WwiseBank.Parse(bankData);
                result.BanksParsed++;

                if (bank == null || !bank.HasMedia)
                {
                    // 纯事件库（BKHD+HIRC）没有可导出的媒体，属正常情况
                    if (i % 64 == 0 || i == total - 1) onProgress?.Invoke(i + 1, total);
                    continue;
                }

                var langDir = Path.Combine(banksDir, Sanitize(entry.Language));
                if (!dryRun) Directory.CreateDirectory(langDir);

                foreach (var media in bank.Media)
                {
                    try
                    {
                        var wem = WwiseMedia.Parse(media.Data);
                        var codec = wem != null ? wem.CodecName : "unknown";

                        byte[] payload;
                        string filePath;
                        long written;

                        if (decode && wem != null && wem.FormatTag == WwiseMedia.FormatVorbis)
                        {
                            // ── Vorbis：走原生转码器 ─────────────────────────────
                            // ww2ogg 是「文件到文件」的转换器，因此这里让它在目标目录里
                            // 直接产出 .ogg（内部用 .part 后缀，失败不留半截文件）。
                            // 转码不可用或失败时回退为原始 .wem，保持「零损失」底线。
                            var target = Path.Combine(langDir, $"{i:D5}_{media.Id:X8}.ogg");
                            string vreason = null;
                            // 试跑模式不做转换（也不该因此被记成「失败」）
                            var converted = !dryRun && WwiseVorbisConverter.TryConvert(media.Data, target, out vreason);

                            if (converted)
                            {
                                payload = null;
                                filePath = target;
                                written = new FileInfo(target).Length;
                            }
                            else
                            {
                                // 转码器在、但这条流转不动 —— 这是**异常信号**，
                                // 不能像「本就不可解码」那样静默降级。
                                // 试跑模式跳过转换属正常，不记原因。
                                if (!dryRun && WwiseVorbisConverter.IsAvailable)
                                {
                                    result.MediaSkipped++;
                                    result.SkipReasons ??= new Dictionary<string, int>();
                                    var key = $"Vorbis 转码失败：{vreason}";
                                    result.SkipReasons[key] = result.SkipReasons.TryGetValue(key, out var c0) ? c0 + 1 : 1;
                                    Logger.Warning($"[音频] media 0x{media.Id:X8} {key}");
                                }
                                payload = media.Data;
                                filePath = Path.Combine(langDir, $"{i:D5}_{media.Id:X8}.wem");
                                written = payload.Length;
                                if (!dryRun) File.WriteAllBytes(filePath, payload);
                            }
                        }
                        else
                        {
                            var ext = decode && wem != null && WwiseMedia.IsDecodable(wem.FormatTag) ? ".wav" : ".wem";
                            if (ext == ".wav")
                            {
                                var wav = WwiseMedia.ConvertToPlayable(media.Data);
                                payload = wav ?? media.Data;
                                if (wav == null) ext = ".wem";
                            }
                            else
                            {
                                payload = media.Data;
                            }

                            filePath = Path.Combine(langDir, $"{i:D5}_{media.Id:X8}{ext}");
                            written = payload.Length;
                            if (!dryRun) File.WriteAllBytes(filePath, payload);
                        }

                        result.MediaExported++;
                        result.BytesWritten += written;
                        result.Written.Add(filePath);

                        if (!result.CodecHistogram.ContainsKey(codec)) result.CodecHistogram[codec] = 0;
                        result.CodecHistogram[codec]++;

                        if (index.Count < 20000)
                        {
                            index.Add(new JsonObject
                            {
                                ["bank"] = i,
                                ["bankOffset"] = entry.Offset,
                                ["language"] = entry.Language,
                                ["mediaId"] = $"0x{media.Id:X8}",
                                ["codec"] = codec,
                                ["sampleRate"] = wem?.SampleRate ?? 0,
                                ["channels"] = wem?.Channels ?? 0,
                                ["bytes"] = written,
                                ["file"] = Path.GetRelativePath(outputDir, filePath),
                            });
                        }
                    }
                    catch (Exception e)
                    {
                        // 用 Warning 而非 Verbose：成批跳过（实测一整包 628 条）属于异常信号，
                        // 藏在 Verbose 里会让「导出数变少」变成一个没有线索的现象。
                        result.MediaSkipped++;
                        result.SkipReasons ??= new Dictionary<string, int>();
                        // 带上首个栈帧：IndexOutOfRange 这类异常只看消息无法定位
                        var frame = (e.StackTrace ?? string.Empty)
                            .Split('\n')
                            .Select(l => l.Trim())
                            .FirstOrDefault(l => l.StartsWith("at ")) ?? "?";
                        var key = $"{e.GetType().Name}: {e.Message} @ {frame}";
                        result.SkipReasons[key] = result.SkipReasons.TryGetValue(key, out var c) ? c + 1 : 1;
                        Logger.Warning($"[音频] 导出 media 0x{media.Id:X8} 失败: {key}");
                    }
                }

                if (i % 16 == 0 || i == total - 1) onProgress?.Invoke(i + 1, total);
            }

            onProgress?.Invoke(total, total);

            // 索引：供界面直接列出音频清单，无需重新解析上百 MB 的资源包
            var indexObj = new JsonObject
            {
                ["package"] = packageName,
                ["banks"] = result.BanksParsed,
                ["media"] = result.MediaExported,
                ["skipped"] = result.MediaSkipped,
                ["codecs"] = new JsonObject(result.CodecHistogram.Select(
                    kv => new KeyValuePair<string, JsonNode>(kv.Key, JsonValue.Create(kv.Value)))),
                ["samples"] = index,
            };

            result.IndexPath = Path.Combine(outputDir, "index.json");
            if (dryRun) return result;
            File.WriteAllText(result.IndexPath,
                indexObj.ToJsonString(new JsonSerializerOptions
                {
                    WriteIndented = true,
                    Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
                }),
                new UTF8Encoding(false));

            Logger.Info($"[音频] {packageName}: 解析 {result.BanksParsed} 个 bank，" +
                        $"导出 {result.MediaExported} 条媒体（{string.Join(", ", result.CodecHistogram.Select(kv => $"{kv.Key} {kv.Value}"))}）");

            return result;
        }

        private static string Sanitize(string name)
        {
            if (string.IsNullOrEmpty(name)) return "default";
            var sb = new StringBuilder(name.Length);
            foreach (var c in name)
                sb.Append(char.IsLetterOrDigit(c) || c == '_' || c == '-' ? c : '_');
            return sb.ToString();
        }
    }
}
