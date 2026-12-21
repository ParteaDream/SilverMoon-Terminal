using System;
using System.Collections.Generic;
using System.IO;

namespace AnimeStudio
{
    /// <summary>
    /// 最小 Ogg 封装器（纯托管，无 libogg 依赖）。
    ///
    /// 用途：Wwise 与 FSB5 都把 Vorbis/Opus 的音频包以“裸包 + 自定义头”的形式存放，
    /// 缺少标准 Ogg 容器。把包重新封装进 Ogg 后，产物可以直接被 QuickTime / VLC /
    /// Chrome / ffmpeg 播放，**无需自己实现 Vorbis 或 Opus 解码器**。
    ///
    /// 这是本移植在音频上的核心取舍：与其在托管代码里重写一个编解码器
    /// （慢、易错、且难以验证），不如做容器层面的无损重建——音频数据一个字节都没动。
    ///
    /// 规范：RFC 3533 (Ogg encapsulation)。
    ///   header: "OggS" | version(1) | headerType(1) | granule(8,i64 LE)
    ///           | serial(4,u32 LE) | pageSeq(4,u32 LE) | crc(4,u32 LE)
    ///           | pageSegments(1) | segmentTable[pageSegments]
    /// CRC 使用 Ogg 专用参数：多项式 0x04C11DB7，**非反射**，初值 0，无最终异或。
    /// </summary>
    public sealed class OggWriter
    {
        private const int MaxSegmentsPerPage = 255;
        private const int MaxSegmentSize = 255;

        private readonly Stream _out;
        private readonly uint _serial;
        private readonly List<byte> _pending = new();      // 当前页已攒的包体
        private readonly List<byte> _lacing = new();       // 当前页的 lacing 表
        private uint _pageSeq;
        private bool _first = true;

        public OggWriter(Stream output, uint serial)
        {
            _out = output;
            _serial = serial;
        }

        /// <summary>写入一个完整的包。granulePosition 为 -1 表示“本页无包结束”。</summary>
        public void WritePacket(byte[] packet, long granulePosition, bool endOfStream)
        {
            // 包被切成若干 255 字节的 lacing 值；长度恰为 255 的倍数时要补一个 0 表示包结束
            int offset = 0;
            while (offset < packet.Length)
            {
                int chunk = Math.Min(MaxSegmentSize, packet.Length - offset);

                // 页满则先冲刷
                if (_lacing.Count == MaxSegmentsPerPage)
                {
                    FlushPage(granulePosition: -1, endOfStream: false);
                }

                _lacing.Add((byte)chunk);
                _pending.AddRange(new ArraySegment<byte>(packet, offset, chunk));
                offset += chunk;
            }

            if (packet.Length == 0 || packet.Length % MaxSegmentSize == 0)
            {
                if (_lacing.Count == MaxSegmentsPerPage) FlushPage(-1, false);
                _lacing.Add(0);
            }

            // 包结束 → 该页可以结算
            FlushPage(granulePosition, endOfStream);
        }

        private void FlushPage(long granulePosition, bool endOfStream)
        {
            if (_lacing.Count == 0) return;

            byte headerType = 0;
            if (_first) headerType |= 0x02;              // BOS
            if (endOfStream) headerType |= 0x04;         // EOS

            var header = new byte[27 + _lacing.Count];
            header[0] = (byte)'O';
            header[1] = (byte)'g';
            header[2] = (byte)'g';
            header[3] = (byte)'S';
            header[4] = 0;                                // version
            header[5] = headerType;
            WriteI64(header, 6, granulePosition);
            WriteU32(header, 14, _serial);
            WriteU32(header, 18, _pageSeq);
            // CRC 占位 0，稍后回填
            header[26] = (byte)_lacing.Count;
            for (int i = 0; i < _lacing.Count; i++) header[27 + i] = _lacing[i];

            var body = _pending.ToArray();

            var crc = Crc32Ogg(header, body);
            WriteU32(header, 22, crc);

            _out.Write(header, 0, header.Length);
            _out.Write(body, 0, body.Length);

            _pageSeq++;
            _first = false;
            _lacing.Clear();
            _pending.Clear();
        }

        /// <summary>冲刷所有缓冲（结束时调用）。</summary>
        public void Finish()
        {
            if (_lacing.Count > 0) FlushPage(granulePosition: 0, endOfStream: true);
            _out.Flush();
        }

        private static void WriteU32(byte[] buf, int offset, uint value)
        {
            buf[offset + 0] = (byte)(value & 0xFF);
            buf[offset + 1] = (byte)((value >> 8) & 0xFF);
            buf[offset + 2] = (byte)((value >> 16) & 0xFF);
            buf[offset + 3] = (byte)((value >> 24) & 0xFF);
        }

        private static void WriteI64(byte[] buf, int offset, long value)
        {
            var u = unchecked((ulong)value);
            for (int i = 0; i < 8; i++) buf[offset + i] = (byte)((u >> (8 * i)) & 0xFF);
        }

        /// <summary>Ogg 使用的 CRC-32：多项式 0x04C11DB7，非反射，初值 0，无最终异或。</summary>
        public static uint Crc32Ogg(byte[] header, byte[] body)
        {
            uint crc = 0;
            crc = Update(crc, header);
            crc = Update(crc, body);
            return crc;
        }

        private static uint Update(uint crc, byte[] data)
        {
            foreach (var b in data)
            {
                crc ^= (uint)b << 24;
                for (int i = 0; i < 8; i++)
                {
                    crc = (crc & 0x80000000) != 0
                        ? (crc << 1) ^ 0x04C11DB7
                        : crc << 1;
                }
            }
            return crc;
        }
    }
}
