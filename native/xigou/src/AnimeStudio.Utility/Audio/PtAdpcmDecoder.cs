using System;
using System.Buffers.Binary;

namespace AnimeStudio
{
    /// <summary>
    /// Wwise PTADPCM（"Platinum" ADPCM）解码器。
    ///
    /// 这是**原神音频的主要编码** —— 实测 Banks0.pck 采样 2613 条媒体中，
    /// 1828 条（70%）是 PTADPCM（wFormatTag = 0x8311）。
    ///
    /// 算法为 IMA-ADPCM 的变体：把「步长」与「下一个 index」预先算成一张
    /// [16][16][2] 查表，解码时只需一次查表 + 一次二阶线性预测。
    /// 参考实现：vgmstream 的 <c>src/coding/ptadpcm_decoder.c</c>（逆向自 Wwise 二进制）。
    ///
    /// 帧结构（每帧 <c>frameSize</c> 字节，帧内为单声道）：
    /// <code>
    ///   +0x00  s16 LE   hist2     较早的历史样本
    ///   +0x02  s16 LE   hist1     较新的历史样本
    ///   +0x04  u8       index     查表下标（0..12，超出按 12 处理）
    ///   +0x05  ...      4bit 半字节序列，**低半字节在前**
    /// </code>
    ///
    /// 每帧产出 <c>2 + (frameSize - 5) * 2</c> 个样本。
    /// <c>frameSize</c> 取 WAVEFORMATEX 的 <c>blockAlign</c>；该值与
    /// <c>avgBytesPerSec</c> 自洽，可据此交叉校验（实测：blockAlign=36、
    /// 采样率 48000 → 每帧 64 样本 → 48000/64*36 = 27000 = avgBytesPerSec ✓）。
    ///
    /// 多声道：按「帧」交错 —— frame0.ch0, frame0.ch1, frame1.ch0, ...
    /// （见 vgmstream 的 <c>ptadpcm_bytes_to_samples</c>：字节数除以
    /// <c>channels * frameSize</c> 得到帧数。）
    /// </summary>
    public static class PtAdpcmDecoder
    {
        /// <summary>帧头长度：hist2(2) + hist1(2) + index(1)。</summary>
        private const int HeaderSize = 5;

        /// <summary>
        /// 查表：<c>[index][nibble] → (步长, 下一个 index)</c>。
        /// index 从未超过 11（表内第二列最大值为 11），12..15 行为全零的填充，
        /// 与参考实现保持一致 —— 那里的钳位 <c>if (index &gt; 12) index = 12</c>
        /// 只是防御性写法。
        /// </summary>
        private static readonly int[,] Step = new int[16, 16];
        private static readonly int[,] NextIndex = new int[16, 16];

        static PtAdpcmDecoder()
        {
            int[][] raw =
            {
                new[]{-14,2,-10,2,-7,1,-5,1,-3,0,-2,0,-1,0,0,0,0,0,1,0,2,0,3,0,5,1,7,1,10,2,14,2},
                new[]{-28,3,-20,3,-14,2,-10,2,-7,1,-5,1,-3,1,-1,0,1,0,3,1,5,1,7,1,10,2,14,2,20,3,28,3},
                new[]{-56,4,-40,4,-28,3,-20,3,-14,2,-10,2,-6,2,-2,1,2,1,6,2,10,2,14,2,20,3,28,3,40,4,56,4},
                new[]{-112,5,-80,5,-56,4,-40,4,-28,3,-20,3,-12,3,-4,2,4,2,12,3,20,3,28,3,40,4,56,4,80,5,112,5},
                new[]{-224,6,-160,6,-112,5,-80,5,-56,4,-40,4,-24,4,-8,3,8,3,24,4,40,4,56,4,80,5,112,5,160,6,224,6},
                new[]{-448,7,-320,7,-224,6,-160,6,-112,5,-80,5,-48,5,-16,4,16,4,48,5,80,5,112,5,160,6,224,6,320,7,448,7},
                new[]{-896,8,-640,8,-448,7,-320,7,-224,6,-160,6,-96,6,-32,5,32,5,96,6,160,6,224,6,320,7,448,7,640,8,896,8},
                new[]{-1792,9,-1280,9,-896,8,-640,8,-448,7,-320,7,-192,7,-64,6,64,6,192,7,320,7,448,7,640,8,896,8,1280,9,1792,9},
                new[]{-3584,10,-2560,10,-1792,9,-1280,9,-896,8,-640,8,-384,8,-128,7,128,7,384,8,640,8,896,8,1280,9,1792,9,2560,10,3584,10},
                new[]{-7168,11,-5120,11,-3584,10,-2560,10,-1792,9,-1280,9,-768,9,-256,8,256,8,768,9,1280,9,1792,9,2560,10,3584,10,5120,11,7168,11},
                new[]{-14336,11,-10240,11,-7168,11,-5120,11,-3584,10,-2560,10,-1536,10,-512,9,512,9,1536,10,2560,10,3584,10,5120,11,7168,11,10240,11,14336,11},
                new[]{-28672,11,-20480,11,-14336,11,-10240,11,-7168,11,-5120,11,-3072,11,-1024,10,1024,10,3072,11,5120,11,7168,11,10240,11,14336,11,20480,11,28672,11},
            };

            for (int r = 0; r < 12; r++)
            {
                for (int n = 0; n < 16; n++)
                {
                    Step[r, n] = raw[r][n * 2];
                    NextIndex[r, n] = raw[r][n * 2 + 1];
                }
            }
        }

