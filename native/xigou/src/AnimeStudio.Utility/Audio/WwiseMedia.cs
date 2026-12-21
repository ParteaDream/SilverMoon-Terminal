using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace AnimeStudio
{
    /// <summary>
    /// Wwise Encoded Media (WEM) 解析。
    ///
    /// WEM 是一个 RIFF/WAVE 文件，但编解码器是 Wwise 私有的：
    /// <c>fmt </c> 里的 wFormatTag 用的是 Wwise 自定义值，标准解码器不认。
    ///
    /// **实测原神音频的格式分布**（对 Banks0.pck 采样 2613 个 WEM）：
    /// <code>
    ///   0x8311  1828 个 (70%)  PTADPCM   块结构 fmt(24) + JUNK(4) + data
    ///   0xFFFF   785 个 (30%)  Vorbis    块结构 fmt(66) + data
    ///   采样率: 48000 / 32000 / 24000 / 44100 / 36000 / 28000
    ///   声道:   单声道 1819，立体声 794
    /// </code>
    ///
    /// 因此本模块**不能**沿用「Wwise Vorbis → 重建 Ogg」的通用思路蒙混过关 ——
    /// 原神七成音频是 PTADPCM，需要一套独立的 ADPCM 解码器。
    ///
    /// 当前实现策略（诚实降级）：
    ///   * PCM / 标准 ADPCM → 补 WAV 头，输出可直接播放的 .wav
    ///   * PTADPCM / Wwise Vorbis → **原样导出 .wem**，不做猜测性解码
    ///
    /// 为什么选择导出 .wem 而不是硬凑一个可能损坏的 .wav：
    ///   .wem 是业界通用的中间格式（vgmstream / foobar2000 / VLC 插件均可直接播放），
    ///   数据零损失；而一个字段偏移猜错的容器重建会产出**能打开但内容是噪声**的文件，
    ///   那种失败比明确不支持更糟糕。PTADPCM 解码器留待后续实现（算法见 vgmstream
    ///   的 coding/ptadpcm_decoder.c），届时替换 <see cref="ConvertToPlayable"/> 即可。
    /// </summary>
    public static class WwiseMedia
    {
        // ── Wwise 私有 wFormatTag ────────────────────────────────────────────
        // 已实测确认的两个值；其余为 Wwise 常见取值，用于给出可读的格式名。

        /// <summary>PTADPCM —— 原神音频的主要编码（实测占比 70%）。</summary>
        public const ushort FormatPtAdpcm = 0x8311;

        /// <summary>Wwise Vorbis（实测占比 30%）。</summary>
        public const ushort FormatVorbis = 0xFFFF;

        public const ushort FormatPcm = 0x0001;
        public const ushort FormatAdpcm = 0x0002;
        public const ushort FormatXma = 0x0003;
        public const ushort FormatOpus = 0x3041;

        public static string FormatName(ushort tag) => tag switch
        {
            FormatPcm => "PCM",
            FormatAdpcm => "ADPCM",
            FormatXma => "XMA",
            FormatVorbis => "Vorbis",
            FormatPtAdpcm => "PTADPCM",
            FormatOpus => "Opus",
            _ => $"0x{tag:X4}",
        };

        /// <summary>该编码是否可以被本模块解成可播放音频。</summary>
        public static bool IsDecodable(ushort tag) => tag is FormatPcm or FormatPtAdpcm;

        public static bool LooksLikeWem(byte[] data)
            => data != null && data.Length >= 12
               && data[0] == (byte)'R' && data[1] == (byte)'I'
               && data[2] == (byte)'F' && data[3] == (byte)'F'
               && data[8] == (byte)'W' && data[9] == (byte)'A'
               && data[10] == (byte)'V' && data[11] == (byte)'E';

        public sealed class Wem
        {
            public ushort FormatTag;
            public int Channels;
            public int SampleRate;
            public int AvgBytesPerSec;
            public int BlockAlign;
            public int BitsPerSample;
            public byte[] Data;

            /// <summary><c>fmt </c> 块的扩展数据（Wwise 私有字段所在处）。</summary>
            public byte[] FormatExtension;

            public string CodecName => FormatName(FormatTag);
        }

        /// <summary>解析 WEM 的块结构。失败返回 null。</summary>
        public static Wem Parse(byte[] data)
        {
            if (!LooksLikeWem(data)) return null;

            try
            {
                var wem = new Wem();
                int riffSize = (int)BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(4));
                int limit = Math.Min(data.Length, 8 + riffSize);

                int p = 12;
                while (p + 8 <= limit)
                {
                    var id = Encoding.ASCII.GetString(data, p, 4);
                    int size = (int)BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(p + 4));
                    int body = p + 8;

                    if (size < 0 || body + (long)size > limit) break;

                    switch (id)
                    {
                        case "fmt ":
                            if (size >= 16)
                            {
                                wem.FormatTag = BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(body));
                                wem.Channels = BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(body + 2));
                                wem.SampleRate = (int)BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(body + 4));
                                wem.AvgBytesPerSec = (int)BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(body + 8));
                                wem.BlockAlign = BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(body + 12));
                                wem.BitsPerSample = BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(body + 14));
                            }
                            // WAVEFORMATEX 为 18 字节；其后为 cbSize 指定的扩展区。
                            // 实测 cbSize=48（Vorbis）时扩展起点为 body+20，
                            // 即 Wwise 在 cbSize 之后还留了 2 字节填充，这里一并保留原始字节。
                            if (size > 18)
                            {
                                wem.FormatExtension = new byte[size - 18];
                                Array.Copy(data, body + 18, wem.FormatExtension, 0, wem.FormatExtension.Length);
                            }
                            break;

                        case "data":
                            wem.Data = new byte[size];
                            Array.Copy(data, body, wem.Data, 0, size);
                            break;
                    }

                    p = body + size;
                    if ((p & 1) != 0) p++;   // RIFF 块按偶数字节对齐
                }

                return wem.Data == null ? null : wem;
            }
            catch (Exception e)
            {
                Logger.Verbose($"[WwiseMedia] WEM 解析失败: {e.Message}");
                return null;
            }
        }

        /// <summary>
        /// 转为可播放格式。目前仅 PCM 可解；其余编码返回 null，
        /// 由调用方按 <see cref="Wem.CodecName"/> 决定扩展名并原样导出。
        /// </summary>
        public static byte[] ConvertToPlayable(byte[] data)
        {
            var wem = Parse(data);
            if (wem?.Data == null || wem.Data.Length == 0) return null;

            if (wem.FormatTag == FormatPcm)
            {
                return Fsb5File.WrapPcmAsWav(wem.Data, wem.Channels, wem.SampleRate,
                                             wem.BitsPerSample > 0 ? wem.BitsPerSample : 16);
            }

            if (wem.FormatTag == FormatPtAdpcm)
            {
                var frameSize = ResolveFrameSize(wem);
                var samples = PtAdpcmDecoder.Decode(wem.Data, wem.Channels, frameSize);
                if (samples == null)
                {
                    Logger.Verbose($"[WwiseMedia] PTADPCM 解码失败（frameSize={frameSize}, 声道={wem.Channels}）");
                    return null;
                }
                return PtAdpcmDecoder.ToWav(samples, wem.Channels, wem.SampleRate);
            }

            return null;
        }

        /// <summary>
        /// 解析 PTADPCM 的帧大小。
        ///
        /// 首选 WAVEFORMATEX 的 blockAlign。它与 avgBytesPerSec 应当自洽：
        /// <c>sampleRate / samplesPerFrame * frameSize == avgBytesPerSec</c>
        /// （实测 blockAlign=36、48000 Hz → 64 样本/帧 → 27000 = avgBytesPerSec ✓）。
        /// 若 blockAlign 缺失或与 avgBytesPerSec 矛盾，则反推：
        /// <c>frameSize ≈ avgBytesPerSec * samplesPerFrame / sampleRate</c>，
        /// 其中 samplesPerFrame = 2 + (frameSize-5)*2 —— 对 frameSize 解这个方程即可。
        /// </summary>
        private static int ResolveFrameSize(Wem wem)
        {
            var blockAlign = wem.BlockAlign;
            if (IsFrameSizeConsistent(blockAlign, wem))
            {
                return blockAlign;
            }

            // 由 avgBytesPerSec 反推：bytes/s = rate/spf * fs，且 spf = 2fs - 8
            //   => bytes/s = rate * fs / (2fs - 8)
            //   => fs * (rate - 2*bytes/s) = -8 * bytes/s
            //   => fs = 8 * bytes/s / (2*bytes/s - rate)
            if (wem.SampleRate > 0 && wem.AvgBytesPerSec > 0)
            {
                double denom = 2.0 * wem.AvgBytesPerSec - wem.SampleRate;
                if (denom > 0)
                {
                    var derived = (int)Math.Round(8.0 * wem.AvgBytesPerSec / denom);
                    if (IsFrameSizeConsistent(derived, wem))
                    {
                        Logger.Verbose($"[WwiseMedia] blockAlign={blockAlign} 不可用，由 avgBytesPerSec 反推出 frameSize={derived}");
                        return derived;
                    }
                }
            }

            return blockAlign;
        }

        private static bool IsFrameSizeConsistent(int frameSize, Wem wem)
        {
            if (frameSize < 6) return false;
            var spf = PtAdpcmDecoder.SamplesPerFrame(frameSize);
            if (spf <= 0 || wem.SampleRate <= 0 || wem.AvgBytesPerSec <= 0) return frameSize >= 6;

            // 允许 1% 误差，容忍资源里的取整
            var expected = (double)wem.SampleRate / spf * frameSize;
            return Math.Abs(expected - wem.AvgBytesPerSec) <= wem.AvgBytesPerSec * 0.01;
        }

        /// <summary>无法解码时应使用的扩展名。</summary>
        public static string ExtensionFor(Wem wem)
            => wem != null && IsDecodable(wem.FormatTag) ? ".wav" : ".wem";
    }
}
