using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace AnimeStudio
{
    /// <summary>
    /// FMOD FSB5 容器解析与转封装。
    ///
    /// 适用：Unity 自带的音频容器（大量 Unity 游戏，包括米哈游以外的作品）。
    ///      Genshin 的音频走 Wwise，见 <see cref="WwiseMedia"/>。
    ///
    /// 上游用 FMOD 原生库解码。这里改为纯托管：
    ///   * PCM8/16/24/32 → 直接补 WAV 头（无损，完全等价）
    ///   * MPEG           → 原始 MP3 帧原样导出（数据本来就是标准 MP3）
    ///   * VORBIS         → 重建 Ogg 容器后导出 .ogg（见 <see cref="RebuildOggVorbis"/>）
    ///   * 其余(GCADPCM/IMA/XMA/AT9/CELT...) → 返回 null，由调用方回退为导出原始 .fsb
    ///
    /// 结构参考：HearthSim/python-fsb5（FSB5 头 60 字节，采样头为位域打包的 u64）。
    /// </summary>
    public static class Fsb5File
    {
        private const string Magic = "FSB5";

        /// <summary>采样数据编码方式。数值与 FMOD 定义一致。</summary>
        public enum SoundFormat
        {
            None = 0,
            Pcm8 = 1,
            Pcm16 = 2,
            Pcm24 = 3,
            Pcm32 = 4,
            PcmFloat = 5,
            GcAdpcm = 6,
            ImaAdpcm = 7,
            Vag = 8,
            HeVag = 9,
            Xma = 10,
            Mpeg = 11,
            Celt = 12,
            At9 = 13,
            Xwma = 14,
            Vorbis = 15,
        }

        private enum ChunkType
        {
            Channels = 1,
            Frequency = 2,
            Loop = 3,
            XmaSeek = 6,
            DspCoeff = 7,
            XwmaData = 10,
            VorbisData = 11,
        }

        private static readonly int[] FrequencyTable =
        {
            0, 8000, 11000, 11025, 16000, 22050, 24000, 32000, 44100, 48000,
        };

        public sealed class Sample
        {
            public string Name;
            public int Frequency;
            public int Channels;
            public int DataOffset;
            public long SampleCount;
            public SoundFormat Mode;
            public byte[] Data;
            public uint? VorbisCrc32;
            public byte[] VorbisSetup;   // FSB5 本身不存 setup header，通常为 null
        }

        public sealed class Archive
        {
            public int Version;
            public long HeaderSize;
            public long SampleHeadersSize;
            public long NameTableSize;
            public long DataSize;
            public SoundFormat Mode;
            public List<Sample> Samples = new();
        }

        public static bool LooksLikeFsb5(byte[] data)
            => data != null && data.Length >= 60
               && data[0] == (byte)'F' && data[1] == (byte)'S'
               && data[2] == (byte)'B' && data[3] == (byte)'5';

        /// <summary>解析 FSB5。失败返回 null（调用方回退为原样导出）。</summary>
        public static Archive Parse(byte[] data)
        {
            if (!LooksLikeFsb5(data)) return null;

            try
            {
                var span = data.AsSpan();
                int p = 0;

                // ── 头 ──────────────────────────────────────────────────────
                var archive = new Archive
                {
                    Version = (int)ReadU32(span, ref p),
                    // 注意字段顺序：version 之后依次是 numSamples / sampleHeadersSize /
                    // nameTableSize / dataSize / mode / zero(8) / hash(16) / dummy(8)
                    // 其中 version 已在上面读取
                };

                int numSamples = (int)ReadU32(span, ref p);
                archive.SampleHeadersSize = ReadU32(span, ref p);
                archive.NameTableSize = ReadU32(span, ref p);
                archive.DataSize = ReadU32(span, ref p);
                archive.Mode = (SoundFormat)ReadU32(span, ref p);
                p += 8;   // zero
                p += 16;  // hash
                p += 8;   // dummy

                if (archive.Version == 0) p += 4; // 旧版多一个 unknown
                archive.HeaderSize = p;

                if (numSamples < 0 || numSamples > 1_000_000) return null;

                // ── 采样头 ──────────────────────────────────────────────────
                var samples = new List<Sample>(numSamples);
                for (int i = 0; i < numSamples; i++)
                {
                    if (p + 8 > span.Length) return null;

                    ulong raw = BinaryPrimitives.ReadUInt64LittleEndian(span.Slice(p));
                    p += 8;

                    bool nextChunk = (raw & 1) != 0;
                    int freqIndex = (int)((raw >> 1) & 0xF);
                    int channels = (int)((raw >> 5) & 1) + 1;
                    int dataOffset = (int)((raw >> 6) & 0x0FFFFFFF) * 16;
                    long sampleCount = (long)((raw >> 34) & 0x3FFFFFFF);

                    var sample = new Sample
                    {
                        Name = i.ToString("D4"),
                        Frequency = freqIndex,
                        Channels = channels,
                        DataOffset = dataOffset,
                        SampleCount = sampleCount,
                        Mode = archive.Mode,
                    };

                    // 元数据块链
                    while (nextChunk)
                    {
                        if (p + 4 > span.Length) return null;
                        uint chunkRaw = BinaryPrimitives.ReadUInt32LittleEndian(span.Slice(p));
                        p += 4;

                        nextChunk = (chunkRaw & 1) != 0;
                        int chunkSize = (int)((chunkRaw >> 1) & 0xFFFFFF);
                        int chunkType = (int)((chunkRaw >> 25) & 0x7F);

                        if (chunkSize < 0 || p + chunkSize > span.Length) return null;

                        switch ((ChunkType)chunkType)
                        {
                            case ChunkType.Frequency when chunkSize >= 4:
                                sample.Frequency = (int)BinaryPrimitives.ReadUInt32LittleEndian(span.Slice(p));
                                break;

                            case ChunkType.Channels when chunkSize >= 1:
                                sample.Channels = span[p];
                                break;

                            case ChunkType.VorbisData when chunkSize >= 4:
                                sample.VorbisCrc32 = BinaryPrimitives.ReadUInt32LittleEndian(span.Slice(p));
                                break;
                        }

                        p += chunkSize;
                    }

                    if (sample.Frequency < 1 || sample.Frequency >= FrequencyTable.Length) return null;
                    sample.Frequency = FrequencyTable[sample.Frequency];

                    samples.Add(sample);
                }

                // ── 名称表 ──────────────────────────────────────────────────
                if (archive.NameTableSize > 0 && p + numSamples * 4 <= span.Length)
                {
                    int nameTableStart = p;
                    for (int i = 0; i < numSamples; i++)
                    {
                        uint off = BinaryPrimitives.ReadUInt32LittleEndian(span.Slice(nameTableStart + i * 4));
                        int abs = nameTableStart + (int)off;
                        if (abs < 0 || abs >= span.Length) continue;
                        samples[i].Name = ReadCString(span, abs);
                    }
                }

                // ── 采样数据 ────────────────────────────────────────────────
                long dataStart = archive.HeaderSize + archive.SampleHeadersSize + archive.NameTableSize;
                for (int i = 0; i < numSamples; i++)
                {
                    long start = dataStart + samples[i].DataOffset;
                    long end = (i + 1 < numSamples) ? dataStart + samples[i + 1].DataOffset : dataStart + archive.DataSize;

                    if (start < 0 || end > span.Length || end < start)
                    {
                        samples[i].Data = Array.Empty<byte>();
                        continue;
                    }

                    samples[i].Data = span.Slice((int)start, (int)(end - start)).ToArray();
                }

                archive.Samples = samples;
                return archive;
            }
            catch (Exception e)
            {
                Logger.Verbose($"[Fsb5] 解析失败: {e.Message}");
                return null;
            }
        }

        /// <summary>
        /// 把 FSB5 的第 0 个子音频转为可播放格式。
        /// 返回 WAV / OGG / MP3 字节，无法处理时返回 null。
        /// </summary>
        public static byte[] ConvertToPlayable(byte[] data)
        {
            var archive = Parse(data);
            if (archive == null || archive.Samples.Count == 0) return null;

            return ConvertSampleToPlayable(archive.Samples[0]);
        }

        public static byte[] ConvertSampleToPlayable(Sample sample)
        {
            if (sample?.Data == null || sample.Data.Length == 0) return null;

            switch (sample.Mode)
            {
                case SoundFormat.Pcm8:
                    return WrapPcmAsWav(sample.Data, sample.Channels, sample.Frequency, 8);

                case SoundFormat.Pcm16:
                    return WrapPcmAsWav(sample.Data, sample.Channels, sample.Frequency, 16);

                case SoundFormat.Pcm24:
                    return WrapPcmAsWav(sample.Data, sample.Channels, sample.Frequency, 24);

                case SoundFormat.Pcm32:
                    return WrapPcmAsWav(sample.Data, sample.Channels, sample.Frequency, 32);

                case SoundFormat.Mpeg:
                    // FSB5 的 MPEG 采样数据就是标准 MP3 帧序列，原样导出即可播放
                    return sample.Data;

                case SoundFormat.Vorbis:
                    return RebuildOggVorbis(sample);

                default:
                    Logger.Verbose($"[Fsb5] 暂不支持的编码 {sample.Mode}，将原样导出");
                    return null;
            }
        }

        /// <summary>
        /// 重建 Ogg Vorbis 容器。
        ///
        /// 关键约束：FSB5 **不保存 Vorbis 的 setup header**，只在 VORBISDATA 元数据块里
        /// 存一个 CRC32。要还原完整的 Ogg 流，必须用该 CRC32 去查一张预先构建的
        /// “标准 setup header”表（这正是上游 python-fsb5 的做法）。
        ///
        /// 因此本实现在没有该表时无法重建 Ogg，会返回 null 并让调用方回退为导出原始
        /// .fsb。这是**有意为之的诚实降级**：与其拼出一个无法播放的文件，不如保留原始
        /// 数据并在日志里说明。
        /// 若后续需要补全，可把 python-fsb5 的 vorbis_headers 表移植进来（约数十 KB）。
        /// </summary>
        private static byte[] RebuildOggVorbis(Sample sample)
        {
            if (sample.VorbisSetup == null)
            {
                Logger.Verbose("[Fsb5] 缺少 Vorbis setup header 查询表，跳过 Ogg 重建（保留原始 .fsb）");
                return null;
            }

            using var ms = new MemoryStream();
            var ogg = new OggWriter(ms, serial: 0x5A17_0001);

            var idPacket = VorbisHeader.BuildIdHeader(sample.Channels, sample.Frequency, 0x100, 0x800);
            var commentPacket = VorbisHeader.BuildCommentHeader("析构万理 / SilverMoon Terminal");

            ogg.WritePacket(idPacket, 0, false);
            ogg.WritePacket(commentPacket, 0, false);
            ogg.WritePacket(sample.VorbisSetup, 0, false);

            foreach (var (packet, isLast) in EnumerateLengthPrefixedPackets(sample.Data))
            {
                ogg.WritePacket(packet, -1, isLast);
            }

            ogg.Finish();
            return ms.ToArray();
        }

        /// <summary>
        /// 遍历 Wwise/FSB 的音频包序列：每包前缀一个 u16 小端长度，长度为 0 表示结束。
        /// </summary>
        public static IEnumerable<(byte[] Packet, bool IsLast)> EnumerateLengthPrefixedPackets(byte[] data)
        {
            int p = 0;
            while (p + 2 <= data.Length)
            {
                int size = BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(p));
                p += 2;
                if (size == 0) break;
                if (p + size > data.Length) size = data.Length - p;

                var packet = new byte[size];
                Array.Copy(data, p, packet, 0, size);
                p += size;

                bool last = p + 2 > data.Length
                            || BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(p)) == 0;

                yield return (packet, last);
                if (last) break;
            }
        }

        /// <summary>给裸 PCM 数据补一个标准 44 字节 WAV 头。</summary>
        public static byte[] WrapPcmAsWav(byte[] pcm, int channels, int sampleRate, int bitsPerSample)
        {
            if (pcm == null) return null;
            channels = Math.Max(1, channels);
            bitsPerSample = bitsPerSample <= 0 ? 16 : bitsPerSample;

            int blockAlign = channels * bitsPerSample / 8;
            int byteRate = sampleRate * blockAlign;
            bool isFloat = bitsPerSample == 32;

            using var ms = new MemoryStream(44 + pcm.Length);
            using var w = new BinaryWriter(ms, Encoding.ASCII, leaveOpen: true);

            w.Write(Encoding.ASCII.GetBytes("RIFF"));
            w.Write(36 + pcm.Length);
            w.Write(Encoding.ASCII.GetBytes("WAVE"));

            w.Write(Encoding.ASCII.GetBytes("fmt "));
            w.Write(16);
            w.Write((short)(isFloat ? 3 : 1));   // 3 = IEEE float, 1 = PCM
            w.Write((short)channels);
            w.Write(sampleRate);
            w.Write(byteRate);
            w.Write((short)blockAlign);
            w.Write((short)bitsPerSample);

            w.Write(Encoding.ASCII.GetBytes("data"));
            w.Write(pcm.Length);
            w.Write(pcm);
            w.Flush();

            return ms.ToArray();
        }

        private static uint ReadU32(ReadOnlySpan<byte> span, ref int p)
        {
            var v = BinaryPrimitives.ReadUInt32LittleEndian(span.Slice(p));
            p += 4;
            return v;
        }

        private static string ReadCString(ReadOnlySpan<byte> span, int start)
        {
            int end = start;
            while (end < span.Length && span[end] != 0) end++;
            return Encoding.UTF8.GetString(span.Slice(start, end - start));
        }
    }
}
