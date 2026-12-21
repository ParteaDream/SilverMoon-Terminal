// ── xigou ww2ogg 包装层 ──────────────────────────────────────────────────────
//
// 作用：把 hcs64/ww2ogg 的核心（Wwise Vorbis → 标准 Ogg Vorbis）包成一个
// 极简的 C 接口，供解包引擎通过 P/Invoke 调用。
//
// 为什么不自己用 C# 重写这套算法：ww2ogg 的 wwriff.cpp 有 1300 余行，
// 全是位级别的码本重建与包重建，逐位对照移植既慢又容易出错。直接编译参考实现
// 既省事，又天然继承其正确性 —— 与仓库里 Ooz / ACL 的处理方式一致
// （vendored 源码 + 一个薄包装 + 原生 dylib）。
//
// 许可：ww2ogg 为 BSD 3-clause（Xiph.org Foundation / Adam Gashlin），
// 见同目录 LICENSE。本文件为新增的包装层，同样以 BSD 3-clause 发布。

#include "wwriff.h"

#include <fstream>
#include <string>

extern "C" {

/// 转换结果码。0 为成功，其余为具体失败原因（便于上层给出可读提示）。
enum XigouWw2OggResult {
    XIGOU_WW2OGG_OK              = 0,
    XIGOU_WW2OGG_ERR_OPEN_INPUT  = 1,
    XIGOU_WW2OGG_ERR_PARSE       = 2,   ///< Wwise 头解析失败（不是 Vorbis 或格式不支持）
    XIGOU_WW2OGG_ERR_OPEN_OUTPUT = 3,
    XIGOU_WW2OGG_ERR_CONVERT     = 4,   ///< 码本 / 包重建失败
    XIGOU_WW2OGG_ERR_UNKNOWN     = 5,
};

/// 把 Wwise Vorbis 的 .wem 转成标准 Ogg Vorbis。
///
/// @param wem_path       输入 .wem 路径（UTF-8）
/// @param codebooks_path 打包码本路径（UTF-8），即 packed_codebooks*.bin
/// @param ogg_path       输出 .ogg 路径（UTF-8）
/// @return 见 XigouWw2OggResult
///
/// 注：ww2ogg 对 `.wem` 默认使用 aoTuV603 码本；若上层传的是 standard 码本，
/// 转换会在码本校验阶段失败并返回 XIGOU_WW2OGG_ERR_CONVERT，由上层决定是否重试。
int xigou_ww2ogg_convert(const char* wem_path, const char* codebooks_path, const char* ogg_path) {
    if (!wem_path || !codebooks_path || !ogg_path) return XIGOU_WW2OGG_ERR_UNKNOWN;

    // ww2ogg 的构造函数内部会自行打开输入文件，这里先探一下给出更准确的错误码
    {
        std::ifstream probe(wem_path, std::ios::binary);
        if (!probe) return XIGOU_WW2OGG_ERR_OPEN_INPUT;
    }

    try {
        // 参数说明：
        //   inline_codebooks = false  —— 用外部打包码本（Genshin 属于这一类）
        //   full_setup       = false  —— 走「精简 setup」重建路径
        //   force_packet_format = kNoForcePacketFormat —— 由文件自身特征决定
        Wwise_RIFF_Vorbis ww(
            std::string(wem_path),
            std::string(codebooks_path),
            false,
            false,
            kNoForcePacketFormat);

        std::ofstream of(ogg_path, std::ios::binary);
        if (!of) return XIGOU_WW2OGG_ERR_OPEN_OUTPUT;

        ww.generate_ogg(of);
        of.flush();
        if (!of) return XIGOU_WW2OGG_ERR_CONVERT;
    } catch (const Parse_error&) {
        return XIGOU_WW2OGG_ERR_PARSE;
    } catch (const File_open_error&) {
        return XIGOU_WW2OGG_ERR_OPEN_INPUT;
    } catch (const std::exception&) {
        return XIGOU_WW2OGG_ERR_CONVERT;
    } catch (...) {
        return XIGOU_WW2OGG_ERR_UNKNOWN;
    }

    return XIGOU_WW2OGG_OK;
}

}  // extern "C"
