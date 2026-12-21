# 析构万理 · 解包引擎（macOS 移植）

本目录是 [AnimeStudio](https://github.com/Escartem/AnimeStudio) 的 macOS 移植分支，
作为 SilverMoon Terminal 小程序「析构万理」的本地解包引擎。

AnimeStudio 本身是 [Studio](https://github.com/RazTools/Studio)（Razmoth）的 fork，
而 Studio 又源自 [AssetStudio](https://github.com/Perfare/AssetStudio)（Perfare）。
三者均为 MIT 许可，原始版权声明保留在各源文件头部与 `LICENSE` 中。

---

## 为什么需要移植

上游只发布 Windows x64 构建（GUI + CLI），且依赖若干仅提供 Windows 产物的原生库：

| 上游依赖 | 作用 | macOS 上的问题 | 本移植的处理 |
| --- | --- | --- | --- |
| `AnimeStudio.Ooz.dll` | Oodle 解压（Kraken/Mermaid/Leviathan） | 仅 win-x64 | 从 `natives/ooz` 源码用 CMake 构建 arm64 dylib |
| `Kyaru.Texture2DDecoder.Windows` | BCn/ASTC/ETC/PVRTC 贴图解码 | NuGet 包只含 `runtimes/win-*/native` | 从 `natives/texture2ddecoder` 源码构建 arm64 dylib |
| `AnimeStudio.ACL.*.dll` | 动画解压 | 仅 win-x64 | 从 `natives/acl-mhy` 源码构建（该目录下 acl 为纯头文件版，可直接编译） |
| `AnimeStudio.FBXNative.dll` | FBX 导出 | 依赖 Autodesk FBX SDK，无 arm64 macOS 产物 | 改为纯托管的 `ObjExporter` / `GltfExporter` |
| `AnimeStudio.HLSLDecompiler.dll` + `Vortice.D3DCompiler` | DXBC 反汇编 | 依赖 `d3dcompiler_47.dll` | 移除；DXBC 路径降级为「导出原始字节码 + 说明注释」，Metal/GLSL 路径仍为纯托管可用 |
| `AnimeStudio.FMOD.dll` | 音频解码 | 仅 win dll | 改为纯托管 `Audio/`（FSB5 与 Wwise 容器重建） |
| WinForms GUI | 图形界面 | Windows 专有 | 不移植；界面由 SilverMoon Terminal 的 React 小程序承担 |
| `kernel32` / `user32` / `gdi32` P/Invoke | 控制台与字体 | Windows 专有 | 相关文件（`ConsoleHelper.cs` / `FontHelper.cs`）仅被 GUI 使用，已删除 |

**关键发现**：核心引擎 `src/AnimeStudio/`（约 3.5 万行、184 个文件）**没有使用任何 Windows 专有 API**，
上游 `DllLoader.cs` 本身就内建了 `Posix.LoadDll` 分支。因此核心几乎零改动即可在 osx-arm64 上编译运行。

---

## 目录结构

```
native/xigou/
├── build-macos.sh          一键构建：3 个原生 dylib + 托管 CLI
├── LICENSE                 MIT（继承自上游）
├── natives/                原生库源码
│   ├── ooz/                Oodle 解压（powzix/ooz + simde）
│   ├── texture2ddecoder/   Texture2DDecoderNative（Kyaru fork）
│   └── acl-mhy/            米哈游 ACL 动画（nfrechette/acl 的 Razmoth 包装）
├── runtimes/
│   └── osx-arm64/          构建产物（*.dylib，不入版本库）
└── src/
    ├── AnimeStudio/        核心引擎（解析容器 / 序列化文件 / 资源类型）
    ├── AnimeStudio.PInvoke/原生库加载器
    ├── AnimeStudio.Utility/导出层（模型 / 贴图 / MonoBehaviour / 类型树）
    └── Xigou.CLI/          新写的命令行前端（NDJSON 事件协议）
```

---

## 构建

前置条件：

```bash
xcode-select --install      # Xcode Command Line Tools
brew install cmake          # CMake
# .NET 10 SDK: https://dotnet.microsoft.com/download
```

构建：

```bash
./build-macos.sh                # 原生库 + 托管 CLI（开发用）
./build-macos.sh --natives-only # 只构建原生库
./build-macos.sh --publish      # 额外产出 dist/xigou（打包进 DMG 用）
```

产物落在 `runtimes/osx-arm64/`，并会随托管项目一起复制到输出目录。

### 分发形态

采用**框架依赖**发布：不内嵌 .NET 运行时，产物约 **23 MB**（内嵌会多出约 80 MB）。

`dist/xigou/` 里包含一个原生 **apphost** 可执行文件 `xigou`，它自行定位已安装的
.NET 运行时 —— 因此用户只需要装了 .NET 10，**不要求 `dotnet` 在 PATH 上**。
托管侧据此有两种驱动模式（见 `electron/xigou-manager.js`）：

| 模式 | 触发条件 | 启动方式 |
| --- | --- | --- |
| `apphost`（首选） | 目录下存在可执行的 `xigou` | 直接 `spawn(./xigou, args)` |
| `dotnet`（回退） | 只有 `xigou.dll`（开发期 bin 目录） | `spawn(dotnet, [xigou.dll, ...args])` |

非标准安装位置的运行时会通过 `DOTNET_ROOT` 环境变量告知 apphost
（例如 `dotnet-install.sh` 装到 `~/.dotnet` 的情形）。

打包时由 `package.json` 的 `extraResources` 把 `dist/xigou` 复制到
`<app>/Contents/Resources/xigou`；**必须用 `extraResources` 而非 `files`** ——
侧车是原生可执行文件与 dylib，塞进 asar 后无法执行。

### 原生库命名约定

三个库刻意按 .NET 的默认探测规则命名，避免使用 `DllImportResolver`：

| C# 侧 `DllImport` | macOS 实际文件 |
| --- | --- |
| `AnimeStudio.Ooz` | `libAnimeStudio.Ooz.dylib` |
| `Texture2DDecoderNative` | `libTexture2DDecoderNative.dylib` |
| `AnimeStudio.ACL.MHY` | `libAnimeStudio.ACL.MHY.dylib` |

---

## 用法

```bash
# 开发期
dotnet src/Xigou.CLI/bin/Release/net10.0/xigou.dll <输入...> --output <目录> [选项]

# 发布产物（无需 dotnet 在 PATH 上）
./dist/xigou/xigou <输入...> --output <目录> [选项]
```

stdout 输出 **NDJSON 事件流**（每行一个 JSON 对象），供 Electron 渲染进程消费；
面向人的诊断信息一律走 stderr，不污染协议流。

事件类型：`hello` / `phase` / `progress` / `log` / `asset` / `exported` / `summary` / `error`。

常用选项：

| 选项 | 说明 |
| --- | --- |
| `--game <标识>` | 游戏标识，默认 `GI`；`--list-games` 查看全部 76 项 |
| `--types <T1,T2>` | 按 ClassIDType 过滤，支持 `:Parse` / `:Export` / `:Both` |
| `--names <正则>` / `--containers <正则>` | 名称 / 容器路径过滤 |
| `--group-assets <模式>` | `ByType` / `ByContainer` / `BySource` / `None` |
| `--export-type <模式>` | `Convert` / `Raw` / `Dump` / `JSON` |
| `--model-format <格式>` | `obj` / `gltf` / `glb` |
| `--dry-run` | 只列资源不写盘 |
| `--text` | 输出人类可读文本而非 NDJSON |

示例——解包原神资源包中的贴图与文本：

```bash
xigou "$GAME/YuanShen_Data/StreamingAssets/AssetBundles/blocks/00/00000890.blk" \
      --output ./out --game GI --types Texture2D,TextAsset
```

---

## 相对上游的源码改动

改动刻意保持在最小范围，便于后续与上游同步。

**`src/AnimeStudio/`**
- `OodleHelper.cs` — `DllImport` 目标由写死的 `"AnimeStudio.Ooz.dll"` 改为逻辑名 `"AnimeStudio.Ooz"`，
  调用约定由 `StdCall` 改为 `Cdecl`（arm64 兼容；win-x64 下两者等价）。
- `AnimeStudio.csproj` — 目标框架改为 `net10.0`，移除 `RuntimeIdentifier=win-x64` 与
  `Kyaru.Texture2DDecoder.Windows`（其原生库由本仓自行构建）。

**`src/AnimeStudio.PInvoke/`**
- `DllLoader.cs` — 定向路径不存在时安静回退到 .NET 默认探测；架构子目录名修正为 `arm64` / `x64`。
  （上游只找 `x64`/`x86`，在 Apple Silicon 上必然失败。）

**`src/AnimeStudio.Utility/`**
- 删除 `ConsoleHelper.cs`、`FontHelper.cs`（仅 GUI 使用，依赖 kernel32/user32/gdi32）。
- `ShaderConverter.cs` — 移除 `Vortice.D3DCompiler` 与 `SharpGen.Runtime` 依赖，
  两处 DXBC 反汇编调用改走 `ShaderPlatform` 平台分派。
- 新增 `ShaderPlatform.cs` — DXBC 反汇编的平台分派点，不支持时优雅降级。
- `ModelExporter.cs` — 由 FBX 改为按格式分派到 OBJ / glTF。
- 新增 `ObjExporter.cs` — 纯托管 Wavefront OBJ + MTL 导出。
- 新增 `GltfExporter.cs` — 纯托管 glTF 2.0 / GLB 导出（保留骨骼蒙皮与动画）。
- `AudioClipConverter.cs` — 由 FMOD 改为纯托管实现（保持原公开 API）。
- 新增 `Audio/` — FSB5 与 Wwise 的容器解析与 Ogg/WAV 重建，见下。
- 删除 `ACL/ACL.cs` 对 `AnimeStudio.ACL.*.dll` 之外的 Windows 依赖（dylib 命名已天然兼容）。

**`src/Xigou.CLI/`**（新增前端，源自上游 `AnimeStudio.CLI`）
- `Studio.cs` / `Exporter.cs` / `AssetItem.cs` 沿用上游逻辑，改动点：
  命名空间 `AnimeStudio.CLI` → `AnimeStudio.Xigou`（保持嵌套在 `AnimeStudio` 之下，
  以维持上游「类型无需 using 即可见」的解析语义）；`Properties.Settings.Default`
  → 静态 `ExportSettings`；FBX 调用点 → `ExportModel`。
- `Program.cs` / `Events.cs` — 新增；手写参数解析 + NDJSON 事件协议。
- 去掉 `System.CommandLine` 与 `System.Configuration.ConfigurationManager` 依赖。

---

## 音频实现说明

上游用 FMOD 原生库解码，macOS 上改为纯托管。**关键前提：原神音频不走 FMOD。**

### 原神音频的真实链路（已逐项实测）

```
YuanShen_Data/StreamingAssets/AudioAssets/Banks*.pck   (100 个包，约 40 GB)
  └─ AKPK 容器 → .bnk 声音库（每个包约 4000 个）
       └─ DIDX/DATA → WEM 媒体
            └─ 编码：PTADPCM (70%) / Wwise Vorbis (30%)
```

**AKPK 容器布局**（对 `Banks0.pck` 的 3937 个条目做了全量校验）：

| 偏移 | 类型 | 含义 |
| --- | --- | --- |
| `0x00` | `char[4]` | `"AKPK"` |
| `0x98` | `u32` | 声音库条目数 N |
| `0xA4` | `N × 20B` | 条目表 |

条目字段：`+0x00 u32 字节数`、`+0x04 u32 文件绝对偏移`、`+0x08 u32 语言 id`、其余保留。

验证结果：`3937 × 20 + 0xA4` 恰好等于首个 `BKHD` 的偏移；每一项的偏移处魔数都是
`BKHD`（0 例外）；每一项的 `偏移+长度` 恰好等于下一项偏移（0 例外）；末项恰好收在
文件尾（差 0 字节）；语言 id 分布 1..4 各 91 个，与名称表中的 4 种语言一一对应。

**BNK 块结构**：`char[4] 魔数 + u32 长度 + 数据`，4 字节对齐。`DIDX` 每项 12 字节
（`u32 id | u32 offset | u32 size`），`offset` 相对 `DATA` 块**数据起始**。
实测中 1419 个库为 `BKHD+DIDX+DATA`（媒体库），1936 个为 `BKHD+HIRC`（纯事件库，无媒体）。

**WEM 编码分布**（采样 2613 条）：`0x8311 PTADPCM` 1828 条、`0xFFFF Wwise Vorbis` 785 条。
采样率 48000/32000/24000/44100/36000/28000，单声道与立体声并存。

### 当前能力与边界

| 环节 | 状态 |
| --- | --- |
| `.pck` 目录解析 | ✅ 已实现并全量校验，校验不通过时拒绝导出而非输出错位数据 |
| `.bnk` 媒体抽取 | ✅ 已实现，实测 3937 库 / 2613 条媒体，0 跳过 |
| WEM 元数据（编码/采样率/声道） | ✅ 已实现，写入 `index.json` |
| PCM 编码 → WAV | ✅ 精确转换 |
| **PTADPCM → WAV** | ✅ **已实现**（覆盖 70% 音频）。与独立参考实现**逐样本一致**（108608 样本 / 0 差异） |
| Wwise Vorbis → Ogg | ❌ 未实现 —— 原样导出 `.wem`（30%） |
| Unity FSB5（非原神游戏） | PCM/MP3 可用；Vorbis 因 FSB5 不存 setup header 而需 CRC 查表，暂不支持 |

### PTADPCM 解码器

PTADPCM（"Platinum" ADPCM）是 IMA-ADPCM 的变体：把「步长」与「下一个 index」
预先算成一张 `[16][16][2]` 查表，解码时一次查表 + 一次二阶线性预测。

帧结构（每帧 `frameSize` 字节，帧内单声道）：

| 偏移 | 类型 | 含义 |
| --- | --- | --- |
| `+0x00` | `s16 LE` | hist2（较早的历史样本） |
| `+0x02` | `s16 LE` | hist1（较新的历史样本） |
| `+0x04` | `u8` | index（0..12，超出按 12 处理） |
| `+0x05` | 4bit 半字节 | **低半字节在前** |

每帧产出 `2 + (frameSize - 5) * 2` 个样本。
`frameSize` 取 WAVEFORMATEX 的 `blockAlign`，并与 `avgBytesPerSec` 自洽：

```
实测：blockAlign=36，48000 Hz
  每帧样本 = 2 + (36-5)*2 = 64
  48000 / 64 * 36 = 27000 = avgBytesPerSec  ✓
```

实现里对这个自洽关系做了**运行时校验**：若 `blockAlign` 缺失或与 `avgBytesPerSec`
矛盾，则由后者反推帧大小，而不是拿一个可疑的值硬解。

多声道按「帧」交错（`frame0.ch0, frame0.ch1, frame1.ch0, ...`）。

**验证方式**：
1. 与照 vgmstream 的 C 参考独立重写的 Python 实现逐样本比对 —— 108608 样本，0 差异
2. 内置 `--selftest-ptadpcm` 人造帧自检，测试脚本用 JS 再独立实现一次并比对，
   同时断言正向/负向钳位分支都被覆盖
3. 产物经 `file` 识别为合法 PCM WAV；信号统计合理（RMS 760、相邻样本最大跳变 2154、
   非恒定），排除了「结构合法但内容是噪声」这类最隐蔽的失败

**为什么未实现的编码选择导出 `.wem` 而不是硬凑容器**：`.wem` 是业界通用的中间格式
（vgmstream / foobar2000 / VLC 插件可直接播放），数据零损失。而一个字段偏移猜错的
容器重建会产出「能打开但内容是噪声」的文件 —— 那种失败比明确标注不支持更糟糕。

**Wwise Vorbis（占 30%）—— 已确认受阻，非实现难度问题。**

重建 Ogg 需要 Vorbis 的 setup packet（码本数据）。我把 787 个真实 Vorbis WEM
逐个扫了一遍，结论是**它根本不在文件里**：

| 检查项 | 结果 |
| --- | --- |
| `fmt` 扩展区 11 个 u32 字段中，值的落点能指向 setup 包的 | 无（按绝对偏移与相对偏移两种解释分别统计） |
| 全部 787 个 WEM 中能找到 Vorbis 码本同步字（`0x564342`）的 | **1 个** |
| 整个 139 MB 资源包中该同步字的出现次数 | **2 次**，且都在媒体数据内部 |

也就是说 setup packet 既不在 WEM 里，也不在包内任何共享 bank 里 ——
Wwise 把它放在了别处（初始化 bank 或外部文件），当前资源包不包含。

这与 FSB5 的处境相同：只能靠「CRC32 → 已知 setup 头」的预置查表来解决，
而那需要一份与游戏版本对应的表。**在没有该表的前提下，任何重建都会产出
能播放但内容是噪声的文件**，因此这里选择原样导出 `.wem`。

接入点仍在 `WwiseMedia.ConvertToPlayable`：拿到查表后替换即可，其余链路无需改动。

---

## 输入规模闸门

引擎会把解析出的资源**常驻内存**。实测（Release、osx-arm64）：

| 输入 | 峰值内存 |
| --- | --- |
| 1 个 45 MB 资源包 | 579 MB |
| 3 个 | 693 MB |
| 5 个 | 1110 MB |

拟合为「约 400 MB 基线 + 输入体积 × 3」。而原神的 `blocks/` 目录是 **55 GB / 1446 个资源包** ——
照单全收需要约 **200 GB** 内存，机器会直接卡死。

因此加载前会估算并在预计超过可用内存 80% 时中止：

```
输入规模过大，已中止以免耗尽内存：1446 个文件 / 54.3 GB，
预计峰值内存约 163.4 GB，而本机可用约 36.0 GB。

建议改为：
  · 一次只选一两个具体资源包，而不是整个资源目录；
  · 或先用 --dry-run 列出内容、再用 --names / --containers 缩小范围；
  · 确实需要整目录处理时，用脚本分批调用本引擎，每批控制在数十个资源包以内。
确认机器内存足够时，可加 --allow-oversized-input 跳过本检查。

### 按源目录结构输出

`--mirror-structure` 让每个资源的输出位置带上「源文件相对于基准目录的路径（含包名）」：

```
<out>/StreamingAssets/AssetBundles/blocks/00/00000890/CAB-480a…/Texture2D/xxx.png
<out>/StreamingAssets/AudioAssets/Banks8/banks/korean/01362_01AC52A9.wav
```

包名那一层不能省：`blocks/00` 下有近 2000 个资源包，只镜像到目录一级的话所有贴图会堆进
同一个 `blocks/00/Texture2D/`，重名互相覆盖、单目录上万文件也没法浏览。

**分批调用时必须显式给 `--mirror-root`**：靠引擎自己推导的话，每批只会相对本批文件的
公共父目录镜像，不同批次落到不同层级，拼不回原来的结构。
```

中止发生在**创建输出目录之前**，不会留下空目录。检查是 O(文件数) 的 stat 调用，
1446 个文件也在毫秒级完成。

> 实现注意：统计体积时必须**跟随符号链接**。.NET 的 `FileInfo.Length` 对软链返回的是
> 链接本身的大小（22 字节），直接求和会让把游戏目录做成软链的用户拿到「0 MB」的估算，
> 闸门形同虚设。这一点有回归测试覆盖（用稀疏文件构造，不依赖真实游戏数据）。

---

## 实测能力矩阵（对当前原神 PC 端资源）

| 导出类型 | 状态 | 实测依据 |
| --- | --- | --- |
| Texture2D → PNG | ✅ | 单个 `.blk` 导出 113 张贴图，逐像素比对与原始流数据**完全一致**（max diff = 0） |
| TextAsset → 文本 | ✅ | 真实 `.skel` Spine 数据落盘 |
| Mesh → OBJ | ✅ | 单个 `.blk` 导出 29 个网格，最大 4377 顶点 / 6766 面 |
| Material / Sprite / MonoBehaviour | ✅ | 走同一导出链 |
| Font → TTF/OTF | ✅ | `resources.assets` 导出 3 个真实字体（zh-cn 11 MB / ja-jp 11 MB / zh-tw 5.2 MB），`file` 识别为合法 TrueType |
| AnimationClip → Unity YAML | ✅ | 459 个 clip 实测，457 个成功（含 3827 条曲线），节点路径为真实名称 |
| 音频包（`.pck` → WAV/WEM） | ✅ | 139 MB 真实包解析 3937 个 bank，导出 2613 条媒体（1826 条 PTADPCM 已解码为 WAV，785 条 Vorbis 暂存 WEM），0 跳过 |
| **GameObject → 完整模型** | ⚠️ **受上游数据兼容性阻塞** | 见下 |
| **Animator → 骨骼模型** | ⚠️ 同上 | UI/Spine 类 Animator 无 3D 网格，已正确跳过而非产出空文件 |

### 关于完整模型导出（GameObject / Animator）

**根因已经定位到架构层面**，不是某个字段读错：

上游的对象解析走的是**按类型硬编码的构造函数**（`new Transform(reader)` 这种），
版本差异靠 `if (version[0] >= x)` 之类的判断兜底。而每个 SerializedFile 里其实
**带着完整的 TypeTree** —— 但上游只在 `Object.Dump()`（导出为文本/JSON）时用它，
**主解析路径从不查 TypeTree**。

于是当游戏方改写了某个类型的序列化布局，硬编码的读取顺序就会读越界：

```
ObjectReader.Read() 有 byteSize 边界检查
  → 读超了就抛 EndOfStreamException
  → 对象整体解析失败
```

实测（单个 45 MB 资源包，15905 个对象）：

| 类型 | 失败数 | 类型 | 失败数 |
| --- | --- | --- | --- |
| AssetBundle | 226 | RectTransform | 30 |
| Mesh | 64 | TextAsset | 25 |
| Sprite | 50+14 | Transform | 14 |
| AnimationClip | 44 | Avatar | 12 |
| GameObject | 38 | Material | 8 |

失败率约 **3.4%**，且**全部是 `EndOfStreamException`**（少数 `OverflowException`
来自被 `byteSize` 截断后读出的垃圾长度值）—— 与「布局不匹配」这一判断完全吻合。

**影响链**：少数 `Transform` 解析失败 → GameObject 的组件 PPtr 解析不到 →
`m_GameObject.m_Transform` 为 null → `ModelConverter` 拿不到骨骼层级 →
完整模型导出失败。而直接导出 `Mesh` 类型不依赖这条链，因此**几何本身是可取的**。

**修复方向**（属于上游能力改造，不是移植工作）：让解析器在
`serializedType.m_Type != null` 时改走 TypeTree 驱动读取，而不是用硬编码布局。
上游已有 `TypeTreeHelper.ReadType`，只是没接到主路径上。

本移植在这一点上做的是**把崩溃变成可操作的提示**，而不是继续抛裸的
`NullReferenceException`（堆栈会落在 `ModelConverter` 内部的 `while` 上，
原版几乎无法定位）：

```
GameObject「Level_Ndkl_Stone_DLXG_Full_M_02_ShadowMesh」的 Transform 未能解析 ——
其 Transform 组件位于未加载的资源包中。
请改为加载整个游戏资源目录（或包含该模型全部依赖的资源包集合）后重试。
```

**绕过方式**：直接导出 `Mesh` 类型（`--types Mesh`）拿到网格几何 ——
这条路不依赖 GameObject 的 Transform 解析，实测可用。

### 关于动画（AnimationClip / ACL）

原神的 AnimationClip 有两条数据通路：

| 通路 | 占比（实测 459 个 clip） | 状态 |
| --- | --- | --- |
| streamed / dense 曲线 | 457（99.6%） | ✅ 正常导出为 Unity YAML |
| ACL 压缩轨道（`GIACLClip`） | 2（0.4%） | ⚠️ 见下 |

ACL 这条路上有两个**独立**的问题：

1. **`GIACLClip.Read` 抛 `IOException: Offset outside of range`** —— 少数 clip 的
   ACL 段偏移超出对象范围，解析即失败。这是上游对当前原神版本的数据兼容性问题。
2. **上游的 ACL 变体源码里有多处 Windows 专有 / 笔误，需要逐个修补。**

   上游仓库里 5 个 ACL 变体**只有 MHY 能直接编译**，其余 4 个各自有真实缺陷
   （他们只发布预编译的 Windows DLL，源码从未被真正构建验证过）。
   本移植逐个修好并补上了 CMakeLists：

   | 变体 | 状态 | 上游缺陷与修补 |
   | --- | --- | --- |
   | `ACL.DB`（**原神用**） | ✅ 已构建 | ① `decompression.scalar.h` 里 `db->get_hash()` 漏一层解引用（同文件 125 行是正确写法 `db->db->get_hash()`）② `vector_store1` 形参是 vector4f，存的却是标量，应为 `scalar_store` |
   | `ACL.MHY` | ✅ 已构建 | 无（上游唯一可编译的） |
   | `ACL.ZZZ` | ✅ 已构建 | 与 DB 相同的 `vector_store1` 笔误 |
   | `ACL.ZZZV2` | ✅ 已构建 | ① `framework.h` 是 MSVC 样板，唯一作用是 `#include <windows.h>`，而包装层不用任何 Windows API ② 导出宏用 MSVC 专有 `__declspec` ③ 需 C++20 —— C++17 下 `rtm::bit_cast` 退化为 `reinterpret_cast`，无法去掉 const 限定 |
   | `ACL.SR` | ⚠️ 仍失败 | 上游 vendored 的 ACL 头文件**版本自相矛盾**：`decoder.h` 引用了 `DecompressionContext` 上不存在的 `default_tracks_bitset` / `constant_tracks_bitset`。这不是笔误而是混版，需要重新对齐整棵头文件树 |

   另有共性一条：上游头文件里存在 `x.template f(...)` 而 `f` 并非模板的写法，
   Clang 21 起按错误处理，构建脚本统一加了
   `-Wno-missing-template-arg-list-after-template-kw` 放宽。

   `ACL.SR` 标为 optional —— 构建失败只告警不中断，不拖垮整个构建。

> **验证边界（重要）**：这 4 个 ACL 库目前只验证到「**编译通过 + 导出符号正确 +
> 架构为 arm64 + 随产物分发**」，**没有验证解码结果是否正确**。
> 原因是缺少能走到解码函数的数据：实测 459 个 AnimationClip 里只有 2 个含 ACL 段，
> 而这 2 个在 `GIACLClip.Read` 阶段就抛 `Offset outside of range`（见上一节），
> 解码函数根本不会被调用。若要验证，需要一份 ACL 段偏移合法的资源包。

---

## 音频：Wwise Vorbis 转码

Wwise 的 Vorbis（`wFormatTag = 0xFFFF`，约占原神音频的 30%）是**私有打包格式**：
码本不是标准 Vorbis 布局，而是从共享码本库里按 10 bit ID 引用、再逐位重建出来的，
因此无法像 PTADPCM 那样在托管侧直接解码。

处理方式是复用 [hcs64/ww2ogg](https://github.com/hcs64/ww2ogg) 的参考实现
（BSD 3-clause），编译成 `libAnimeStudio.Ww2Ogg.dylib` 后 P/Invoke 调用 ——
与 Ooz / ACL 一致。打包码本（`packed_codebooks*.bin`，各约 72 KB）作为数据文件随产物分发。

**产出是完全标准的 Ogg Vorbis**，实测：

```
音频包 Banks8.pck（129 MB）
  → 2572 个媒体：1961 个 .wav（PTADPCM）+ 611 个 .ogg（Vorbis）
  → 0 个残留 .wem
```

### ⚠️ granule 补丁（不要动）

上游 ww2ogg 转出来的 Ogg **所有页的 granule 都是 0**。原因是新版 Wwise 的包头
（`WWV_TYPE_2`）只有 2 字节长度、**不带 granule 字段**，ww2ogg 只能写 0。

后果很隐蔽：**文件能正常播放、采样数也对**，但时长显示为 0、进度条拖不动
（libsndfile 直接报 `duration: 0 samples`）。上游的标准做法是转完再跑一遍 revorb。

这里把 revorb 的核心逻辑内联进了 `natives/ww2ogg/src/wwriff.cpp`：

```
第 1 个音频包不产出采样；
第 n 个包产出 (blocksize(n-1) + blocksize(n)) / 4 个采样。
```

补丁后实测时长正常（`48000 Hz, 1ch, 4.284s`）。**改动这段逻辑务必跑
`node scripts/test-xigou-vorbis.mjs`** —— 它逐页解析 Ogg，校验 CRC、
头包完整性、granule 非 0 且单调不减、末页 EOS 标志。

---

## 解包速度

全量解包的耗时**几乎全在导出阶段**，而且瓶颈有两处，各自独立：

### 1. PNG 压缩（占单包耗时 69%）

实测单个 45 MB 资源包（113 张贴图）：

| 导出格式 | 耗时 |
| --- | --- |
| TGA（不压缩） | 2.02 s ← 解码 + I/O 的下限 |
| JPEG | 2.13 s |
| **PNG（zlib 6，SkiaSharp 默认）** | **6.53 s** |

即 6.53 s 里有约 **4.5 s 花在 zlib 压缩**上。压缩级别实测：

| zlib 级别 | 耗时 | 体积 |
| --- | --- | --- |
| 0 | 6.99 s | 207 MB |
| **1** | **3.68 s** | 41 MB ← 默认 |
| 3 | 4.29 s | 39 MB |
| 6 | 6.53 s | 35 MB |
| 9 | 40.2 s | 36 MB |

默认取 **1**：比 SkiaSharp 默认快 1.8 倍，体积只多 17%。
可用 `--png-level 0-9` 调整。

> 实现注意：SkiaSharp 3.x 里 `SKImage.Encode` / `SKBitmap.Encode` 的重载**都不接受**
> `SKPngEncoderOptions`，唯一入口是 `SKPixmap.Encode(Stream, options)`（反射翻出来的，
> 文档没写）。
>
> 另外**不要**改成 `NoFilters`：跳过逐行滤波会让 zlib 面对未去噪的像素数据，
> 实测 level 1 + NoFilters 反而更慢（7.26 s）—— 滤波是在帮压缩器减负。

### 2. 串行执行（14 核只用 1 核）

单批次内部是纯 CPU，而批次之间**互不共享状态**（各写各的镜像目录，不会互相覆盖），
因此可以并发跑多个引擎进程。实测 24 个资源包（6 批）：

| 并发 | 耗时 | 加速比 |
| --- | --- | --- |
| 1 | 101.5 s | — |
| **4** | **31.0 s** | **3.3×** |

并发度由「可用内存 ÷ 每批峰值」与核数共同夹出，上限 8
（8 × 1.1 GB ≈ 9 GB 峰值，16 GB 机器也吃得下）。

并发后**暂停与取消必须覆盖全部子进程** —— 只记「最后一个 child」会漏掉其余批次，
表现为「点了暂停但还有进程在写文件」。管理器用 `job.children` 集合跟踪。

---

## 资源定位：反查「想要 X 该解哪个包」

全量解包 2295 个包要几百 GB，但**资源是高度聚集的**。实测（用户已完成 757 个包的产物）：

| 类型 | 出现在多少个包里 |
| --- | --- |
| Texture2D | 706（93%） |
| Mesh | 528（70%） |
| AnimationClip | 350（46%） |

只看类型没用 —— 关键是**命名前缀**。资源名几乎都带语义前缀，而同一前缀只落在少数几个包上：

| 需求 | 涉及包数 | 主要包（资源数） |
| --- | --- | --- |
| 角色 `Avatar_` | **7** | `00035183`(164)、`01832265`(66) |
| 动画 `Ani_` | 15 | `07542719`(3028)、`00035183`(662) |
| 特效 `Eff_` | 19 | `00691527`(3847)、`00730246`(1080) |
| UI `UI_` | 10 | `05054155`(924)、`05217304`(750) |
| 场景 `Area_` | 21 | `01145277`(1508)、`01948704`(618) |
| 怪物 `Monster_` | 7 | `01621140`(28) |

也就是说：**要角色素材，解 7 个包就够了，不是 1985 个。**

### 目录结构也有规律

```
blocks/00      1446 个包 / 55.6 GB    ← 基础内容，占 98%
blocks/01-15    36 个包 / 几十 MB     ← 版本更新增量，几乎全是 MiHoYoBinData
```

想要新版本的东西，看编号大的目录。

### 实现

`--dry-run` 只解析不写盘，比完整导出快约 7 倍（单包 0.85s vs 6.5s），
复用同一套并发编排，实测 **6 个包 2.7 秒 → 全量约 15 分钟**。

索引按包记录「类型计数 + 名前缀计数 + 少量示例名」，体积远小于存全部文件名。
已索引且体积/时间未变的包会跳过，因此可以中断续跑。

`asset` 事件为此新增了 `source` 字段 —— 一次调用可以喂多个包，
不带来源就无法把资源归到具体的包上。

界面在「资源定位」页：搜索 → 勾选 → 「只解选中的包」，
直接把这几个包作为输入送进解包流程（`onlyPackages`）。

---

## 内存：导出期才是大头，而且与输入体积不成比例

这是全量解包最容易踩的坑，也是「跑到半夜机器重启」的根因。

实测同一个 45 MB 资源包：

| 阶段 | 峰值内存 |
| --- | --- |
| 解析（`--dry-run`，不导出） | 0.5 GB |
| **完整导出** | **3.9 GB**（约 80 倍输入体积） |

大头是贴图的解码/编码缓冲，按**贴图数量**而非输入字节增长
（该包有 233 张 2048×2048 贴图）。因此：

* 早先 `BATCH_BUDGET_BYTES = 192 MB` 对应峰值可达 **15 GB** —— 实测正是这个量级；
* 并发 4 路就是 4 × 4 GB = 16 GB，**足以把整机拖到重启**；
* 试过在导出循环里每 20 项强制 `GC.Collect`：实测 3965 MB，与不回收的 3984 MB
  无差别 —— 说明这些是**活跃引用**而非可回收垃圾，所以没有保留那段代码。

现在的取值：

| 项 | 值 | 依据 |
| --- | --- | --- |
| 批次预算 | **48 MB** | 约 4 GB/批 |
| 并发内存模型 | **80 MB / 1 MB 输入** | 实测拟合 |
| 并发上限 | **3** | 再多是拿稳定性换速度 |
| 单批内存看门狗 | `min(总内存 × 50%, 8 GB)` | 8 GB 对正常批次留一倍余量 |
| 单批时长看门狗 | 30 分钟 | 兜住慢速失控 |

### 坏包会被自动隔离

某些资源包会让引擎**无限膨胀**：`blocks/00/15424869.blk`（49 MB）实测在 25 秒内
输出 **94 万行**「Unable to load object」，内存从 0.8 GB 涨到 16 GB 且永不结束 ——
该包里的 CAB 对象表被误读（PathID 全为负数），引擎拿到天文数字的对象列表，
逐个尝试、逐个失败、同时不断缓存。

看门狗会杀掉这种批次，并**拆开逐个重试**，确认到底是哪一个包有问题：
好包照常解完，坏包按名字报出来。一个坏包不该让 92 GB 的任务全废。

---

## 主进程 OOM：资源库索引的缓冲区churn

崩溃日志的特征：**JS 堆只有 150 MB，但 `pooled: 110 MB`**，
报 `CppHeap allocation failure`。

`pooled` 是 V8 的 **ArrayBuffer 分配池** —— 也就是说涨的是**原生内存**，
不是 JS 对象。**调大 `--max-old-space-size` 对这种崩溃没有用。**

来源是资源库索引的流式读取。每次查询要完整扫一遍 477 MB 的索引文件，
而早期实现：

```js
const buf = Buffer.allocUnsafe(1 << 20)          // 每次调用新分配
const chunk = Buffer.concat([leftover, buf.subarray(0, n)])   // 每轮再分配
leftover = Buffer.from(chunk.subarray(off))      // 每轮还分配
```

在 477 MB 上就是**上千次分配**。而资源库面板是**常驻挂载**的
（切到别的视图也不卸载），多翻几页就够把池推到 110 MB。

实测（15 轮「查询 + 统计」，每轮 2 次全量扫描）：

| | arrayBuffers |
| --- | --- |
| 修复前 | 4.3 MB → **48.9 MB**（约 3 MB/轮） |
| 修复后 | 2.1 MB → **2.1 MB**（30 轮零增长） |

做法两条：**两块固定缓冲 + 跨调用复用**，循环体内零分配。

> 跨块记录的拼接尤其容易写错。第一版用「残留 + 本块」增量拼接，结果在
> `continue` 时丢掉了本块剩余数据，还会把 `carryLen` 累到越界。
> 现在改成：读一块 → 把「残留 + 本块」memcpy 进固定工作区 → 顺序切记录 →
> 尾部不完整的部分留作下次残留。简单、可验证、零分配。

## 拆分重试的成本放大

看门狗终止一个批次后，会把它**拆开逐个重试**，以确认到底是哪个包有问题。
这在「一个坏包 + 几个好包」时很有价值，但**成本会放大**：

* 停滞判定是 3 分钟；
* 一个 64 文件的批次拆开就是 **192 分钟**，全花在反复确认同一个问题上。

实测用 9 个小包复现：22 分钟只产出一个包的结果。

现在**只对 ≤8 个文件的批次拆**；更大的批次直接整批跳过并如实报出包名，
由用户决定是否排除。宁可少救几个好包，也不要无谓地跑几小时。

---

## 挂起：导出 Shader 会永久卡住

实测 `blocks/00/00612967.blk`：

| | |
| --- | --- |
| `--dry-run`（不导出） | **18 秒跑完**，阶段 `scan → load → filter → summary` |
| 全类型导出 | **永久卡住**，进度停在 `Shader 0%`，0 个文件产出 |

隔离验证：

```
--types Shader        → 卡死（45 秒+，0 文件）
--types MonoBehaviour → 秒完
```

即**导出单个 Shader 资源就会挂住**，与资源包本身无关。

可疑处是 `ShaderConverter.ConvertSerializedShader`：`decompressedLength` 等长度值
**从着色器数据里读出**，随后直接 `new byte[decompressedLength]`。
已加长度上限（64 MB）守卫，但**实测未触发** —— 说明该包的长度值在正常范围内，
挂点在更深处。**根因尚未定位**。

### 兜底：把判据从「阶段」改成「沉默」

早先的检测只盯 `load` 阶段，对这类「加载很快、导出挂死」的情况完全无效；
内存看门狗也不涨到阈值。用户看到的就是「第 1/973 批 · 0% · 一直不动」。

现在不看卡在哪个阶段，只看**多久没有任何动静**：引擎在导出时每个资源都报一次进度，
因此「整整 3 分钟一条事件都没有」本身就是病态的确凿信号，与阶段和类型都无关。

实测（一个会挂的包 + 一个正常的包同批）：

```
终止: stalled | 阶段 export | 类型 Shader
失败批次: stuck.blk[stalled]
导出文件: 2305          ← 同批的正常包完整导出
最终状态: succeeded
```

终止信息会**报出卡住的类型名**，界面据此提示用户「可在保留类型里取消勾选」。
一个坏类型不再让整个任务停摆。

---

## 病态资源包：卡在加载阶段

有一类包会让引擎**永远跑不完**。实测 `blocks/00/15424869.blk`（49 MB）：

| 指标 | 正常包 | 这个包 |
| --- | --- | --- |
| 加载速度 | 几千个对象/秒 | **约 440 个对象/秒** |
| 单个 CAB 的对象数 | 几十到几百 | 几千 |
| 解析失败率 | 约 3.4% | 23% |
| 结局 | 秒级完成 | 内存涨到 16 GB，永不结束 |

**试过两条判据，都打不中：**

1. 「对象表被误读」——按对象数（>10 万）或失败率（>95%）判定。
   它单个 CAB 只有几千个对象、失败率 23%，两个条件都不满足。
2. 内存看门狗——要等涨到 8 GB，几分钟里进度条完全不动，
   用户感受就是「卡住了」。

**现在靠阶段判定，这条最可靠**：正常的加载阶段是**秒级**的
（再大的包也就几十秒），因此**卡在 `load` 超过 3 分钟就是病态**，
不必等内存涨满。管理器记录每批当前所处阶段，超时即杀。

实测效果：

```
终止(stalled): 批次在「加载」阶段停留超过 3 分钟仍未进入导出，已终止
失败批次: bad.blk[stalled]
成功导出: 116          ← 同批的好包照常解完
最终状态: succeeded    ← 不再整批判失败
```

坏包从「永远跑不完」变成 3 分钟放弃，且**同批的其他包不受影响**
（失败后会拆开逐个重试，见下）。

---

## 老状态文件的迁移

修复前的存档没有 `baseline` 字段。若直接按「基线为空」处理，
会把**全部包**报成「游戏更新新增」—— 用户实测看到「新增 1543 个包」，
以为游戏更新了，实际只是上次没跑完。

迁移办法：用**当前扫描结果**就地建立基线，并标记 `migrated`，界面明确说明
「已建立对照基线」。不用已完成记录当基线，是因为那样「没解过但一直都在」的包
仍会被报成新增 —— 那正是用户看到的 1543 这个数字的来源。

---

## 引擎子进程的生命周期（孤儿进程）

**Electron 退出时不会自动收拾 `spawn` 出来的子进程。**

实测有用户重启应用后，上一次运行的引擎仍在跑：

```
PID 53741  运行 38:14  CPU时间 39:29  内存 5.25 GB  状态 R
父进程 PPID = 1（launchd）—— 原来的 Electron 早已退出
```

它占着一个 CPU 核和 5 GB 内存，**和新运行抢资源**。用户感受到的是
「解包很慢」「进度不动」，但看界面完全正常 —— 极难排查。

两道防线：

1. **退出时杀掉所有子进程**（`main.js` 的 `before-quit`）：
   先 SIGTERM，800ms 后 SIGKILL，然后才放行退出流程。
   同时接管 `SIGINT` / `SIGTERM`（Ctrl-C 或 `kill` 主进程）。
2. **启动时清理遗留**（`cleanupOrphanEngines`）：
   应用被强杀或崩溃时第 1 条根本不会执行，只能靠下次启动收尾。

清理的判据很严，**两个条件缺一不可**：

* `PPID === 1`（父进程已死，确实是孤儿）—— 正在跑的解包父进程健在，不会被碰；
* 命令行里含有本程序的 **sidecar 目录** —— 不会误伤用户的其他进程。

> 用 sidecar **目录**而不是可执行文件路径做标记：apphost 模式下命令行是
> `<dir>/xigou ...`，dotnet 模式下是 `dotnet <dir>/Xigou.CLI.dll ...`，
> 两者都含这个目录，而可执行文件名不同。

实测验证（真的起一个孤儿进程再收它）：

```
已启动孤儿引擎 PID: 9294
它的 PPID: 1（确认是孤儿）
清理结果: {"killed":1,"pids":[9294]}   → 已清除
```

安全边界也实测过：父进程仍在运行的引擎**不会被误伤**
（`{"killed":0}` 且进程存活）。

---

## 资源库分页栏不显示：total 曾经是字符串

命中数被截断（超过 20 万）时，`queryLibraryIndex` 曾把 `total` 返回成
字符串 `'>=200000'`。界面据此算：

```js
total > 0                          // '>=200000' > 0 → false（字符串比较得到 NaN）
Math.ceil(total / pageSize)        // NaN
```

于是**整条分页栏都不渲染** —— 用户看到的正是「缺少页码区间和当前页码」。
而且这个 bug 只在**无筛选的大目录**下出现（小目录不会触发截断），刚好是最需要
分页的场景。

现在 `total` **恒为数字**，截断与否由 `capped` 单独表达，由界面决定怎么显示
（分页栏显示为 `≥200,000 项`）。

分页栏同时补上了**条目区间**：

```
1–200 / ≥200,000 项 · 第 1 / 1000 页
```

## 搜索改为回车触发

早先是 250ms 防抖**边打边查**。在 370 万条上，每敲一个字都要完整扫一遍
477 MB 的索引 —— 既慢，又让人没法把关键词打完（每敲一下结果就跳一次）。

现在输入框的值与「已提交的查询词」分开：**回车（或点搜索按钮）才真正去查**，
Esc 清空。输入框的值与查询词一致时搜索按钮自动禁用。

---

## 资源库缩略图 403：媒体白名单忘了登记

`xigou-media://` 是**白名单制**：只有登记过的根目录下的文件才允许读，
防止渲染进程用协议去读磁盘上任意路径。

登记原本只在**重建索引**时发生。改成「索引只建一次」之后，
用**已有索引**打开资源库就不再走那条路径 —— 于是根目录从没被登记，
**界面上所有缩略图都 403**：

```
GET xigou-media://%2FVolumes%2FXanadu%2F...%2FArea_MdBuild_SdGround07_Normal.png 403 (Forbidden)
```

修法：把登记放进 `libraryStats`（打开目录时必走），而不是只放在建索引里。
登记本身很便宜，判据也简单 —— **只要用户打开了这个目录，它的图片就该能看**。

回归测试同时守住另一面：目录外的文件、以及不存在的路径**仍然必须被拒绝**，
不能为了修 403 把白名单放空。

---

## 资源库：索引只建一次，筛选不重扫

索引是**快照**，只在两种情况下建立：首次打开该目录时点「建立索引」，
以及产物有新增后点「重建索引」。切换类型/搜索/排序**只查索引**，不碰磁盘目录树。

> 踩过的坑：`runQuery` 曾把 `kinds` / `sort` 等筛选值直接写进 `useCallback`
> 的依赖数组，于是点一下类型筛选就换一个新的 `runQuery`；而 `scan` 依赖 `runQuery`、
> 扫描 effect 又依赖 `scan` —— 连锁反应导致**每次切换筛选都重扫整棵目录树**
> （351 万文件约两分钟）。现在筛选参数走 `useRef`，`runQuery` 标识保持稳定；
> 统计信息也改用只读的 `libraryStats`，不再调用会重建索引的 `scanLibrary`。

## 资源库：索引落盘，不设条目上限

产物规模实测（用户机器，757 个包已完成）：

```
351 万个文件 / 96 万个目录      平均每包 4637 个文件
全量外推（2312 个包）约 1070 万
```

**这个量级不可能放进内存**：按每条一个 JS 对象算要 4 GB 以上，主进程必然 OOM。
早先的实现设了 20 万条上限来躲这个问题 —— 但那让资源库对真实产物基本没用
（只能看到前 2%），用户一眼就发现「怎么只显示 200000 个文件」。

现在改成：

1. 扫描一次，把记录写进 `<输出目录>/.xigou-library.idx`；
2. 查询时**流式读取**该文件，边读边匹配；
3. 分页展示，翻页只重排命中集，不重新遍历磁盘。

记录格式（小端）：

```
magic "XGLI"(4) | version(2) | reserved(2) | count(4) | builtAt(8)
重复 count 次： pathLen(2) | path(UTF-8) | size(4) | mtime(4，秒)
```

实测（351 万文件）：

| | |
| --- | --- |
| 建索引用时 | 125 s |
| 索引文件 | 477 MB |
| **堆内存** | 5 MB → **71 MB**（与文件数无关） |
| 查询 | 133–884 ms |

> 头部长度是 20 而非 16（`4+2+2+4+8`）。早先按 16 算，写 `builtAt`
> （8 字节、偏移 12）时直接越界抛 `ERR_OUT_OF_RANGE`。

界面也从「加载更多」的无限滚动改成了分页：在 370 万条上滚动既找不到东西、
也不知道自己在哪。现在是页码 + 上一页/下一页/首页/末页 + 跳页 + 每页条数。

## Sprite 不是「精灵图」

用户提出过一个很合理的疑问：「原神理论上没有精灵，哪来的精灵图」。

**结论：原神确实没有 2D 精灵，但 Unity 的 `Sprite` 类在这里被 UI 系统大量使用。**
实测某个资源包里的 120 个 Sprite **全部**是 `UI_Img_*` / `UI_Btn_*` 形态的界面元素。

它们的产出与 `Texture2D` 高度重叠：

* 同名同尺寸（884×212 对应 884×212）；
* 但 md5 不同 —— 不是逐字节重复，画的是同一批界面图的不同表达；
* 120 个里有 111 个不与任何 `Texture2D` 逐字节相同。

因此界面上的选项从「精灵图」改名为 **「UI 切片」**，并注明内容与「图片」高度重叠、
一般不必单独勾选 —— 否则会产出一批近似重复的 PNG，白白撑大产物体积。

---

## 音频为什么在资源库里「消失」

音频走的是**完全不同的导出路径**：`<输出>/Audio/<包名>/xxx.wav`，
**没有** `AudioClip` 这一层类型目录。

资源库的分类原本只看父目录名，看到 `Banks8` 认不出来就退回扩展名，
而 `.wav` 没有映射 → 整个音频库被判成 `other`。

修法是两步：

1. 路径里出现 `/Audio/` 直接判为音频；
2. 补一张扩展名 → 类型的兜底表（音频、图片、模型、动画、字体、材质、文本）。

顺带说明：用户觉得「一个音频都没有」，还有一半原因是**进度只到 blocks/00**。
`StreamingAssets/AssetBundles/...` 按字典序排在 `StreamingAssets/AudioAssets/...`
前面，310 个音频包要等 1985 个资源包解完才开始。

---

## 输出体积与磁盘空间

**全量解包的产物远大于输入。** 实测膨胀比离散度极大：

| 输入 | 输出 | 倍率 | 说明 |
| --- | --- | --- | --- |
| 45 MB 资源包 | 67 MB | 1.5× | 贴图为主 |
| 26 MB 资源包 | 45 MB | 1.7× | |
| 129 MB 音频包 | 454 MB | **3.5×** | PTADPCM 解码成**无压缩** WAV |
| 1 MB 小资源包 | 15 MB | **15×** | 里面是成百上千个小文本/脚本资源 |
| 1 MB 资源包 | 0 MB | 0× | 无可导出内容 |

按包数算，**中位数只有 1.6 MB** —— 小包占绝大多数，而它们的膨胀比最高。
因此**不能拿一两个大包去外推**（我早期就这么估错过，把总量低估了近 5 倍）。

真实整体数据（用户实测，2295 个包 / 92 GB 输入）：**约 967 GB**，整体 10.5×。

因此 `xigou-manager` 在启动前会按「资源包 8× + 音频包 3.5×」估算所需空间、
用 `statfs` 读取可用空间并比较，把结果**展示**给用户。

> 早先这里是**硬性拦截**：空间不足就不让开始。实际用起来很别扭 ——
> 用户往往正在清盘、准备边解边腾地方，或者本来就打算分几次解到不同磁盘；
> 而盘满本身也不会损坏数据（写失败会计入 skipped）。
> 现在只提示、不拦截，决定权交给用户。

---

## 日志量控制（全量解包必需）

全量解包会跑几千个资源包，**任何「逐对象打一条日志」的写法都会变成灾难**。
实测原始实现下，单是 3 个资源包就产生了：

| 事件类型 | 条数 | 原因 |
| --- | --- | --- |
| `log` | 34,356 | 每个解析失败对象一条 Error，消息里还 `Append(e)` 带**完整堆栈** |
| `stderr` | 36,540 | 上述消息同时写 stderr，一条约 20 行 |
| `asset` | 641 | 每个资源一条（界面只用来显示一个计数） |
| `progress` | 662 | 每个资源一条进度 |

合计约 7.2 万次 IPC 推送 —— 而渲染帧一旦被销毁（关窗、开发模式整页重载），
**每一条**都会触发 Electron 内部的 `Render frame was disposed` 报错并刷屏，
用户只能杀进程。

处理方式（每一层都必要）：

1. **解析失败按输入文件聚合**（`AssetsManager.ReadAssets`）。
   实测 `00000890.blk` 从 **522 行 → 1 行**，且信息量更大：

   ```
   [warning] 00000890.blk 有 548 个对象解析失败（AssetBundle×226, Mesh×72,
   Sprite×66, AnimationClip×46, GameObject×38, RectTransform×30）。
   加 --verbose 可查看逐条明细。
   ```

   逐对象详情降级为 `Verbose` 且不带堆栈（堆栈对「布局不匹配」这个结论没有增量信息）。

2. **导出失败不再打堆栈**（`Studio.ExportAssets`）。`Events.Skipped` 已把原因
   带给界面并聚合，再打一遍完整堆栈纯属重复。

3. **IPC 侧合并与限流**（`electron/xigou-manager.js`）：`progress` 与 `asset`
   按 200ms 合并（`asset` 改为推**累计值**），并登记 `webContents` 生命周期，
   确认渲染端消失后不再尝试推送。

收敛结果（同一个 3 资源包任务）：

```
原始   71,558 次推送
现在       58 次推送      （约 1/1200）
```

4. **逐条事件攒批推送**（`exported` / `skipped`）。

   这一条是压垮主进程的直接原因，单独说明：**每个导出文件一条 IPC 消息**，
   渲染进程每条都要跑一次 React 状态更新 + 列表重渲染。只要它跟不上，
   消息就堆在主进程的**原生**队列里 —— 实测堆到 130 MB 后 V8 直接报
   `V8 process OOM (Oilpan: Large allocation.)`。

   ⚠️ 那不是 JS 对象泄漏，所以**调大 `--max-old-space-size` 没有用**，
   只能减少消息条数。现在按 300ms / 200 条攒批，批次里带累计计数供界面对账。

   实测（4 个资源包、全类型导出，10584 个文件）：

   | | 数量 |
   | --- | --- |
   | 内部逐条事件 | 11,236 |
   | IPC 推送 | **430** |

   其中 `exported-batch` 116 条、`skipped-batch` 43 条、`progress` 226 条。

界面另有 1 秒一次的 `xigou-get-job` 轮询兜底，因此合并不会让进度看起来卡顿。

---

## 资源库索引的内存约束

全量解包的产物是**百万量级**：约 2000 个资源包 × 每个几十个 CAB 目录，
输出结构形如 `<包>/<CAB>/<类型>/<文件>`。

早期实现给每个文件建一个六字段对象、并用 `readdirSync` 遍历，
单条目约 400 字节 —— 百万文件就是几百 MB，实测把 Electron 主进程直接撑到
**V8 OOM**（`Oilpan: Large allocation`）。`readdirSync` 在大目录上一次性
物化上万个 `Dirent` 也是「Large allocation」的直接来源。

现在的做法：

1. **流式遍历**：`opendirSync` + `readSync`，不再一次性物化整个目录；
2. **紧凑索引**：每条只存 `rel / size / mtime` 三个字段，
   文件名与类型在查询时按需推导（父目录名 + 扩展名），省掉一半以上内存；
3. **硬上限**：20 万条，超出即停止并如实上报 `truncated`，界面显示「已截断」；
4. **查询不构造中间数组**：直接在平铺数组上筛，只记录命中下标。

实测（20 万个文件、14910 个目录）：

```
扫描用时    1.66 s
堆内存增量  约 62 MB
（在 --max-old-space-size=256 的受限堆下完成，未 OOM）
```

而早期实现在同一规模下会 OOM。

---

## 已知限制

1. **DXBC 着色器反汇编**不可用（依赖 Windows `d3dcompiler`）。着色器字节码仍会完整导出，
   只是不附带反汇编文本。Metal / GLSL 路径不受影响。
2. **FBX 导出**不可用（Autodesk 未提供 arm64 macOS 产物）。请使用 `--model-format obj`
   或 `gltf` / `glb`；传入 `.fbx` 会抛出明确的说明性异常而非静默失败。
3. **流式贴图**（`m_StreamData`）需要对应的 `.resS` 资源。若只加载单个资源包而该资源
   位于其他包中，会读取失败或读到不完整数据。建议加载游戏资源目录以获得完整结果。
4. **贴图预览需处理透明通道**：原神 UI 贴图的透明区域常残留 RGB 噪声（游戏内
   因 alpha=0 不可见）。预览时应将 alpha 合成到棋盘格背景上，否则会被误判为解码损坏。

---

## 许可与署名

本目录代码继承上游 MIT 许可，原始版权归：

```
Copyright (c) 2016 Radu
Copyright (c) 2016-2020 Perfare
Copyright (c) 2022-2024 Razmoth
Copyright (c) 2024-2026 Escartem
```

原生库：

- `natives/ooz` — [powzix/ooz](https://github.com/powzix/ooz)（经 zao 的 fork），Oodle 解压
- `natives/texture2ddecoder` — [KiruyaMomochi/Texture2DDecoder](https://github.com/KiruyaMomochi/Texture2DDecoder)（Kyaru fork），MIT
- `natives/acl-mhy` — [nfrechette/acl](https://github.com/nfrechette/acl) 与 rtm，包装层 by Razmoth