        /// <summary>每帧产出的样本数。frameSize &lt; 6 时无有效样本。</summary>
        public static int SamplesPerFrame(int frameSize)
            => frameSize < HeaderSize + 1 ? 0 : 2 + (frameSize - HeaderSize) * 2;

        /// <summary>
        /// 由数据长度推算声道数下的总样本数（每声道）。
        /// </summary>
        public static long ExpectedSamples(long dataBytes, int channels, int frameSize)
        {
            if (channels <= 0 || frameSize <= 0 || SamplesPerFrame(frameSize) == 0) return 0;
            return (dataBytes / ((long)channels * frameSize)) * SamplesPerFrame(frameSize);
        }

        /// <summary>
        /// 解码为交错 PCM16。
        /// </summary>
        /// <param name="data">裸媒体数据（WEM 的 data 块内容）</param>
        /// <param name="channels">声道数（1 或 2）</param>
        /// <param name="frameSize">帧大小，取 WAVEFORMATEX 的 blockAlign</param>
        /// <returns>交错 PCM16 样本；参数非法时返回 null</returns>
        public static short[] Decode(byte[] data, int channels, int frameSize)
        {
            if (data == null || data.Length == 0) return null;
            if (channels <= 0 || channels > 8) return null;
            if (frameSize < HeaderSize + 1) return null;

            int samplesPerFrame = SamplesPerFrame(frameSize);
            long frames = data.Length / ((long)channels * frameSize);
            if (frames <= 0) return null;

            long totalPerChannel = frames * samplesPerFrame;
            if (totalPerChannel > int.MaxValue / channels) return null;   // 防御：异常大的声明

            var output = new short[totalPerChannel * channels];

            for (long f = 0; f < frames; f++)
            {
                for (int ch = 0; ch < channels; ch++)
                {
                    long frameOffset = (f * channels + ch) * frameSize;
                    // 该帧第一个样本在交错数组里的下标
                    long baseIndex = (f * samplesPerFrame) * channels + ch;
                    DecodeFrame(data, (int)frameOffset, frameSize, samplesPerFrame,
                                output, baseIndex, channels);
                }
            }

            return output;
        }

        /// <summary>
        /// 解码单帧。
        ///
        /// 输出按「样本序号 → 交错下标」显式定位：<c>base + s * channels</c>。
        /// 早期版本用一个自增游标，在立体声下会与声道推进互相干扰而越界 ——
        /// 显式下标虽然多一步乘法，但不存在这类隐患。
        /// </summary>
        private static void DecodeFrame(byte[] data, int offset, int frameSize, int samplesPerFrame,
                                        short[] output, long baseIndex, int channels)
        {
            // ── 帧头 ──────────────────────────────────────────────────────
            short hist2 = (short)BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(offset));
            short hist1 = (short)BinaryPrimitives.ReadUInt16LittleEndian(data.AsSpan(offset + 2));
            int index = data[offset + 4];
            if (index > 12) index = 12;

            // 头两个样本直接来自帧头
            WriteSample(output, baseIndex + 0L * channels, hist2);
            WriteSample(output, baseIndex + 1L * channels, hist1);

            // ── 半字节解码 ────────────────────────────────────────────────
            int nibbleCount = samplesPerFrame - 2;
            for (int i = 0; i < nibbleCount; i++)
            {
                int byteIndex = offset + HeaderSize + (i >> 1);
                if (byteIndex >= offset + frameSize || byteIndex >= data.Length) break;

                byte packed = data[byteIndex];
                // 低半字节在前
                int nibble = (i & 1) == 0 ? (packed & 0x0F) : ((packed >> 4) & 0x0F);

                int step = Step[index, nibble];
                index = NextIndex[index, nibble];

                int sample = step + 2 * hist1 - hist2;
                if (sample > short.MaxValue) sample = short.MaxValue;
                else if (sample < short.MinValue) sample = short.MinValue;

                WriteSample(output, baseIndex + (i + 2L) * channels, (short)sample);

                hist2 = hist1;
                hist1 = (short)sample;
            }
        }

        private static void WriteSample(short[] output, long index, short value)
        {
            if (index >= 0 && index < output.Length) output[index] = value;
        }

        /// <summary>把交错 PCM16 包成标准 WAV。</summary>
        public static byte[] ToWav(short[] samples, int channels, int sampleRate)
        {
            if (samples == null || samples.Length == 0) return null;
            channels = Math.Max(1, channels);
            sampleRate = sampleRate > 0 ? sampleRate : 48000;

            int dataBytes = samples.Length * 2;
            int blockAlign = channels * 2;

            using var ms = new System.IO.MemoryStream(44 + dataBytes);
            using var w = new System.IO.BinaryWriter(ms, System.Text.Encoding.ASCII, leaveOpen: true);

            w.Write(System.Text.Encoding.ASCII.GetBytes("RIFF"));
            w.Write(36 + dataBytes);
            w.Write(System.Text.Encoding.ASCII.GetBytes("WAVE"));
            w.Write(System.Text.Encoding.ASCII.GetBytes("fmt "));
            w.Write(16);
            w.Write((short)1);                 // PCM
            w.Write((short)channels);
            w.Write(sampleRate);
            w.Write(sampleRate * blockAlign);  // byte rate
            w.Write((short)blockAlign);
            w.Write((short)16);                // bits per sample
            w.Write(System.Text.Encoding.ASCII.GetBytes("data"));
            w.Write(dataBytes);
            foreach (var s in samples) w.Write(s);
            w.Flush();

            return ms.ToArray();
        }
    }
}
