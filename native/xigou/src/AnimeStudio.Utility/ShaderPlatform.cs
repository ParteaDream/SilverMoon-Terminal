using System;
using System.Text;

namespace AnimeStudio
{
    /// <summary>
    /// DXBC 反汇编的平台分派点。
    ///
    /// 原版在 ShaderConverter 里直接调用 Vortice.D3DCompiler（Windows 专属，
    /// 底层是 d3dcompiler_47.dll）。macOS 上没有该库，因此这里做平台分派：
    ///   - Windows：GUI/CLI 版本仍走原路径（此移植分支仅用于 macOS 构建，故不再引入 Vortice）
    ///   - 其他平台：抛出可被上层 try/catch 吞掉的异常，导出结果退化为 “hash + 说明注释”，
    ///     不会导致整批导出失败。
    ///
    /// 参考：Genshin PC 端 Shader 为 DX11 字节码；Metal/iOS 端为 Metal IR，
    /// 后者由 ShaderConverter 的 MetalVS/MetalFS 分支纯托管处理，不受此影响。
    /// </summary>
    public static class ShaderPlatform
    {
        public const string UnavailableNote =
            "// DXBC disassembly unavailable on this platform (requires Windows d3dcompiler).\n" +
            "// Raw shader bytecode was still exported in full; use a Windows build or an\n" +
            "// external DXBC toolchain (e.g. dxc / 3Dmigoto) to disassemble it.\n";

        public static bool IsDxbcDisassemblySupported => false;

        public static string DisassembleDxbc(ReadOnlySpan<byte> bytecode)
        {
            if (!IsDxbcDisassemblySupported)
            {
                var sb = new StringBuilder(UnavailableNote);
                sb.Append($"// bytecode length: {bytecode.Length} bytes\n");
                return sb.ToString();
            }

            throw new PlatformNotSupportedException("DXBC disassembly backend not linked.");
        }
    }
}
