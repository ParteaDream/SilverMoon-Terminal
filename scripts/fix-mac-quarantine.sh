#!/bin/bash
# ── SilverMoon Terminal macOS 解隔离脚本 ──
# macOS Gatekeeper 会阻止未签名/未公证的应用。
# 运行此脚本可移除隔离属性并执行 ad-hoc 签名，让应用正常启动。
#
# 用法: 终端执行 bash scripts/fix-mac-quarantine.sh
#       也可传入 .app 路径: bash scripts/fix-mac-quarantine.sh /path/to/SilverMoon-Terminal.app

set -e

APP_NAME="SilverMoon-Terminal.app"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
RELEASE_DIR="$PROJECT_DIR/release"

# ── 解析参数 ──
INTERACTIVE=true
if [[ "$1" == "-y" ]] || [[ "$1" == "--yes" ]]; then
  INTERACTIVE=false
  shift
fi

# ── 确定 .app 路径 ──
if [ -n "$1" ]; then
  APP_PATH="$1"
elif [ -d "$RELEASE_DIR/mac-arm64/$APP_NAME" ]; then
  APP_PATH="$RELEASE_DIR/mac-arm64/$APP_NAME"
elif [ -d "$RELEASE_DIR/$APP_NAME" ]; then
  APP_PATH="$RELEASE_DIR/$APP_NAME"
elif [ -d "/Applications/$APP_NAME" ]; then
  APP_PATH="/Applications/$APP_NAME"
elif ! $INTERACTIVE; then
  echo "ℹ️  未找到 mac .app，跳过（非 macOS 或未构建 mac 版本）"
  exit 0
else
  echo "❌ 未找到 $APP_NAME"
  echo "   用法: bash scripts/fix-mac-quarantine.sh /完整/路径/SilverMoon-Terminal.app"
  exit 1
fi

echo "🔍 找到: $APP_PATH"

# ── 检查是否在 Downloads 目录（macOS 对其限制更严）──
# 自动化模式（-y）跳过交互
if $INTERACTIVE && [[ "$APP_PATH" == *"/Downloads/"* ]]; then
  echo "⚠️  应用当前在「下载」文件夹中，macOS 对其限制更严格。"
  echo "   建议移到「应用程序」文件夹："
  echo "   sudo cp -R \"$APP_PATH\" /Applications/"
  echo ""
  read -p "是否继续处理当前路径？(y/n) " -n 1 -r
  echo
  if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "已取消。请将 .app 移到 /Applications 后重新运行。"
    exit 1
  fi
fi

# ── 1. 移除 quarantine 属性 ──
echo "🔓 移除 quarantine 属性..."
xattr -cr "$APP_PATH" 2>/dev/null || true
echo "   ✅ 已清除"

# ── 2. Ad-hoc 签名 ──
if ! command -v codesign &>/dev/null; then
  echo "⚠️  未检测到 codesign（可跳过）"
else
  echo "🔑 执行 ad-hoc 签名..."

  # 2a. 先逐个签名「非标准位置」的内嵌可执行文件。
  #
  # 为什么必须先做这一步：`codesign --deep` 只把 Frameworks/、PlugIns/、
  # MacOS/ 等**标准嵌套代码位置**当作代码来签，而 `Contents/Resources/` 下的
  # 文件一律按「资源」用哈希封存。侧车引擎就放在 Resources/xigou/，
  # 它自带 ad-hoc 签名却不是以嵌套代码身份登记 —— 于是外层签名的封存与
  # 内层二进制自带的签名对不上，整包签名判定为无效。
  #
  # 后果不是「启动被拦」，而是 **macOS 直接把整个 .app 移进废纸篓**
  # （现象：构建完明明在，跑一次 fix 脚本后目录都没了）。
  #
  # 正确顺序是「由内而外」：先签所有内嵌 Mach-O，再签外层 bundle。
  NESTED_SIGNED=0
  for nested_root in "$APP_PATH/Contents/Resources/xigou" "$APP_PATH/Contents/Resources/app.asar.unpacked"; do
    [ -d "$nested_root" ] || continue
    while IFS= read -r -d '' f; do
      # 只处理真正的 Mach-O（跳过 .dll/.json 等托管产物与配置）
      if file -b "$f" 2>/dev/null | grep -q "Mach-O"; then
        if codesign --force --sign - --timestamp=none "$f" 2>/dev/null; then
          NESTED_SIGNED=$((NESTED_SIGNED + 1))
        else
          echo "   ⚠️  内嵌签名失败: ${f#$APP_PATH/}"
        fi
      fi
    done < <(find "$nested_root" -type f -print0 2>/dev/null)
  done
  [ "$NESTED_SIGNED" -gt 0 ] && echo "   ✅ 内嵌可执行文件已签名（$NESTED_SIGNED 个）"

  # 2b. 再签外层 bundle
  if codesign --force --deep --sign - "$APP_PATH" 2>/dev/null; then
    echo "   ✅ 外层签名完成"
  else
    echo "   ⚠️  外层签名失败（不影响运行，可跳过）"
  fi

  # 2c. 校验：签名无效时 macOS 会把整个 .app 移走（进废纸篓），
  #     所以这里必须显式验证并给出明确结论，不能让问题在用户那里才暴露。
  if codesign --verify --deep --strict "$APP_PATH" 2>/dev/null; then
    echo "   ✅ 签名校验通过"
  else
    echo ""
    echo "   ⚠️  签名校验未通过 —— macOS 可能会把整个 .app 移入废纸篓。"
    echo "      若应用已消失，请重新构建后再运行本脚本。"
    echo "      排查：codesign --verify --deep --strict --verbose=2 \"$APP_PATH\""
    echo ""
  fi
fi

echo ""
echo "🎉 处理完成！"

if $INTERACTIVE; then
  echo ""
  echo "⚠️  重要：请务必右键点击 $APP_NAME →「打开」（不要双击！）"
  echo "   首次右键打开会弹出确认对话框，点击「打开」即可。"
  echo "   之后就可以正常双击启动了。"
  echo ""
  echo "   如果仍然被阻止，请去："
  echo "   系统设置 → 隐私与安全性 → 安全性，点击「仍然允许」。"
fi
echo ""
