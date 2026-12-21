using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace AnimeStudio
{
    /// <summary>
    /// 构造 Ogg Vorbis 的三个头包（identification / comment / setup）。
    ///
    /// 规范：Vorbis I specification, section 4.2 "Header packets"。
    ///
    /// 说明：setup 包（第 3 个头包）无法凭空生成——它是编码器产出的码本数据。
    /// Wwise 的 WEM 会把 setup 包存在 <c>vorb</c> 块里，直接取用即可；
    /// FSB5 则不存，只能靠 CRC32 查表，见 <see cref="Fsb5File"/> 的说明。
    /// </summary>
    public static class VorbisHeader
    {
        /// <summary>
        /// identification 头（包类型 0x01）：
        /// 1B 类型 | 6B "vorbis" | 4B version | 1B channels | 4B rate
        /// | 4B bitrate_max | 4B bitrate_nominal | 4B bitrate_min | 4bit bs0 | 4bit bs1 | 1bit framing
        /// </summary>
        public static byte[] BuildIdHeader(int channels, int sampleRate, int blockSize0, int blockSize1)
        {
            if (channels <= 0) channels = 1;
            if (sampleRate <= 0) sampleRate = 44100;

            var bs0 = Log2(blockSize0 > 0 ? blockSize0 : 256);
            var bs1 = Log2(blockSize1 > 0 ? blockSize1 : 2048);

            using var ms = new MemoryStream(30);
            using var w = new BinaryWriter(ms, Encoding.ASCII, leaveOpen: true);

            w.Write((byte)0x01);
            w.Write(Encoding.ASCII.GetBytes("vorbis"));
            w.Write(0);                 // vorbis_version
            w.Write((byte)channels);
            w.Write(sampleRate);
            w.Write(0);                 // bitrate_maximum
            w.Write(0);                 // bitrate_nominal
            w.Write(0);                 // bitrate_minimum
            w.Write((byte)((bs0 & 0x0F) | ((bs1 & 0x0F) << 4)));
            w.Write((byte)0x01);        // framing flag

            w.Flush();
            return ms.ToArray();
        }

        /// <summary>
        /// comment 头（包类型 0x03）：1B 类型 | 6B "vorbis" | 4B vendor 长度 | vendor
        /// | 4B 用户注释数 | 各条注释 | 1bit framing（补齐到字节）
        /// </summary>
        public static byte[] BuildCommentHeader(string vendor, IReadOnlyList<string> comments = null)
        {
            var vendorBytes = Encoding.UTF8.GetBytes(vendor ?? "AnimeStudio");
            comments ??= Array.Empty<string>();

            using var ms = new MemoryStream();
            using var w = new BinaryWriter(ms, Encoding.ASCII, leaveOpen: true);

            w.Write((byte)0x03);
            w.Write(Encoding.ASCII.GetBytes("vorbis"));
            w.Write(vendorBytes.Length);
            w.Write(vendorBytes);
            w.Write(comments.Count);
            foreach (var c in comments)
            {
                var b = Encoding.UTF8.GetBytes(c);
                w.Write(b.Length);
                w.Write(b);
            }
            w.Write((byte)0x01);  // framing flag

            w.Flush();
            return ms.ToArray();
        }

        /// <summary>
        /// 把裸 setup 数据包装成 setup 头包（包类型 0x05 + "vorbis" + 数据 + framing）。
        /// 若传入的数据已经带 0x05 前缀则原样返回。
        /// </summary>
        public static byte[] BuildSetupHeader(byte[] setupData)
        {
            if (setupData == null || setupData.Length == 0) return null;

            // 已经是一个完整的 setup 包（0x05 "vorbis" ...）
            if (setupData.Length > 7 && setupData[0] == 0x05 &&
                setupData[1] == (byte)'v' && setupData[2] == (byte)'o' &&
                setupData[3] == (byte)'r' && setupData[4] == (byte)'b' &&
                setupData[5] == (byte)'i' && setupData[6] == (byte)'s')
            {
                return setupData;
            }

            var result = new byte[7 + setupData.Length + 1];
            result[0] = 0x05;
            Encoding.ASCII.GetBytes("vorbis").CopyTo(result, 1);
            Array.Copy(setupData, 0, result, 7, setupData.Length);
            result[^1] = 0x01;   // framing flag
            return result;
        }

        private static int Log2(int value)
        {
            int log = 0;
            while (value > 1) { value >>= 1; log++; }
            return Math.Clamp(log, 0, 15);
        }
    }
}
