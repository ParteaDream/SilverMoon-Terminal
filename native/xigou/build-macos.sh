#!/usr/bin/env bash
#
# 析构万理 · macOS 原生依赖构建脚本
#
# 构建三个原生库（arm64）并输出到 runtimes/<rid>/：
#   libAnimeStudio.Ooz.dylib          Oodle (Kraken/Mermaid/Leviathan) 解压
#   libTexture2DDecoderNative.dylib   BCn / ASTC / ETC / PVRTC 贴图解码
#   libAnimeStudio.ACL.*.dylib        ACL 动画解压（DB/MHY/ZZZ/ZZZV2 四个变体；
#                                     DB 是原神用的那个。SR 受上游缺陷阻塞）
#   libAnimeStudio.Ww2Ogg.dylib       Wwise Vorbis → 标准 Ogg Vorbis
#   packed_codebooks*.bin             转码所需的打包码本（数据文件，非库）
#
# 设计说明：
#   * 三个库都是纯 C/C++，不依赖任何外部 SDK（不需要 FBX SDK、不需要 FMOD）。
#   * 命名刻意与 C# 侧的 DllImport 逻辑名对齐，让 .NET 的默认探测规则能直接命中：
#       DllImport("AnimeStudio.Ooz")        -> libAnimeStudio.Ooz.dylib
#       DllImport("Texture2DDecoderNative") -> libTexture2DDecoderNative.dylib
#       DllImport("AnimeStudio.ACL.MHY")    -> libAnimeStudio.ACL.MHY.dylib
#
# 用法：
#   ./build-macos.sh                 # 构建原生库 + dotnet build
#   ./build-macos.sh --natives-only  # 只构建原生库
#   ./build-macos.sh --publish       # 额外产出 dist/xigou（打包进 DMG 用）
#   ./build-macos.sh --arch x64      # 交叉构建 x86_64（一般不需要）
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NATIVES_DIR="$SCRIPT_DIR/natives"

ARCH="arm64"
BUILD_MANAGED=1
DO_PUBLISH=0

while [[ $# -gt 0 ]]; do
    case "$1" in
        --natives-only) BUILD_MANAGED=0; shift ;;
        --publish) DO_PUBLISH=1; shift ;;
        --arch) ARCH="$2"; shift 2 ;;
        -h|--help) sed -n '2,25p' "${BASH_SOURCE[0]}"; exit 0 ;;
        *) echo "未知参数: $1" >&2; exit 2 ;;
    esac
done

case "$ARCH" in
    arm64) RID="osx-arm64" ;;
    x64)   RID="osx-x64" ;;
    *) echo "不支持的架构: $ARCH（可选 arm64 / x64）" >&2; exit 2 ;;
esac

OUT_DIR="$SCRIPT_DIR/runtimes/$RID"
mkdir -p "$OUT_DIR"

# ── 工具链检查 ──────────────────────────────────────────────────────────────
if ! command -v cmake >/dev/null 2>&1; then
    echo "错误：找不到 cmake。请先安装：brew install cmake" >&2
    exit 1
fi

if ! xcode-select -p >/dev/null 2>&1; then
    echo "错误：缺少 Xcode Command Line Tools。请运行：xcode-select --install" >&2
    exit 1
fi

# 显式指定编译器与 make，避开某些环境里 x86_64 版 gmake 与 arm64 工具链混用导致的
# "unable to load libxcrun" 报错。
# ── 定位 dotnet ─────────────────────────────────────────────────────────────
#
# 图形化安装 / dotnet-install.sh 的落点常常不在 PATH 上（尤其从 Finder 启动的终端），
# 因此显式探测常见位置，避免用户明明装了却被告知「找不到 dotnet」。
find_dotnet() {
    if command -v dotnet >/dev/null 2>&1; then
        command -v dotnet
        return 0
    fi

    local candidates=(
        "/usr/local/share/dotnet/dotnet"
        "/usr/local/bin/dotnet"
        "/opt/homebrew/bin/dotnet"
        "/opt/homebrew/share/dotnet/dotnet"
        "$HOME/.dotnet/dotnet"
    )
    for c in "${candidates[@]}"; do
        if [[ -x "$c" ]]; then
            echo "$c"
            return 0
        fi
    done

    return 1
}

