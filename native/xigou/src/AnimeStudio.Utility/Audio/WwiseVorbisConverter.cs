using System;
using System.IO;
using System.Runtime.InteropServices;
using AnimeStudio.PInvoke;

namespace AnimeStudio;   // 与同目录其它音频类型保持一致（WwiseMedia/WwiseBank 都在 AnimeStudio 下）

/// <summary>
/// Wwise Vorbis（<c>wFormatTag = 0xFFFF</c>）→ 标准 Ogg Vorbis。
///
/// 背景：Wwise 的 Vorbis 是**私有打包格式** —— 码本不是标准 Vorbis 布局，
/// 而是从共享码本库里按 ID 引用、再逐位重建出来的，因此不能像 PTADPCM 那样
/// 在托管侧直接解码。这里复用 hcs64/ww2ogg 的参考实现（BSD 3-clause），
/// 编译成 <c>libAnimeStudio.Ww2Ogg.dylib</c> 后通过 P/Invoke 调用 ——
/// 与 Ooz / ACL 的处理方式一致。
///
/// 产出的 Ogg 是**完全标准**的：granule 位置已由内联的 revorb 逻辑补算，
/// 时长与拖动进度条都正常（未补算时 libsndfile 会报 duration: 0 samples）。
/// </summary>
public static class WwiseVorbisConverter
{
    private const string DllName = "AnimeStudio.Ww2Ogg";

    private static bool _preloaded;
    private static bool _available;
    private static string _codebooksDir;

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern int xigou_ww2ogg_convert(
        [MarshalAs(UnmanagedType.LPUTF8Str)] string wemPath,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string codebooksPath,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string oggPath);

    /// <summary>原生库与码本是否就绪。缺失时调用方应回退到导出原始 .wem。</summary>
    public static bool IsAvailable
    {
        get
        {
            EnsurePreloaded();
            return _available;
        }
    }

    /// <summary>不可用时的人类可读原因（用于跳过原因归因）。</summary>
    public static string UnavailableReason { get; private set; }

    private static void EnsurePreloaded()
    {
        if (_preloaded) return;
        _preloaded = true;

        try
        {
            DllLoader.PreloadDll(DllName);
        }
        catch (Exception e)
        {
            UnavailableReason = $"原生库加载失败：{e.Message}";
            return;
        }

        // 码本随产物分发（packed_codebooks*.bin），需与 dylib 同目录。
        // 允许用环境变量覆盖，便于测试与自定义部署。
        var dir = Environment.GetEnvironmentVariable("XIGOU_CODEBOOKS_DIR");
        if (string.IsNullOrEmpty(dir))
        {
            dir = Path.GetDirectoryName(typeof(WwiseVorbisConverter).Assembly.Location);
        }

        var aoTuV = Path.Combine(dir ?? ".", "packed_codebooks_aoTuV_603.bin");
        var standard = Path.Combine(dir ?? ".", "packed_codebooks.bin");

        if (File.Exists(aoTuV))
        {
            _codebooksDir = aoTuV;
        }
        else if (File.Exists(standard))
        {
            _codebooksDir = standard;
        }
        else
        {
            UnavailableReason = $"缺少打包码本（应在 {dir} 下找到 packed_codebooks*.bin）";
            return;
        }

        _available = true;
    }

    /// <summary>
    /// 把 .wem 字节转成标准 Ogg Vorbis。
    ///
    /// ww2ogg 本身是「文件到文件」的转换器（内部自行打开输入），因此这里需要落盘。
    /// 调用方传入的路径已经是最终产物所在目录，转换成功后会删除中间 .wem。
    /// </summary>
    /// <param name="wemBytes">原始媒体数据</param>
    /// <param name="finalOggPath">最终 .ogg 路径</param>
    /// <param name="reason">失败原因（成功时为 null）</param>
    /// <returns>是否转换成功</returns>
    public static bool TryConvert(byte[] wemBytes, string finalOggPath, out string reason)
    {
        reason = null;
        if (!IsAvailable)
        {
            reason = UnavailableReason ?? "原生转码库不可用";
            return false;
        }

        // 用 .part 后缀：转换中途失败时不会留下一个看起来正常、实际半截的 .ogg
        var partWem = finalOggPath + ".part.wem";
        var partOgg = finalOggPath + ".part.ogg";

        try
        {
            File.WriteAllBytes(partWem, wemBytes);

            var rc = xigou_ww2ogg_convert(partWem, _codebooksDir, partOgg);
            if (rc != 0)
            {
                reason = rc switch
                {
                    1 => "无法打开输入（转换器内部）",
                    2 => "不是受支持的 Wwise Vorbis 流",
                    3 => "无法写入输出文件",
                    4 => "码本或数据包重建失败（码本不匹配？）",
                    _ => $"转换器返回未知错误码 {rc}",
                };
                return false;
            }

            if (!File.Exists(partOgg) || new FileInfo(partOgg).Length == 0)
            {
                reason = "转换器未产出内容";
                return false;
            }

            // 原子替换：先删目标再移动，避免 Move 在已存在时抛异常
            if (File.Exists(finalOggPath)) File.Delete(finalOggPath);
            File.Move(partOgg, finalOggPath);
            return true;
        }
        catch (Exception e)
        {
            reason = $"{e.GetType().Name}: {e.Message}";
            return false;
        }
        finally
        {
            SafeDelete(partWem);
            SafeDelete(partOgg);
        }
    }

    private static void SafeDelete(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch
        {
            // 清理失败不应影响导出结果
        }
    }
}
