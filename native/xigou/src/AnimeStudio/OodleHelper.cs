using System;
using System.IO;
using System.Runtime.InteropServices;

namespace AnimeStudio;

/// <summary>
/// Oodle (Kraken / Mermaid / Leviathan / Selkie) 解压包装。
///
/// macOS 移植说明：原版 DllImport 目标写死为 "AnimeStudio.Ooz.dll"，在 macOS 上
/// .NET 会去探测 "AnimeStudio.Ooz.dll.dylib" 等名字而找不到。这里改成不带扩展名的
/// 逻辑名，由各平台各自补齐：
///   Windows -> AnimeStudio.Ooz.dll
///   macOS   -> libAnimeStudio.Ooz.dylib
/// 调用约定改用 Cdecl 以兼容 arm64（win-x64 下两约定等价）。
/// 原生库由 native/xigou/build-macos.sh 从 natives/ooz 用 CMake 构建。
/// </summary>
public static class OodleHelper
{
    private const string DllName = "AnimeStudio.Ooz";

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    static extern int Ooz_Decompress(ref byte compressedBuffer, int compressedBufferSize, ref byte decompressedBuffer, int decompressedBufferSize, int fuzzSafe, int checkCRC, int verbosity, IntPtr rawBuffer, int rawBufferSize, IntPtr fpCallback, IntPtr callbackUserData, IntPtr decoderMemory, IntPtr decoderMemorySize, int threadPhase);

    public static int Decompress(Span<byte> compressed, Span<byte> decompressed)
    {
        int numWrite = -1;
        try
        {
            numWrite = Ooz_Decompress(ref compressed[0], compressed.Length, ref decompressed[0], decompressed.Length, 1, 0, 0, 0, 0, 0, 0, 0, 0, 3);
        }
        catch (Exception e)
        {
            throw new IOException($"Oodle decompression error, write {numWrite} bytes but expected {decompressed.Length} bytes", e);
        }

        return numWrite;
    }
}