DOTNET_BIN="$(find_dotnet || true)"

CMAKE_ARGS=(
    -G "Unix Makefiles"
    -DCMAKE_MAKE_PROGRAM=/usr/bin/make
    -DCMAKE_C_COMPILER=/usr/bin/clang
    -DCMAKE_CXX_COMPILER=/usr/bin/clang++
    -DCMAKE_BUILD_TYPE=Release
    "-DCMAKE_OSX_ARCHITECTURES=$ARCH"
    # 上游 vendored 的 ACL 头文件里存在 `x.template f(...)` 这种写法，
    # 而 f 并不是模板 —— 老编译器接受，Clang 21 起按错误处理。
    # 这是上游代码风格问题，不是我们的移植缺陷，放宽该条规则即可。
    "-DCMAKE_CXX_FLAGS=-Wno-missing-template-arg-list-after-template-kw"
)

# optional=1 时构建失败只告警不中断。
# 用途：ACL 的几个变体（DB/SR/ZZZ/ZZZV2）在当前工具链下编译不过，
# 但它们的缺席只影响对应游戏族的动画（实测对原神影响 <1%），
# 不该因此让整个构建失败。
build_native() {
    local optional=0
    if [[ "$1" == "--optional" ]]; then optional=1; shift; fi

    local name="$1" src="$2" out_lib="$3"
    shift 3

    echo ""
    echo "── 构建 $name ($ARCH) ────────────────────────────────"

    local build_dir="$src/build-$ARCH"
    rm -rf "$build_dir"

    local log
    if ! log="$(cmake -S "$src" -B "$build_dir" "${CMAKE_ARGS[@]}" "$@" 2>&1 && \
                cmake --build "$build_dir" -j "$(sysctl -n hw.ncpu)" 2>&1)"; then
        local errcount
        errcount="$(printf '%s' "$log" | grep -c 'error:')"
        if [[ "$optional" == "1" ]]; then
            echo "  ⚠ 跳过：构建失败（$errcount 个错误）—— 仅影响对应游戏族的动画"
            printf '%s' "$log" | grep 'error:' | head -2 | sed 's/^/      /'
            rm -rf "$build_dir"
            return 0
        fi
        echo "错误：$name 构建失败" >&2
        printf '%s' "$log" | grep 'error:' | head -5 >&2
        exit 1
    fi

    local produced
    produced="$(find "$build_dir" -maxdepth 1 -name "*.dylib" ! -type l | head -1)"
    if [[ -z "$produced" ]]; then
        if [[ "$optional" == "1" ]]; then
            echo "  ⚠ 跳过：没有产出 dylib"
            return 0
        fi
        echo "错误：$name 没有产出 dylib" >&2
        exit 1
    fi

    cp "$produced" "$OUT_DIR/$out_lib"
    echo "  -> $OUT_DIR/$out_lib"
}

build_native "libooz (Oodle)"            "$NATIVES_DIR/ooz"              "libAnimeStudio.Ooz.dylib"
build_native "Texture2DDecoderNative"    "$NATIVES_DIR/texture2ddecoder" "libTexture2DDecoderNative.dylib" \
             -DBUILD_SHARED_LIBS=ON
