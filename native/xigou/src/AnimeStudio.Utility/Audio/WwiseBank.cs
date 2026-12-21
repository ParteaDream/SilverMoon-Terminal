using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.Text;

namespace AnimeStudio
{
    /// <summary>
    /// Wwise 声音库（.bnk）解析。
    ///
    /// 块结构：每个块是 <c>char[4] 魔数 + u32 长度 + 数据</c>，块之间按 4 字节对齐。
    /// 需要关注的块：
    ///   BKHD : 库头（版本、id、语言 id）
    ///   DIDX : 媒体索引表 —— 每项 12 字节：<c>u32 id | u32 offset | u32 size</c>
    ///   DATA : 媒体数据区 —— DIDX 的 offset 相对本块**数据起始**
    ///   STID / HIRC / TIDY : 事件与对象图，本模块不需要
    ///
    /// 验证依据（对 Banks0.pck 中首个媒体库，真实数据）：
    ///   * 块链为 BKHD(0x18) + DIDX(0xC) + DATA(0xEEE4)，总长与条目表登记的长度一致
    ///   * DIDX 首项 <c>id=0x3c287c71 offset=0 size=0xEEE4</c>，
    ///     在 DATA 起始处读到的魔数正是 <c>RIFF</c>，且其长度恰好等于 DIDX 登记的长度
    ///   * 全包 3937 个库中，1419 个是 <c>BKHD+DIDX+DATA</c> 布局（即媒体库），
    ///     1936 个是 <c>BKHD+HIRC</c>（纯事件库，无媒体）
    /// </summary>
    public static class WwiseBank
    {
        public static bool LooksLikeBank(byte[] data)
            => data != null && data.Length >= 8
               && data[0] == (byte)'B' && data[1] == (byte)'K'
               && data[2] == (byte)'H' && data[3] == (byte)'D';

        public sealed class MediaEntry
        {
            public uint Id;
            public int Offset;   // 相对 DATA 块数据起始
            public int Size;
            public byte[] Data;
        }

        public sealed class Bank
        {
            public uint Version;
            public uint LanguageId;
            public List<MediaEntry> Media = new();

            /// <summary>是否含 DIDX/DATA（即是否为媒体库）。纯事件库没有可导出的音频。</summary>
            public bool HasMedia => Media.Count > 0;
        }

        /// <summary>解析 .bnk 并抽出全部内嵌媒体。非媒体库返回空 Media 的 Bank；格式异常返回 null。</summary>
        public static Bank Parse(byte[] data)
        {
            if (!LooksLikeBank(data)) return null;

            try
            {
                var bank = new Bank();
                byte[] didx = null;
                int dataBody = -1;
                int dataSize = 0;

                int p = 0;
                while (p + 8 <= data.Length)
                {
                    var id = Encoding.ASCII.GetString(data, p, 4);
                    uint size = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(p + 4));
                    int body = p + 8;

                    if (size > int.MaxValue || body + (long)size > data.Length) break;

                    switch (id)
                    {
                        case "BKHD":
                            if (size >= 4)
                            {
                                // BKHD 布局：u32 version | u32 bankId | u32 languageId | u32 ...（随版本增长）
                                bank.Version = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(body));
                                if (size >= 12)
                                    bank.LanguageId = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(body + 8));
                            }
                            break;

                        case "DIDX":
                            didx = new byte[size];
                            Array.Copy(data, body, didx, 0, (int)size);
                            break;

                        case "DATA":
                            dataBody = body;
                            dataSize = (int)size;
                            break;
                    }

                    p = body + (int)size;
                    while ((p & 3) != 0 && p < data.Length) p++;   // 4 字节对齐
                }

                if (didx == null || dataBody < 0) return bank;   // 事件库：合法但没有媒体

                for (int i = 0; i + 12 <= didx.Length; i += 12)
                {
                    uint mediaId = BinaryPrimitives.ReadUInt32LittleEndian(didx.AsSpan(i));
                    int offset = (int)BinaryPrimitives.ReadUInt32LittleEndian(didx.AsSpan(i + 4));
                    int size = (int)BinaryPrimitives.ReadUInt32LittleEndian(didx.AsSpan(i + 8));

                    if (offset < 0 || size <= 0 || offset + (long)size > dataSize) continue;

                    var payload = new byte[size];
                    Array.Copy(data, dataBody + offset, payload, 0, size);

                    bank.Media.Add(new MediaEntry { Id = mediaId, Offset = offset, Size = size, Data = payload });
                }

                return bank;
            }
            catch (Exception e)
            {
                Logger.Verbose($"[WwiseBank] 解析失败: {e.Message}");
                return null;
            }
        }
    }
}