# ACL 动画解压。上游有 5 个变体，对应不同游戏族的压缩格式。
#
# 实测：**只有 MHY 能在当前工具链下构建**。其余 4 个各有真实的 API 不兼容
# （缺成员、RTM 接口变更；ZZZV2 甚至直接 #include <windows.h>），
# 属于需要单独移植的工作量，因此标为 optional —— 构建失败只告警不中断。
#
# 影响面：对原神 <1%（实测 459 个 AnimationClip 中仅 2 个走 ACL 路径，
# 其余走 streamed/dense 路径，不受影响）。详见 README「动画」一节。
# 状态（均在本仓做过移植修补，详见各目录 CMakeLists 与源码内注释）：
#   DB    ✅ 上游有两处笔误（db->get_hash 漏一层解引用、vector_store1 用错 API）
#   MHY   ✅ 上游可编译
#   ZZZ   ✅ 与 DB 同样的 vector_store1 笔误
#   ZZZV2 ✅ framework.h 误引 windows.h、导出宏用 MSVC 专有 __declspec、
#            且需 C++20 才不触发 rtm::bit_cast 的 const 问题
#   SR    ⚠️ 上游 vendored 的 ACL 头文件版本自相矛盾（decoder.h 引用了
#            DecompressionContext 上不存在的成员），属于上游缺陷，暂标 optional
# Wwise Vorbis → 标准 Ogg Vorbis。直接编译 hcs64/ww2ogg 的参考实现，
# 外部打包码本作为数据文件随产物分发（转换时需要它们的路径）。
build_native "Ww2Ogg (Wwise Vorbis 转码)" "$NATIVES_DIR/ww2ogg"          "libAnimeStudio.Ww2Ogg.dylib"
cp "$NATIVES_DIR/ww2ogg"/packed_codebooks*.bin "$OUT_DIR/" && echo "  -> 码本 ×2 已随产物分发"

build_native "ACL.DB (原神)"            "$NATIVES_DIR/acl-db"           "libAnimeStudio.ACL.DB.dylib"
build_native "ACL.MHY (米哈游通用)"      "$NATIVES_DIR/acl-mhy"          "libAnimeStudio.ACL.MHY.dylib"
build_native "ACL.ZZZ (绝区零)"          "$NATIVES_DIR/acl-zzz"          "libAnimeStudio.ACL.ZZZ.dylib"
build_native "ACL.ZZZV2 (绝区零V2)"      "$NATIVES_DIR/acl-zzzv2"        "libAnimeStudio.ACL.ZZZV2.dylib"
build_native --optional "ACL.SR (星穹铁道)" "$NATIVES_DIR/acl-sr"         "libAnimeStudio.ACL.SR.dylib"

echo ""
echo "── 原生库就绪 ────────────────────────────────────────"
ls -la "$OUT_DIR"/*.dylib
file "$OUT_DIR"/*.dylib | sed 's|^|  |'

# ── 托管侧 ──────────────────────────────────────────────────────────────────
if [[ "$BUILD_MANAGED" == "1" ]]; then
    echo ""
    echo "── 构建托管 CLI ──────────────────────────────────────"

    if [[ -z "$DOTNET_BIN" ]]; then
        echo "错误：找不到 dotnet。请安装 .NET 10 SDK：https://dotnet.microsoft.com/download" >&2
        echo "      也可用 brew install --cask dotnet-sdk" >&2
        exit 1
    fi

    echo "  使用 dotnet: $DOTNET_BIN"
    "$DOTNET_BIN" build "$SCRIPT_DIR/src/Xigou.CLI/Xigou.CLI.csproj" -c Release --nologo
    echo "  -> $SCRIPT_DIR/src/Xigou.CLI/bin/Release/net10.0/xigou.dll"
fi

# ── 发布产物（打包进 DMG 用） ────────────────────────────────────────────────
#
# 采用**框架依赖**发布：不内嵌 .NET 运行时（那样会多出约 80 MB），
# 而是依赖用户自行安装 .NET 10。产物约 23 MB，含全部原生 dylib 与
# 一个原生 apphost（`xigou`），因此运行时不要求 dotnet 在 PATH 上 ——
# apphost 会自行定位已安装的运行时。
if [[ "$DO_PUBLISH" == "1" ]]; then
    echo ""
    echo "── 发布到 dist/xigou ─────────────────────────────────"

    if [[ -z "$DOTNET_BIN" ]]; then
        echo "错误：找不到 dotnet。请安装 .NET 10 SDK。" >&2
        exit 1
    fi

    rm -rf "$SCRIPT_DIR/dist/xigou"
    "$DOTNET_BIN" publish "$SCRIPT_DIR/src/Xigou.CLI/Xigou.CLI.csproj" \
        -c Release -r "$RID" --self-contained false \
        -o "$SCRIPT_DIR/dist/xigou" --nologo

    echo "  -> $SCRIPT_DIR/dist/xigou"
    du -sh "$SCRIPT_DIR/dist/xigou" | sed 's|^|  体积: |'
fi

echo ""
echo "完成。"
