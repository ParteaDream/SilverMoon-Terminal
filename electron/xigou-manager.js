/**
 * SilverMoon Terminal — 析构万理 · 侧车进程管理器
 *
 * 职责：把 native/xigou 编译出的 .NET CLI（xigou）当作子进程驱动起来，
 * 逐行解析它输出的 NDJSON 事件流，转发给渲染进程，并支持取消。
 *
 * 为什么需要这一层：
 *   * 解包是 CPU/IO 重活，跑在主进程会冻结界面；必须独立进程。
 *   * 现有代码库里没有任何「spawn + 流式读取」的先例（全仓只有两处 execSync
 *     和一处 detached spawn(stdio:'ignore')），所以这里新建子系统。
 *   * 设计对齐 download-manager.js 的既有约定：任务注册表 + webContents.send
 *     推送 + cancel(id)，这样前端的进度/取消体验与下载功能一致。
 *
 * 进程模型：
 *   渲染进程 --invoke--> 主进程 --spawn--> dotnet xigou.dll
 *      ^                                        |
 *      +-------- 'xigou-event' (NDJSON) --------+
 */

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { EventEmitter } = require('events');
const os = require('os');

// ── 常量 ────────────────────────────────────────────────────────────────────

/** 取消时的宽限期：先 SIGTERM，超时后 SIGKILL */
const CANCEL_GRACE_MS = 3000;

/** 已结束任务在注册表里的保留时长，便于前端补取最终状态 */
const FINISHED_TTL_MS = 30_000;

/** 单行 NDJSON 的最大长度，防御性上限（正常事件都在 1KB 内） */
const MAX_LINE_BYTES = 1024 * 1024;

/** 运行时探测结果缓存时长 */
const RUNTIME_CACHE_MS = 60_000;

/** 需要的 .NET 主版本 */
const REQUIRED_DOTNET_MAJOR = 10;

/**
 * dotnet 常见安装位置。GUI 应用从 Finder 启动时 PATH 往往不含
 * /usr/local/bin 或 ~/.dotnet，所以必须显式探测。
 */
const DOTNET_CANDIDATES = [
  // 官方 install 脚本 / pkg 安装器的默认落点（/usr/local/bin/dotnet 只是软链，
  // 自定义安装目录时可能不存在，因此把真实路径也列上）
  '/usr/local/share/dotnet/dotnet',
  '/usr/local/bin/dotnet',
  '/opt/homebrew/bin/dotnet',
  '/opt/homebrew/share/dotnet/dotnet',
  path.join(os.homedir(), '.dotnet', 'dotnet'),
  '/usr/share/dotnet/dotnet',
  '/etc/paths.d/dotnet',
];

// ── 工具 ────────────────────────────────────────────────────────────────────

function fileExists(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function dirExists(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/**
 * 在候选路径与 PATH 中定位 dotnet 可执行文件。
 * @returns {string|null}
 */
function findDotnetExecutable() {
  // 显式指定优先：允许用户/测试指向非标准安装位置
  const override = process.env.XIGOU_DOTNET_PATH;
  if (override && fileExists(override)) return override;

  for (const candidate of DOTNET_CANDIDATES) {
    if (fileExists(candidate)) return candidate;
  }

  const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathEntries) {
    const candidate = path.join(dir, 'dotnet');
    if (fileExists(candidate)) return candidate;
  }

  return null;
}

/**
 * 解析 `dotnet --list-runtimes` 的输出，判断是否满足要求。
 * 输出形如：`Microsoft.NETCore.App 10.0.12 [/usr/local/share/dotnet/shared/...]`
 * @returns {{satisfied: boolean, versions: string[], raw: string}}
 */
function parseRuntimes(stdout) {
  const versions = [];
  for (const line of String(stdout || '').split('\n')) {
    const m = line.match(/^Microsoft\.NETCore\.App\s+(\d+)\.(\d+)\.(\d+)/);
    if (m) versions.push(`${m[1]}.${m[2]}.${m[3]}`);
  }

  const satisfied = versions.some((v) => Number(v.split('.')[0]) >= REQUIRED_DOTNET_MAJOR);
  return { satisfied, versions, raw: String(stdout || '') };
}

// ── 管理器 ──────────────────────────────────────────────────────────────────

/**
 * 可解包的包体扩展名。
 *
 * 刻意不含 .resS —— 那是 .assets 的流式附属数据，由引擎按同名规则自动发现，
 * 单独当输入喂进去只会报「无法识别」。也不含 .dll/.json 这类非资源文件。
 */
const PACKAGE_EXTENSIONS = new Set([
  '.blk', '.block', '.unity3d', '.bundle', '.bin', '.pck', '.bnk', '.assets', '.bytes',
])

/** 没有扩展名的 Unity 数据文件（关卡与全局元数据）。 */
const EXTENSIONLESS_PACKAGE = /^(level\d+|globalgamemanagers|mainData)$/i

/**
 * 全量解包时跳过的目录。
 *
 * Managed/Native/Plugins 里是几千个托管与原生 DLL，SDKCaches/Persistent 是运行时
 * 缓存 —— 它们都不是资源包。不跳过的话光是遍历就要多花好几秒，而且毫无产出。
 */
const SKIP_DIRS = new Set(['Managed', 'Native', 'Plugins', 'SDKCaches', 'Persistent', '.DS_Store'])

/** 单批的输入体积上限。 */
// 每批的输入体积上限。
//
// ⚠️ 这个值必须按**导出期内存**来定，而不是按解析内存。实测（45 MB 资源包）：
//
//     解析（--dry-run，不导出）    0.5 GB
//     完整导出                     3.9 GB      ← 约 80 倍输入体积
//
// 大头是贴图的解码/编码缓冲，按**贴图数量**而非输入字节数增长。
// 原来取 192 MB，对应峰值可达 15 GB —— 实测正是这个量级，
// 也是并发后把整机拖重启的直接原因。现在压到 48 MB（约 4 GB/批）。
const BATCH_BUDGET_BYTES = 48 * 1024 * 1024

/** 单批的文件数上限（避免一堆小文件拼成一批时进度粒度太粗）。 */
const BATCH_MAX_FILES = 64

/**
 * 从相对路径推导类型与大类。
 *
 * 类型优先取**父目录名**：输出结构是 <包>/<CAB>/<TypeString>/<文件>，
 * 比扩展名可靠（.json 既可能是 MonoBehaviour 也可能是 TextAsset）。
 * 扫描与查询两条路径共用这个函数，避免两处规则各写一份而慢慢漂移。
 */
function libraryClassify(rel) {
  const path = require('path')
  const parent = path.basename(path.dirname(rel))
  const ext = path.extname(rel).toLowerCase().slice(1)

  // 音频走的是完全不同的导出路径：<输出>/Audio/<包名>/xxx.wav，
  // **没有** AudioClip 这一层类型目录。只看父目录名会把整个音频库判成 other
  // —— 用户反馈「资源库里一个音频都没有」就是这个原因。
  if (/(^|\/)Audio\//.test(rel)) {
    return { type: 'AudioClip', kind: 'audio' }
  }

  // 类型目录（输出的常规形态）
  if (LIBRARY_TYPES.has(parent)) {
    return { type: parent, kind: LIBRARY_KIND[parent] }
  }

  // 扩展名兜底：没有类型目录时（音频、以及各种平铺输出）按扩展名判断
  if (ext && LIBRARY_EXT_KIND[ext]) {
    return { type: LIBRARY_EXT_KIND[ext].type, kind: LIBRARY_EXT_KIND[ext].kind }
  }
  return { type: ext || 'other', kind: 'other' }
}

/**
 * 输出目录里的类型目录名 → 资源库的大类。
 *
 * 类型目录名来自引擎的 AssetGroupOption.ByType，即 Unity 的类名；
 * 映射到大类是为了让筛选器给出「图片/音频/模型」这种用户能理解的选项，
 * 而不是几十个 Unity 内部类名。
 */
const LIBRARY_KIND = {
  Texture2D: 'image', Sprite: 'image', RenderTexture: 'image',
  TextAsset: 'text', MonoBehaviour: 'text', Shader: 'text',
  Mesh: 'model',
  AnimationClip: 'anim', Animator: 'anim', AnimatorController: 'anim',
  Font: 'font',
  Material: 'material',
  AudioClip: 'audio',
}

/**
 * 扩展名 → 类型/大类。
 *
 * 用于没有类型目录的输出（音频就是一例）。也覆盖用户手工把产物挪过位置的场景：
 * 只要扩展名还在，分类就不会退化。
 */
const LIBRARY_EXT_KIND = {
  wav: { type: 'AudioClip', kind: 'audio' },
  ogg: { type: 'AudioClip', kind: 'audio' },
  wem: { type: 'AudioClip', kind: 'audio' },
  mp3: { type: 'AudioClip', kind: 'audio' },
  m4a: { type: 'AudioClip', kind: 'audio' },
  png: { type: 'Texture2D', kind: 'image' },
  jpg: { type: 'Texture2D', kind: 'image' },
  jpeg: { type: 'Texture2D', kind: 'image' },
  webp: { type: 'Texture2D', kind: 'image' },
  tga: { type: 'Texture2D', kind: 'image' },
  bmp: { type: 'Texture2D', kind: 'image' },
  dds: { type: 'Texture2D', kind: 'image' },
  obj: { type: 'Mesh', kind: 'model' },
  fbx: { type: 'Mesh', kind: 'model' },
  anim: { type: 'AnimationClip', kind: 'anim' },
  controller: { type: 'AnimatorController', kind: 'anim' },
  ttf: { type: 'Font', kind: 'font' },
  otf: { type: 'Font', kind: 'font' },
  mat: { type: 'Material', kind: 'material' },
  txt: { type: 'TextAsset', kind: 'text' },
  json: { type: 'TextAsset', kind: 'text' },
  xml: { type: 'TextAsset', kind: 'text' },
  csv: { type: 'TextAsset', kind: 'text' },
  bytes: { type: 'TextAsset', kind: 'text' },
}

/** 会被当作类型目录名识别的集合（用于从路径推断类型）。 */
const LIBRARY_TYPES = new Set(Object.keys(LIBRARY_KIND))

/** 资源库每页条数。 */
const LIBRARY_PAGE_SIZE = 200

/**
 * 资源库索引文件的头部长度（字节）。
 *
 * magic(4) + version(2) + reserved(2) + count(4) + builtAt(8) = 20。
 * 早先按 16 算，写 builtAt（8 字节，偏移 12）时越界 —— 记录格式一动就要同步改这个值。
 */
const LIBRARY_INDEX_HEADER = 20

/** 逐条事件攒批的上限与间隔。见 _queueItems。 */
const ITEM_BATCH_MAX = 200
const ITEM_BATCH_INTERVAL_MS = 300

/**
 * 单次查询最多收集的命中数。
 *
 * 索引本身**不设上限**（落盘存储，实测 757 个包就有 351 万文件、全量约 1070 万，
 * 放磁盘没问题）。这里限制的是一次查询的命中集：排序需要全量键，
 * 命中太多既慢又占内存。截断时如实上报 capped，界面提示把关键词写具体些。
 */
const LIBRARY_MAX_HITS = 200000

/** 本机可用内存（MB）。用于算并发度。 */
function getAvailableMemoryMb() {
  try {
    // free + reclaimable 的粗略估计：Node 没有跨平台的「可用」口径，
    // 用 totalmem 的固定比例反而更稳（free 会被缓存挤到很低而误判）。
    return Math.round(require('os').totalmem() / 1048576);
  } catch {
    return 8192;
  }
}

/**
 * 进度事件的最小推送间隔（毫秒）。
 *
 * 全量解包实测约 48 条 progress/秒。往渲染进程推这么密既没必要（界面也画不出
 * 48 次进度变化），又会把「渲染帧已销毁」这类 Electron 内部报错放大成刷屏 ——
 * 那个错误是异步打日志的，try/catch 拦不住，只能从源头降低发送次数。
 * 界面另有 1 秒一次的轮询兜底，因此合并不会让进度看起来卡顿。
 */
const PROGRESS_PUSH_INTERVAL_MS = 200

/**
 * 断点续跑的状态文件名（放在输出目录里）。
 *
 * 为什么放在输出目录而不是应用配置里：状态与「这批文件解到哪了」强绑定，
 * 换个输出目录就该重新开始。放一起也让用户可以直接删掉它来强制重跑。
 */
const STATE_FILE = '.xigou-state.json'

/**
 * 状态文件格式版本。
 *
 * v1 记的是「已完成批次」，v2 改成「已完成包体」。
 * 必须改的原因：批次是按顺序按体积切出来的，游戏更新新增一个包就会让后续
 * 批次的内容整体错位，批次键全变 —— 结果是「只多了一个包」却要重跑几乎全部。
 * 以包体为粒度后，新增/变更的包单独重解，未变的原样跳过。
 */
const STATE_VERSION = 2

class XigouManager extends EventEmitter {
  /**
   * @param {object} opts
   * @param {string} opts.projectRoot 项目根目录（开发模式下用于定位 native/xigou）
   * @param {string} [opts.resourcesPath] 打包后 process.resourcesPath
   * @param {boolean} [opts.isPackaged]
   */
  constructor(opts = {}) {
    super();
    this.projectRoot = opts.projectRoot || process.cwd();
    this.resourcesPath = opts.resourcesPath || process.resourcesPath || '';
    this.isPackaged = Boolean(opts.isPackaged);

    /** @type {Map<string, object>} jobId -> job */
    this.jobs = new Map();
    this._idCounter = 0;
    this._runtimeCache = null;

    /**
     * 允许渲染进程通过 xigou-media:// 读取的根目录集合。
     *
     * 安全考量：贴图缩略图需要渲染进程直接读磁盘文件，但绝不能把任意路径
     * 暴露出去（否则一个 XSS 就能读遍用户主目录）。因此只登记用户显式选择过的
     * 导出目录，协议处理器再据此做包含性校验。既有的 local-media 协议被限定在
     * 图片目录内，无法复用于导出目录。
     * @type {Set<string>}
     */
    this.mediaRoots = new Set();
  }

  /**
   * 杀掉所有仍在运行的引擎子进程。
   *
   * 为什么必须显式做：Electron 退出时**不会**自动收拾 spawn 出来的子进程。
   * 实测有用户重启应用后，上一次运行的引擎还在跑 —— 38 分钟、5.25 GB、
   * 占满一个 CPU 核，父进程已经变成 launchd（PID 1），却仍在和新运行抢资源。
   * 表现就是「解包很慢」「进度不动」，但看界面完全正常。
   *
   * @param {boolean} force 直接 SIGKILL（退出流程里用，没时间等优雅退出）
   */
  killAllChildren(force = false) {
    const kids = []
    for (const job of this.jobs.values()) {
      for (const c of (job.children || [])) {
        if (c && c.pid && c.exitCode === null) kids.push(c)
      }
      if (job.child && job.child.pid && job.child.exitCode === null) kids.push(job.child)
    }
    for (const c of kids) {
      try { c.kill(force ? 'SIGKILL' : 'SIGTERM') } catch { /* 已退出 */ }
    }
    return kids.length
  }

  /**
   * 清理**上一次运行遗留的**引擎进程（父进程已死、被 launchd 收养的孤儿）。
   *
   * 只在「命令行里出现本程序引擎的可执行文件路径」且「PPID 为 1」时才杀 ——
   * 两个条件缺一不可，避免误伤用户的其他进程。
   */
  async cleanupOrphanEngines() {
    // 用 sidecar **目录**作为标记，而不是可执行文件路径：
    // apphost 模式下命令行是 `<dir>/xigou ...`，dotnet 模式下是
    // `dotnet <dir>/Xigou.CLI.dll ...`，两者都含有这个目录，而可执行文件名不同。
    let marker = null
    try {
      const runtime = await this.detectRuntime()
      marker = runtime?.sidecar?.dir || null
    } catch { /* 运行时探测失败就不清理 */ }
    if (!marker) return { killed: 0, skipped: 'unknown-engine-path' }
    return new Promise((resolve) => {
      execFile('/bin/ps', ['-eo', 'pid=,ppid=,command='], { maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
        if (err) return resolve({ killed: 0, error: err.message })
        const mine = []
        for (const line of String(out).split('\n')) {
          const t = line.trim()
          if (!t) continue
          const m = /^(\d+)\s+(\d+)\s+(.*)$/.exec(t)
          if (!m) continue
          const pid = parseInt(m[1], 10)
          const ppid = parseInt(m[2], 10)
          const cmd = m[3]
          if (ppid !== 1) continue              // 父进程还活着 → 不是孤儿，别碰
          if (!cmd.includes(marker)) continue   // 不是本程序的引擎 → 别碰
          if (pid === process.pid) continue
          mine.push({ pid, cmd })
        }
        for (const { pid } of mine) {
          try { process.kill(pid, 'SIGKILL') } catch { /* 已退出 */ }
        }
        resolve({ killed: mine.length, pids: mine.map((x) => x.pid) })
      })
    })
  }

  /** 登记一个可供渲染进程读取图片的根目录（任务启动时自动调用）。 */
  allowMediaRoot(dir) {
    if (!dir) return;
    try {
      this.mediaRoots.add(fs.realpathSync(dir));
    } catch {
      // 目录还不存在（首次导出）：记录规范化路径即可
      this.mediaRoots.add(path.resolve(dir));
    }
  }

  /**
   * 校验某文件是否落在已登记的根目录内。
   * 用 realpath 解析符号链接后再比较，避免通过软链绕过前缀检查。
   */
  isMediaAllowed(filePath) {
    if (!filePath) return false;
    let real;
    try {
      real = fs.realpathSync(filePath);
    } catch {
      return false;
    }

    for (const root of this.mediaRoots) {
      let realRoot = root;
      try { realRoot = fs.realpathSync(root); } catch { /* 用登记时的路径 */ }

      const rel = path.relative(realRoot, real);
      // rel 不以 .. 开头且不是绝对路径 => 确实位于根目录之内
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return true;
    }
    return false;
  }

  // ── 路径解析 ──────────────────────────────────────────────────────────────

  /**
   * 定位解包引擎。
   *
   * 两种形态：
   *   apphost —— 发布产物里的原生可执行文件 `xigou`（dist/xigou/ 或 <resources>/xigou/）。
   *              它自行定位 .NET 运行时，**不要求 dotnet 在 PATH 上**，是首选。
   *   dotnet  —— 开发期的 bin 目录，只有 xigou.dll，需要显式 `dotnet xigou.dll`。
   *
   * 候选按「新到旧」排列：打包目录 → 发布产物 → Release 构建 → Debug 构建。
   */
  resolveSidecar() {
    const candidates = [];

    if (this.isPackaged && this.resourcesPath) {
      candidates.push(path.join(this.resourcesPath, 'xigou'));
      candidates.push(path.join(this.resourcesPath, 'app.asar.unpacked', 'xigou'));
    }

    // 发布产物（build-macos.sh --publish）
    candidates.push(path.join(this.projectRoot, 'native', 'xigou', 'dist', 'xigou'));

    const cliRoot = path.join(this.projectRoot, 'native', 'xigou', 'src', 'Xigou.CLI', 'bin');
    for (const config of ['Release', 'Debug']) {
      candidates.push(path.join(cliRoot, config, 'net10.0'));
      candidates.push(path.join(cliRoot, config, 'net10.0', 'osx-arm64'));
    }

    // 环境变量指定时**只**看这一个目录 —— 这是「强制指定」而非「优先候选」。
    //
    // 为什么必须是强制：测试要构造「引擎缺失」的场景，只能靠指向一个不存在的目录。
    // 若它只是优先候选，探测失败后仍会回落到真实产物目录，于是开发机一旦
    // 装好引擎与运行时，本该失败的用例反而会通过（实测踩过这个坑：
    // 机器上装了 .NET 10 之后，未就绪引导的用例开始超时）。
    if (process.env.XIGOU_SIDECAR_DIR) {
      const forced = process.env.XIGOU_SIDECAR_DIR;
      const apphost = path.join(forced, 'xigou');
      const dll = path.join(forced, 'xigou.dll');
      if (fileExists(apphost) && !apphost.endsWith('.dll')) {
        try {
          fs.accessSync(apphost, fs.constants.X_OK);
          return { dir: forced, apphost, dll, mode: 'apphost', found: true, checked: [forced], forced: true };
        } catch { /* 没有执行位，退回 dotnet 模式 */ }
      }
      if (fileExists(dll)) {
        return { dir: forced, apphost: null, dll, mode: 'dotnet', found: true, checked: [forced], forced: true };
      }
      return { dir: forced, apphost: null, dll: null, mode: null, found: false, checked: [forced], forced: true };
    }

    for (const dir of candidates) {
      const apphost = path.join(dir, 'xigou');
      // apphost 必须是可执行文件；同名的 xigou.dll 不算
      if (fileExists(apphost) && !apphost.endsWith('.dll')) {
        try {
          fs.accessSync(apphost, fs.constants.X_OK);
          return { dir, apphost, dll: path.join(dir, 'xigou.dll'), mode: 'apphost', found: true, checked: candidates };
        } catch {
          // 没有执行位：退回到 dotnet 模式（下面会找到同目录的 xigou.dll）
        }
      }
    }

    for (const dir of candidates) {
      const dll = path.join(dir, 'xigou.dll');
      if (fileExists(dll)) {
        return { dir, apphost: null, dll, mode: 'dotnet', found: true, checked: candidates };
      }
    }

    return { dir: null, apphost: null, dll: null, mode: null, found: false, checked: candidates };
  }

  /**
   * apphost 定位运行时的方式：优先看 DOTNET_ROOT 环境变量，再走默认探测。
   * 非标准安装位置（例如用户用 dotnet-install.sh 装到 ~/.dotnet）必须显式给出，
   * 否则 apphost 会报 “You must install .NET to run this application”。
   */
  /**
   * 求 DOTNET_ROOT（apphost 用它定位运行时）。
   *
   * **必须先解析符号链接。** macOS 上 dotnet 的可执行文件常常只是个软链：
   *   /usr/local/bin/dotnet -> /usr/local/share/dotnet/dotnet
   * 直接取 dirname 会得到 /usr/local，而那里没有 shared/Microsoft.NETCore.App，
   * apphost 随即报 "You must install .NET to run this application."。
   * 探测逻辑又会把那句话归类成「没装运行时」—— 于是用户明明装好了却被告知没装，
   * 完全无从下手。实测踩过这个坑。
   */
  _dotnetRoot(dotnetPath) {
    if (!dotnetPath) return null;

    const looksLikeRoot = (dir) => Boolean(dir) && dirExists(path.join(dir, 'shared'));

    let real = dotnetPath;
    try {
      real = fs.realpathSync(dotnetPath);   // 跟随软链到真实文件
    } catch {
      // realpath 失败（路径不存在等）就退回原路径继续判断
    }

    const realDir = path.dirname(real);
    if (looksLikeRoot(realDir)) return realDir;

    // 少数布局把可执行文件放在 <root>/bin 下，真实路径旁边没有 shared，
    // 但上一层有（如 <root>/bin/dotnet + <root>/shared）。
    const parent = path.dirname(realDir);
    if (looksLikeRoot(parent)) return parent;

    // 都不是标准布局：仍返回真实目录，至少不比原来更差
    return dirExists(realDir) ? realDir : null;
  }

  /** 组装启动命令：apphost 直接执行，否则走 dotnet + dll。 */
  _buildCommand(runtime, args) {
    if (runtime.sidecar.mode === 'apphost') {
      return { command: runtime.sidecar.apphost, argv: args };
    }
    return { command: runtime.dotnetPath, argv: [runtime.sidecar.dll, ...args] };
  }

  _spawnEnv(runtime) {
    const env = {
      ...process.env,
      DOTNET_CLI_TELEMETRY_OPTOUT: '1',
      DOTNET_NOLOGO: '1',
      // 让 .NET 在侧车目录里找原生库（libAnimeStudio.Ooz.dylib 等）
      DYLD_LIBRARY_PATH: runtime.sidecar.dir,
    };

    const root = this._dotnetRoot(runtime.dotnetPath);
    if (root) env.DOTNET_ROOT = root;

    return env;
  }

  /**
   * 探测运行环境是否就绪。
   * 返回结构化结果而非抛异常 —— 前端要据此渲染引导页。
   */
  async detectRuntime({ force = false } = {}) {
    if (!force && this._runtimeCache && Date.now() - this._runtimeCache.at < RUNTIME_CACHE_MS) {
      return this._runtimeCache.value;
    }

    const sidecar = this.resolveSidecar();

    if (!sidecar.found) {
      const value = {
        ready: false,
        reason: 'sidecar-missing',
        message: '未找到解包引擎（xigou.dll）。请先运行 native/xigou/build-macos.sh 完成构建。',
        sidecar: { found: false, checked: sidecar.checked },
      };
      this._runtimeCache = { at: Date.now(), value };
      return value;
    }

    const dotnetPath = findDotnetExecutable();

    // apphost 模式：可执行文件自带宿主，不要求 dotnet 在 PATH 上。
    // 直接探测它能否跑起来 —— 失败信息里会写明缺运行时。
    if (sidecar.mode === 'apphost') {
      let probe;
      try {
        probe = await this._probeSidecar(sidecar, ['--list-games'], 30000);
      } catch (e) {
        const missing = /install \.NET|framework.*not found|You must install/i
          .test(String(e.stderr || '') + String(e.message || ''));
        // 找到了 dotnet 却仍报「要装 .NET」，通常是 DOTNET_ROOT 指错了地方，
        // 而不是真的没装 —— 两种情况要给用户完全不同的指引。
        const misconfigured = missing && Boolean(dotnetPath);
        const value = {
          ready: false,
          reason: misconfigured ? 'dotnet-root-mismatch' : (missing ? 'dotnet-missing' : 'sidecar-broken'),
          message: misconfigured
            ? `找到了 .NET（${dotnetPath}），但解包引擎无法用它启动，通常是运行时根目录识别有误。`
            : missing
            ? `未检测到 .NET ${REQUIRED_DOTNET_MAJOR} 运行时。析构万理需要它来运行解包引擎。`
            : `解包引擎无法启动：${String(e.message || '').split('\n')[0]}`,
          installUrl: 'https://dotnet.microsoft.com/download/dotnet/10.0',
          installHint: 'brew install --cask dotnet-sdk',
          sidecar: { found: true, dir: sidecar.dir, mode: 'apphost', natives: this._listNatives(sidecar.dir) },
          dotnetPath: dotnetPath || null,
        };
        this._runtimeCache = { at: Date.now(), value };
        return value;
      }

      const value = {
        ready: true,
        reason: 'ok',
        message: '运行环境就绪',
        mode: 'apphost',
        dotnetPath: dotnetPath || null,
        runtimeVersions: dotnetPath ? await this._queryRuntimes(dotnetPath) : [],
        sidecar: {
          found: true,
          dir: sidecar.dir,
          mode: 'apphost',
          apphost: sidecar.apphost,
          natives: this._listNatives(sidecar.dir),
        },
      };
      this._runtimeCache = { at: Date.now(), value };
      return value;
    }

    if (!dotnetPath) {
      const value = {
        ready: false,
        reason: 'dotnet-missing',
        message: `未检测到 .NET 运行时。析构万理需要 .NET ${REQUIRED_DOTNET_MAJOR} 运行时。`,
        installUrl: 'https://dotnet.microsoft.com/download/dotnet/10.0',
        installHint: 'brew install --cask dotnet-sdk',
        sidecar: { found: true, dir: sidecar.dir },
      };
      this._runtimeCache = { at: Date.now(), value };
      return value;
    }

    let probe;
    try {
      probe = await this._runDotnet(dotnetPath, ['--list-runtimes'], 15000);
    } catch (e) {
      const value = {
        ready: false,
        reason: 'dotnet-broken',
        message: `无法执行 .NET 运行时：${e.message}`,
        sidecar: { found: true, dir: sidecar.dir },
        dotnetPath,
      };
      this._runtimeCache = { at: Date.now(), value };
      return value;
    }

    const parsed = parseRuntimes(probe.stdout);

    if (!parsed.satisfied) {
      const value = {
        ready: false,
        reason: 'runtime-too-old',
        message: parsed.versions.length
          ? `已安装 .NET ${parsed.versions.join(' / ')}，但需要 .NET ${REQUIRED_DOTNET_MAJOR} 或更高版本。`
          : `未检测到 .NET ${REQUIRED_DOTNET_MAJOR} 运行时。`,
        installUrl: 'https://dotnet.microsoft.com/download/dotnet/10.0',
        installHint: 'brew install --cask dotnet-sdk',
        installedVersions: parsed.versions,
        sidecar: { found: true, dir: sidecar.dir },
        dotnetPath,
      };
      this._runtimeCache = { at: Date.now(), value };
      return value;
    }

    const value = {
      ready: true,
      reason: 'ok',
      message: '运行环境就绪',
      dotnetPath,
      runtimeVersions: parsed.versions,
      sidecar: {
        found: true,
        dir: sidecar.dir,
        dll: sidecar.dll,
        natives: this._listNatives(sidecar.dir),
      },
    };
    this._runtimeCache = { at: Date.now(), value };
    return value;
  }

  _listNatives(dir) {
    try {
      return fs.readdirSync(dir).filter((f) => f.endsWith('.dylib'));
    } catch {
      return [];
    }
  }

  /** 直接执行侧车（apphost 模式）。 */
  _probeSidecar(sidecar, args, timeoutMs) {
    return new Promise((resolve, reject) => {
      execFile(sidecar.apphost, args, {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          ...process.env,
          DOTNET_CLI_TELEMETRY_OPTOUT: '1',
          DOTNET_NOLOGO: '1',
          ...(this._dotnetRoot(findDotnetExecutable())
            ? { DOTNET_ROOT: this._dotnetRoot(findDotnetExecutable()) }
            : {}),
        },
      }, (error, stdout, stderr) => {
        if (error) {
          error.stdout = stdout;
          error.stderr = stderr;
          return reject(error);
        }
        resolve({ stdout, stderr });
      });
    });
  }

  /** 尽力而为地查询运行时版本（拿不到就返回空数组，不影响就绪判定）。 */
  async _queryRuntimes(dotnetPath) {
    try {
      const { stdout } = await this._runDotnet(dotnetPath, ['--list-runtimes'], 15000);
      return parseRuntimes(stdout).versions;
    } catch {
      return [];
    }
  }

  /** 通用执行（供 listGames 等短任务使用）；env 可传，用于注入 DOTNET_ROOT。 */
  _execCommand(command, argv, timeoutMs, env) {
    return new Promise((resolve, reject) => {
      execFile(command, argv, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: env || process.env },
        (error, stdout, stderr) => {
          if (error) {
            error.stdout = stdout;
            error.stderr = stderr;
            return reject(error);
          }
          resolve({ stdout, stderr });
        });
    });
  }

  _runDotnet(dotnetPath, args, timeoutMs) {
    return new Promise((resolve, reject) => {
      execFile(dotnetPath, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) {
            error.stdout = stdout;
            error.stderr = stderr;
            return reject(error);
          }
          resolve({ stdout, stderr });
        });
    });
  }

  /** 列出引擎支持的游戏（用于 UI 的游戏选择器）。 */
  async listGames() {
    const runtime = await this.detectRuntime();
    if (!runtime.ready) return { success: false, ...runtime };

    try {
      const { command, argv } = this._buildCommand(runtime, ['--list-games']);
      const { stdout } = await this._execCommand(command, argv, 30000, this._spawnEnv(runtime));

      const games = [];
      for (const line of stdout.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed.type === 'games' && Array.isArray(parsed.items)) {
            games.push(...parsed.items);
          }
        } catch { /* 忽略非 JSON 行 */ }
      }

      return { success: true, games };
    } catch (e) {
      return { success: false, reason: 'list-games-failed', message: e.message };
    }
  }

  // ── 任务生命周期 ──────────────────────────────────────────────────────────

  getActiveSummaries() {
    this._gcFinished();
    return Array.from(this.jobs.values()).map((j) => this._summary(j));
  }

  getJob(jobId) {
    const job = this.jobs.get(jobId);
    return job ? this._summary(job) : null;
  }

  /**
   * 启动一次解包任务。
   *
   * @param {object} params
   * @param {string[]} params.inputs      输入文件/目录
   * @param {string}   params.outputDir   导出目录
   * @param {object}   [params.options]   透传给 CLI 的其余选项
   * @param {Electron.WebContents} [params.webContents] 进度推送目标
   * @returns {Promise<{success: boolean, jobId?: string, error?: string}>}
   */
  async start(params, webContents) {
    const { inputs, outputDir, options = {} } = params || {};

    if (!Array.isArray(inputs) || inputs.length === 0) {
      return { success: false, error: '至少需要一个输入路径' };
    }
    if (!outputDir) {
      return { success: false, error: '必须指定导出目录' };
    }

    const runtime = await this.detectRuntime();
    if (!runtime.ready) {
      return { success: false, error: runtime.message, reason: runtime.reason, runtime };
    }

    const args = this._buildArgs(inputs, outputDir, options);
    const jobId = `xigou-${++this._idCounter}-${Date.now()}`;

    // 导出目录随即对渲染进程可读（用于渲染导出的贴图缩略图）
    this.allowMediaRoot(outputDir);

    const job = {
      id: jobId,
      inputs,
      outputDir,
      args,
      webContents: webContents || null,
      state: 'running',
      startedAt: Date.now(),
      finishedAt: null,
      exitCode: null,
      child: null,
      cancelTimer: null,
      counters: { exported: 0, skipped: 0, assets: 0, errors: 0 },
      progress: { current: 0, total: 0, percent: 0, stage: null },
      phase: 'starting',
      summary: null,
      fatalError: null,
      recentSkipped: [],
      recentExported: [],
      stderrTail: [],
      logTail: [],
    };

    this.jobs.set(jobId, job);
    this._trackWebContents(job.webContents, job);

    const { command, argv } = this._buildCommand(runtime, args);

    let child;
    try {
      child = spawn(command, argv, {
        cwd: runtime.sidecar.dir,
        // stdout 承载 NDJSON 协议；stderr 承载人类可读诊断
        stdio: ['ignore', 'pipe', 'pipe'],
        env: this._spawnEnv(runtime),
      });
    } catch (e) {
      job.state = 'failed';
      job.fatalError = e.message;
      job.finishedAt = Date.now();
      return { success: false, error: `无法启动解包引擎：${e.message}` };
    }

    job.child = child;
    this._attachStreams(job, child);

    child.on('error', (err) => {
      job.fatalError = err.message;
      this._finish(job, 'failed', null);
    });

    child.on('close', (code, signal) => {
      if (job.state === 'cancelled') {
        this._finish(job, 'cancelled', code);
      } else if (job.fatalError) {
        this._finish(job, 'failed', code);
      } else if (code === 0) {
        this._finish(job, 'succeeded', code);
      } else {
        this._finish(job, 'failed', code, signal);
      }
    });

    this._push(job, { type: 'started', jobId, args });

    return { success: true, jobId };
  }

  /**
   * 扫描游戏数据目录，找出所有可解包的包体。
   *
   * 纯 Node 侧实现：只做目录遍历与大小统计，不启动引擎——用户点「全量解包」前
   * 需要先看到「要处理多少、多大」，这个预览必须是秒回的。
   *
   * @param {string} gameDir 游戏数据目录（通常是 YuanShen_Data）
   * @returns {{gameDir: string, files: Array, totals: object, error?: string}}
   */
  scanGameDir(gameDir) {
    const fs = require('fs')
    const path = require('path')

    if (!gameDir || !fs.existsSync(gameDir)) {
      return { gameDir, files: [], totals: { count: 0, bytes: 0, audio: 0, asset: 0 }, error: '目录不存在' }
    }

    const files = []
    let bytes = 0
    let audioCount = 0

    const walk = (dir) => {
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return // 权限不足等情况直接跳过，不中断整次扫描
      }
      for (const e of entries) {
        const full = path.join(dir, e.name)

        // withFileTypes 对符号链接一律返回 isFile()=false、isDirectory()=false，
        // 必须显式解析目标类型。把游戏目录做软链到外置盘是常见做法
        // （原神本体 90 GB+），不处理的话扫描结果会是「0 个资源包」，
        // 而用户看着满目录的文件完全不知道为什么。
        let isDir = e.isDirectory()
        let isFile = e.isFile()
        if (e.isSymbolicLink()) {
          try {
            const st = fs.statSync(full) // 跟随链接；悬空链接会抛出
            isDir = st.isDirectory()
            isFile = st.isFile()
          } catch {
            continue
          }
        }

        if (isDir) {
          if (SKIP_DIRS.has(e.name)) continue
          walk(full)
          continue
        }
        if (!isFile) continue

        const ext = path.extname(e.name).toLowerCase()
        if (!PACKAGE_EXTENSIONS.has(ext) && !EXTENSIONLESS_PACKAGE.test(e.name)) continue

        let st
        try { st = fs.statSync(full) } catch { continue }
        const size = st.size
        if (size === 0) continue // 空文件没有可解的内容（原神目录里确实有）

        const isAudio = ext === '.pck'
        if (isAudio) audioCount++
        files.push({
          path: full,
          rel: path.relative(gameDir, full),
          size,
          // mtime 用于「游戏更新后哪些包变了」的对比与续跑判定
          mtime: Math.round(st.mtimeMs),
          kind: isAudio ? 'audio' : 'asset',
        })
        bytes += size
      }
    }

    walk(gameDir)
    files.sort((a, b) => a.rel.localeCompare(b.rel, 'en', { numeric: true }))

    return {
      gameDir,
      files,
      totals: { count: files.length, bytes, audio: audioCount, asset: files.length - audioCount },
    }
  }

  // ── 断点续跑的状态 ────────────────────────────────────────────────────────

  _statePath(outputDir) {
    const path = require('path')
    return path.join(outputDir, STATE_FILE)
  }

  /** 读取输出目录里的续跑状态；不存在或版本不符时返回一个空状态。 */
  _loadState(outputDir) {
    const fs = require('fs')
    const path = require('path')
    const empty = { version: STATE_VERSION, gameDir: null, files: {}, baseline: {}, updatedAt: 0 }
    try {
      const file = this._statePath(outputDir)
      if (!fs.existsSync(file)) return empty
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!raw || raw.version !== STATE_VERSION) return empty
      return { ...empty, ...raw }
    } catch {
      // 状态文件损坏（写到一半断电等）时当作没有，重新跑一遍总比卡住好
      return empty
    }
  }

  _saveState(outputDir, state) {
    const fs = require('fs')
    const path = require('path')
    try {
      fs.mkdirSync(outputDir, { recursive: true })
      state.updatedAt = Date.now()
      // 先写临时文件再 rename：避免中途失败留下半截 JSON 让下次读不出来
      const tmp = path.join(outputDir, STATE_FILE + '.tmp')
      fs.writeFileSync(tmp, JSON.stringify(state))
      fs.renameSync(tmp, this._statePath(outputDir))
    } catch (e) {
      this.emit('warning', `无法写入续跑状态：${e.message}`)
    }
  }

  /**
   * 判断某个包体是否已经解过。
   *
   * 判定用「体积 + 修改时间」而非内容哈希：原神更新会重写整个包文件，
   * 这两个字段足以识别变化，而对 92 GB 数据做全量哈希要读很久。
   * 任一不符即视为需要重新解包（也是「游戏更新后自动重解变化包」的依据）。
   */
  _isDone(state, file) {
    const rec = state.files && state.files[file.rel]
    if (!rec) return false
    return rec.size === file.size && rec.mtime === file.mtime
  }

  /** 把一批包体标记为已完成。 */
  _markDone(state, items) {
    state.files = state.files || {}
    for (const f of items) {
      state.files[f.rel] = { size: f.size, mtime: f.mtime, at: Date.now() }
    }
  }

  /**
   * 估算全量解包需要的输出空间，并与目标磁盘的可用空间比较。
   *
   * 膨胀比取值依据（实测）：
   *   * 45 MB 资源包 → 1.5×
   *   * 26 MB 资源包 → 1.7×
   *   * 129 MB 音频包 → 3.5×（PTADPCM 解码成**无压缩** WAV，这一项最大）
   *   * 1 MB 小资源包 → 最高 15×（里面是成百上千个小文本/脚本资源）
   *   * 用户实测整体 → 10.5×（2295 个包、92 GB 输入 → 约 967 GB）
   *
   * 因此按类别分别取系数再求和。宁可高估：低估会让用户白跑一整晚才发现盘满。
   */
  estimateOutputSpace(scan, outputDir) {
    const fs = require('fs')
    const path = require('path')

    let assetBytes = 0
    let audioBytes = 0
    for (const f of scan.files) {
      if (f.kind === 'audio') audioBytes += f.size
      else assetBytes += f.size
    }

    const ASSET_RATIO = 8        // 小资源包占多数，取偏保守的 8×
    const AUDIO_RATIO = 3.5
    const projectedBytes = Math.round(assetBytes * ASSET_RATIO + audioBytes * AUDIO_RATIO)

    let freeBytes = 0
    try {
      // 输出目录可能还不存在，往上找到第一个存在的祖先再问
      let probe = path.resolve(outputDir)
      while (probe !== path.dirname(probe) && !fs.existsSync(probe)) {
        probe = path.dirname(probe)
      }
      const st = fs.statfsSync(probe)
      freeBytes = Number(st.bavail) * Number(st.bsize)
    } catch {
      freeBytes = 0   // 取不到就不拦，只提示
    }

    // 留 10% 余量：解包过程中还有临时文件与文件系统开销
    const needed = projectedBytes * 1.1
    return {
      assetBytes,
      audioBytes,
      projectedBytes,
      freeBytes,
      ratio: scan.totals.bytes ? projectedBytes / scan.totals.bytes : 0,
      insufficient: freeBytes > 0 && needed > freeBytes,
    }
  }

  /** 当前扫描结果的 {相对路径: {size, mtime}} 视图。用于基线对照。 */
  _snapshotPackages(scan) {
    const out = {}
    for (const f of scan.files) out[f.rel] = { size: f.size, mtime: f.mtime }
    return out
  }

  /** 当前扫描结果里哪些是「已解过」的。 */
  _doneCount(state, files) {
    let n = 0
    for (const f of files) if (this._isDone(state, f)) n++
    return n
  }

  /**
   * 续跑预览：告诉界面「这次要跑几批、能跳过几批」。
   * 用户点开始之前就该知道，而不是跑起来才发现白跑。
   */
  previewResume(gameDir, outputDir) {
    if (!gameDir || !outputDir) return { success: false, error: '缺少目录参数' }
    const scan = this.scanGameDir(gameDir)
    if (scan.error || scan.files.length === 0) {
      return { success: false, error: scan.error || '没有找到可解包的资源包' }
    }
    const state = this._loadStateWithMigration(outputDir, scan)
    const pendingFiles = scan.files.filter((f) => !this._isDone(state, f))
    const doneFiles = scan.totals.count - pendingFiles.length
    const pendingBatches = this._buildBatches(pendingFiles)
    const allBatches = this._buildBatches(scan.files)

    return {
      success: true,
      totalBatches: allBatches.length,
      totalFiles: scan.totals.count,
      totalBytes: scan.totals.bytes,
      doneFiles,
      doneBatches: allBatches.length - pendingBatches.length,
      pendingFiles: pendingFiles.length,
      pendingBatches: pendingBatches.length,
      pendingBytes: pendingFiles.reduce((n, f) => n + f.size, 0),
      hasState: Boolean(state.updatedAt),
      // 老存档迁移：界面据此提示「已建立对照基线」，而不是声称有一堆新增
      migrated: Boolean(state._migrated),
      lastRunAt: state.updatedAt || 0,
      diff: this._diffPackages(scan, state),
      space: this.estimateOutputSpace(scan, outputDir),
    }
  }

  /**
   * 读取续跑状态，并把**修复前写下的老状态文件**迁移过来。
   *
   * 早先的存档没有 baseline 字段（「哪些包变了」当时是拿已完成记录比的，那是个 bug）。
   * 若直接按「基线为空」处理，会把**全部包**报成「游戏更新新增」——
   * 用户会以为游戏更新了，实际只是没跑完。
   *
   * 迁移办法：把已完成记录当作基线。这些包既然解过，就说明见过，
   * 天然不可能是「新增」。
   */
  _loadStateWithMigration(outputDir, scan = null) {
    const state = this._loadState(outputDir)
    const files = state.files || {}
    const baseline = state.baseline || {}
    if (Object.keys(baseline).length === 0 && Object.keys(files).length > 0) {
      // 用**当前扫描结果**做基线，而不是只用已完成记录。
      //
      // 只用已完成记录的话，那些「没解过但一直都在」的包仍会被报成「新增」——
      // 正是用户看到「新增 1543 个包」的来源。老存档里根本没有可靠的「之前长什么样」，
      // 此时声称任何包是新的都是猜测；不如就地建立基线，并明确告诉用户。
      const seeded = {}
      if (scan && scan.files) {
        for (const f of scan.files) seeded[f.rel] = { size: f.size, mtime: f.mtime }
      } else {
        for (const [rel, rec] of Object.entries(files)) {
          seeded[rel] = { size: rec.size, mtime: rec.mtime }
        }
      }
      state.baseline = seeded
      state._migrated = true
    }
    return state
  }

  /**
   * 对比当前游戏目录与**基线快照**，找出新增 / 变更 / 移除的包体。
   *
   * 注意：基线是 state.baseline，**不是** state.files。
   *
   * 早先这里用的是 state.files（已完成记录），结果是灾难性的误导：
   * 一个 2295 个包的任务跑到 769 个中断后，剩下 1526 个「还没解」的包
   * 会被报成「新增 1543 个包」—— 用户以为游戏更新了，实际上只是没跑完。
   * 「哪些包变化了」与「哪些包解过了」是两件事，必须分开记。
   */
  _diffPackages(scan, state) {
    const prev = state.baseline || {}
    const cur = this._snapshotPackages(scan)
    const added = []
    const changed = []
    let unchanged = 0

    for (const [rel, info] of Object.entries(cur)) {
      const old = prev[rel]
      if (!old) added.push({ rel, size: info.size })
      else if (old.size !== info.size || old.mtime !== info.mtime) {
        changed.push({ rel, size: info.size, oldSize: old.size })
      } else unchanged++
    }

    const removed = Object.keys(prev).filter((rel) => !cur[rel]).map((rel) => ({ rel }))

    return {
      added, changed, removed, unchanged,
      baselineAt: state.updatedAt || 0,
      hasBaseline: Object.keys(prev).length > 0,
    }
  }

  /**
   * 把文件列表切成若干个「单次调用引擎」的批次。
   *
   * 为什么必须分批：引擎会把一批里所有资源包解析出的内容常驻内存（实测每个
   * 45 MB 资源包约 140 MB 峰值）。原神 blocks/ 有 55 GB，一次性喂进去需要
   * 约 200 GB 内存 —— 这正是引擎侧那道规模闸门要拦的情况。分批是唯一可行的做法。
   *
   * @returns {Array<Array<object>>}
   */
  _buildBatches(files, budgetBytes = BATCH_BUDGET_BYTES, maxFiles = BATCH_MAX_FILES) {
    const batches = []
    let cur = []
    let curBytes = 0

    for (const f of files) {
      // 单个文件本身就超预算（例如 130 MB 的 .pck）：独占一批，
      // 否则它会永远塞不进任何批次，被静默丢掉。
      const alone = f.size >= budgetBytes
      if (cur.length && (curBytes + f.size > budgetBytes || cur.length >= maxFiles)) {
        batches.push(cur); cur = []; curBytes = 0
      }
      cur.push(f); curBytes += f.size
      if (alone) { batches.push(cur); cur = []; curBytes = 0 }
    }
    if (cur.length) batches.push(cur)

    return batches.map((b, i) => ({
      index: i,
      files: b.map((f) => f.path),
      // 保留原始记录：批次完成后要按「每个包的 rel/size/mtime」逐条记账
      items: b,
      bytes: b.reduce((sum, f) => sum + f.size, 0),
      count: b.length,
    }))
  }

  /**
   * 全量解包：扫描 → 分批 → 串行执行，对外表现为**一个**任务。
   *
   * 串行而非并行是刻意的：每批本身就会吃满若干 GB 内存，并行跑几批等于把内存
   * 需求乘以并发数，正是分批要避免的事。
   */
  async startBatch(params, webContents) {
    const { gameDir, outputDir, options = {} } = params || {}

    if (!gameDir) return { success: false, error: '必须指定游戏数据目录' }
    if (!outputDir) return { success: false, error: '必须指定导出目录' }

    const runtime = await this.detectRuntime()
    if (!runtime.ready) {
      return { success: false, error: runtime.message, reason: runtime.reason, runtime }
    }

    const scan = this.scanGameDir(gameDir)
    if (scan.error) return { success: false, error: `无法读取游戏目录：${scan.error}` }
    if (scan.files.length === 0) {
      return { success: false, error: '该目录下没有找到可解包的资源包（.blk/.pck/.assets 等）' }
    }

    // 「资源定位」选中一部分包后只解这些 —— 不必为了几个角色模型跑完 2295 个包。
    // 传进来的是相对路径，这里过滤掉已经不存在的。
    let selectedScan = scan
    if (Array.isArray(options.onlyPackages) && options.onlyPackages.length > 0) {
      const want = new Set(options.onlyPackages)
      const files = scan.files.filter((f) => want.has(f.rel))
      if (files.length === 0) {
        return { success: false, error: '选中的包在游戏目录里已不存在，请重新建立索引' }
      }
      selectedScan = {
        ...scan,
        files,
        totals: {
          count: files.length,
          bytes: files.reduce((a, f) => a + f.size, 0),
        },
      }
    }

    // 磁盘空间预检。实测整体膨胀比可达 10 倍以上（小资源包里大量文本/脚本类
    // 资源展开得特别厉害），而一个完整的原神全量解包接近 1 TB ——
    // 不问一声就开跑，用户很可能在几小时后才发现盘满，白跑一整晚。
    // 空间估算只做**提示**，不再拦截。
    //
    // 早先这里是硬性 return：空间不足就不让开始。实际用起来很别扭 ——
    // 用户往往正在清盘、准备边解边腾地方，或者本身就打算分几次解到不同磁盘。
    // 解包本身也不会因为盘满而损坏数据（写失败会被记为 skipped）。
    // 因此改为把估算值交给界面展示，由用户自己决定。
    //
    // 注意：这里**还没有 job**，所以不能走 _push（那是「往某个任务推事件」的接口，
    // 传一个参数会让 payload 变成 undefined 并抛
    // 「Cannot read properties of undefined (reading 'type')」—— 实测就是这么崩的）。
    // 空间提示随返回值交给界面展示。
    const space = this.estimateOutputSpace(selectedScan, outputDir)
    const spaceWarning = space.insufficient
      ? `输出磁盘空间可能不足：预计需要约 ${Math.round(space.projectedBytes / 1e9)} GB，`
        + `当前可用 ${Math.round(space.freeBytes / 1e9)} GB。仍会继续解包，盘满后写入会失败并计入跳过。`
      : null

    // 断点续跑：默认开启。已经解过的包体（体积+修改时间一致）直接跳过，
    // 这样 92 GB 的活被中断后不必从头再来；游戏更新后也只重解变化的包。
    const resume = options.resume !== false
    const state = this._loadStateWithMigration(outputDir, selectedScan)
    const pending = resume ? selectedScan.files.filter((f) => !this._isDone(state, f)) : selectedScan.files
    const allBatches = this._buildBatches(selectedScan.files)
    const batches = this._buildBatches(pending)
    // 必须用 selectedScan 而不是 scan：只解选中的包时，分母是**选中**的数量。
    // 用全量长度会让 resumedFiles 虚高，pendingFiles 被算成 0，进度条直接失真。
    const resumedFiles = selectedScan.files.length - pending.length

    const jobId = `xigou-batch-${++this._idCounter}-${Date.now()}`

    this.allowMediaRoot(outputDir)

    const job = {
      id: jobId,
      mode: 'batch',
      gameDir,
      outputDir,
      inputs: [gameDir],
      args: [],
      options,
      webContents: webContents || null,
      state: 'running',
      startedAt: Date.now(),
      finishedAt: null,
      exitCode: null,
      child: null,
      cancelTimer: null,
      counters: { exported: 0, skipped: 0, assets: 0, errors: 0 },
      progress: { current: 0, total: scan.files.length, percent: 0, stage: 'batch' },
      phase: 'batch',
      summary: null,
      fatalError: null,
      recentSkipped: [],
      recentExported: [],
      stderrTail: [],
      logTail: [],
      // 批处理专有状态
      batches,
      batchIndex: -1,
      batchFailures: [],
      totals: scan.totals,
      // 注意：这里是 resumeState 而不是 state —— job.state 是任务状态
      // （running / succeeded），用同名简写会把状态字段整个覆盖掉，
      // 循环里的 `job.state !== 'running'` 判断随即失效。
      resumeState: state,
      stateDirty: false,
      resumedFiles,
      paused: false,
      // 暂停前是「批次之间的空闲」还是「有子进程在跑」，决定 resume 时要不要 SIGCONT
      pauseScope: null,
    }

    this.jobs.set(jobId, job)
    this._trackWebContents(job.webContents, job)
    // 这批要处理的文件数才是进度分母 —— 跳过的不该计入，否则进度条永远到不了头
    job.pendingFiles = selectedScan.totals.count - resumedFiles

    // 刷新基线：本次扫描结果就是「下一次运行时的对照基准」。
    // 必须在这里（diff 已经算完之后）更新，否则「新增了哪些包」永远是空的。
    state.baseline = this._snapshotPackages(scan)
    state.gameDir = gameDir
    this._saveState(outputDir, state)

    this._push(job, {
      type: 'batch-plan',
      jobId,
      totalFiles: scan.totals.count,
      totalBytes: scan.totals.bytes,
      totalBatches: batches.length,
      totalBatchesAll: allBatches.length,
      resumedFiles,
      audio: scan.totals.audio,
      asset: scan.totals.asset,
    })

    if (batches.length === 0) {
      // 全部批次都已完成：不该假装跑一遍，直接给出结论
      job.summary = {
        exported: 0, skipped: 0, total: 0, elapsedMs: 0,
        batches: 0, failedBatches: 0, resumedFiles,
      }
      this._push(job, { type: 'progress', jobId, current: 0, total: 0, percent: 100, stage: 'batch' })
      this._finish(job, 'succeeded', 0)
      return { success: true, jobId, plan: { totalFiles: scan.totals.count, totalBatches: 0, resumedFiles, allDone: true } }
    }

    // 后台推进，立刻把 jobId 交给界面（全量解包要跑很久，不能阻塞返回值）
    // 并发度：按可用内存与核数取一个保守值。
    //
    // 为什么可以并发：引擎进程之间互不共享状态，各写各的输出文件（镜像结构下
    // 每个包各自成目录，不会互相覆盖）。而单个批次内部是纯 CPU（贴图解码 +
    // PNG 编码占了绝大部分），原来的串行执行让 14 核里只用上 1 核。
    //
    // 为什么不能开太大：每批实测约 1~1.5 GB 峰值内存（规模闸门也是按这个估的）。
    // 并发数按「可用内存的 60% ÷ 每批预估」再夹到 [1, 核数-1]。
    // 每批峰值内存：实测 1 个 45 MB 资源包约 580 MB、5 个约 1110 MB，
    // 拟合为「400 MB 基线 + 输入体积 × 3」。192 MB 的批次约 1.0 GB，
    // 取 1100 MB 作为保守估计。
    // ⚠️ 保守优先。实测有用户跑一整晚后**整机重启**，怀疑与并发导致的内存压力有关。
    // 并发带来的加速是线性的，但内存占用也是线性的 —— 一旦把系统拖进重度交换，
    // 损失的不是速度而是整台机器。因此这里刻意压得比「理论最优」低：
    //   * 每批峰值按 1.1 GB 估（实测 5 个 45 MB 包约 1110 MB）
    //   * 只用**总内存的 40%** 做预算（macOS 的 freemem 把缓存算成已用，不可信）
    //   * 上限 4：实测 4 并发已有 3.3× 加速，再往上磁盘先成为瓶颈
    // 每批峰值内存。
    //
    // ⚠️ 早先按「400 MB + 输入 × 3」估，实测差了一个数量级：导出期的内存与
    // **输入体积不成正比**，而是随贴图数量增长（45 MB 包 → 3.9 GB，80 倍）。
    // 用错误的估计值算并发，等于把内存需求乘以并发数后直接压到机器上 ——
    // 有用户因此把整台机器跑到重启。
    //
    // 现在按「每 MB 输入约 80 MB 内存」估，且以**实际批次体积**为准。
    const MB_PER_INPUT_MB = 80
    const maxBatchBytes = job.batches.reduce((a, b) => Math.max(a, b.bytes), 0)
    const perBatchMb = Math.max(1500, Math.round((maxBatchBytes / 1048576) * MB_PER_INPUT_MB))
    const availMb = getAvailableMemoryMb()
    // 只用总内存的 35% 做预算：macOS 的 freemem 把缓存算成已用、不可信，
    // 而留出的余量要够系统本身、Electron 与用户的其他程序用。
    const byMem = Math.max(1, Math.floor((availMb * 0.35) / perBatchMb))
    const byCpu = Math.max(1, require('os').cpus().length - 1)
    // 上限 3：再多就是拿整机稳定性换速度，收益还受磁盘限制。
    const byCap = Math.min(byMem, byCpu, 3)
    const concurrency = Math.max(1, Math.min(byCap, options.concurrency || 99))
    job.concurrency = concurrency

    this._push(job, { type: 'concurrency', jobId, concurrency, availMb, byMem, byCpu })

    this._runBatchLoop(job, runtime, scan, concurrency).catch((e) => {
      job.fatalError = e.message
      this._finish(job, 'failed', null)
    })

    return {
      success: true,
      jobId,
      space,
      spaceWarning,
      plan: {
        totalFiles: selectedScan.totals.count,
        totalBytes: selectedScan.totals.bytes,
        totalBatches: batches.length,
        totalBatchesAll: allBatches.length,
        resumedFiles,
      },
    }
  }

  /**
   * 逐批执行。任一批失败只记录并继续 —— 55 GB 的活不能因为一个坏包全废掉。
   *
   * **并发执行**：批次之间互不共享状态（各写各的输出目录），而单个批次内部是
   * 纯 CPU（贴图解码 + PNG 编码占九成以上）。原来的串行实现让 14 核里只用上 1 核。
   * 这里用一个 worker 池：每个 worker 不断取下一个未处理的批次，直到取完。
   *
   * 并发度由调用方按「可用内存 ÷ 每批峰值」与核数共同夹出来（见 startBatch）。
   */
  async _runBatchLoop(job, runtime, scan, concurrency = 1) {
    const totalFiles = job.pendingFiles || scan.totals.count
    job.completedFiles = 0
    job.batchFractions = new Map()
    let nextIndex = 0

    const runOne = async (i) => {
      const batch = job.batches[i]
      job.batchIndex = i
      job.batchFractions.set(i, 0)

      this._push(job, {
        type: 'batch-start',
        batchIndex: i,
        totalBatches: job.batches.length,
        files: batch.count,
        bytes: batch.bytes,
        firstFile: require('path').basename(batch.files[0] || ''),
      })

      const args = this._buildArgs(batch.files, job.outputDir, {
        ...job.options,
        // 分批时必须显式给出镜像根，否则每批只相对本批文件的公共目录镜像，
        // 不同批次会落到不同层级，拼不回原来的目录结构。
        mirrorRoot: job.gameDir,
      })

      let exitCode = null
      try {
        exitCode = await this._spawnBatch(job, runtime, args, i)
      } catch (e) {
        exitCode = -1
        job.fatalError = job.fatalError || e.message
      }

      if (job.state !== 'running' && job.state !== 'cancelling') return

      // 被看门狗杀掉时，批次里可能只有**一个**包有问题，其余都是好的。
      // 直接整批判失败会白白丢掉最多 64 个包的成果，所以拆开逐个重试：
      // 坏包会再次被看门狗拦下（这次很快），好包正常解完。
      const killedBy = (job.memoryKills || []).some((k) => k.batchIndex === i) ? 'memory'
        : (job.stallKills || []).some((k) => k.batchIndex === i) ? 'stalled'
        : (job.timeoutKills || []).some((k) => k.batchIndex === i) ? 'timeout' : null
      // 拆分重试有**成本放大**：每个文件都要重新跑到看门狗判定为止。
      // 停滞判定是 3 分钟，一个 64 文件的批次拆开就是 192 分钟全花在
      // 「反复确认同一个问题」上（实测用 9 个小包复现过）。
      //
      // 因此只对小批次拆（≤8 个），大批次直接整批跳过并如实报出包名 ——
      // 用户据此排除即可，比无谓地跑几个小时强。
      const MAX_SPLIT = 8
      if (killedBy && batch.files.length > 1 && batch.files.length <= MAX_SPLIT && job.state === 'running') {
        this._push(job, {
          type: 'batch-split',
          batchIndex: i,
          count: batch.files.length,
          message: `批次被终止，正在逐个重试其中的 ${batch.files.length} 个包，以确认是哪一个有问题。`,
        })

        const good = []
        const bad = []
        // 每次重试都要用**独立的** batchIndex：看门狗是按 index 记录击杀的，
        // 复用原批次的 i 会让「上一次的击杀记录」把每次重试都判成被杀，
        // 结果好包也一并算失败，整个拆分毫无意义（踩过）。
        let retrySeq = job.batches.length
        // 必须用 batch.items（扫描结果对象）而不是 batch.files（纯路径字符串）：
        // _buildBatches 读的是 item.path / item.size，喂字符串会得到空批次（踩过）。
        const retryItems = batch.items || []
        for (const item of retryItems) {
          if (job.state !== 'running') break
          const single = this._buildBatches([item])[0]
          if (!single || !single.files.length) { bad.push(require('path').basename(item.path)); continue }
          const subIndex = retrySeq++
          this._push(job, {
            type: 'retry-target',
            batchIndex: subIndex,
            file: require('path').basename(item.path),
            argCount: single.files.length,
            argv0: require('path').basename(single.files[0] || ''),
          })
          let code = null
          try {
            code = await this._spawnBatch(job, runtime, this._buildArgs(single.files, job.outputDir, {
              ...job.options,
              mirrorRoot: job.gameDir,
            }), subIndex)
          } catch {
            code = -1
          }
          const wasKilled = (job.memoryKills || []).some((k) => k.batchIndex === subIndex)
            || (job.timeoutKills || []).some((k) => k.batchIndex === subIndex)
          if (code === 0 && !wasKilled) {
            good.push(item.path)
            this._markDone(job.resumeState, single.items || [])
            job.stateDirty = true
          } else {
            bad.push(require('path').basename(item.path))
          }
        }

        if (job.stateDirty) {
          job.resumeState.gameDir = job.gameDir
          this._saveState(job.outputDir, job.resumeState)
          job.stateDirty = false
        }

        job.completedFiles = (job.completedFiles || 0) + batch.count
        job.batchFractions.delete(i)
        if (good.length) {
          job.splitRecovered = (job.splitRecovered || 0) + good.length
          this._push(job, {
            type: 'batch-recovered',
            batchIndex: i,
            recovered: good.length,
            failed: bad.length,
          })
        }
        if (bad.length) {
          job.counters.errors += bad.length
          job.batchFailures.push({
            batchIndex: i,
            count: bad.length,
            firstFile: bad[0],
            files: bad,
            killed: killedBy,
            exitCode: -1,
            samples: [],
          })
        }
        const splitDone = Math.min(job.completedFiles, totalFiles)
        job.progress = {
          current: splitDone, total: totalFiles,
          percent: totalFiles ? Math.floor((splitDone * 100) / totalFiles) : 100,
          stage: 'batch', batchIndex: i, batchCount: job.batches.length,
          concurrency: job.concurrency || 1,
        }
        this._push(job, { type: 'progress', ...job.progress })
        return
      }

      if (exitCode !== 0 && job.state === 'running') {
        job.counters.errors++
        job.batchFailures.push({
          batchIndex: i,
          count: batch.count,
          firstFile: require('path').basename(batch.files[0] || ''),
          // 被看门狗杀掉的批次要把**全部**包名列出来：问题往往只出在其中一两个包，
          // 用户据此可以单独排除它们，其余照常解。
          files: batch.files.map((f) => require('path').basename(f)),
          killed: (job.memoryKills || []).some((k) => k.batchIndex === i) ? 'memory'
            : (job.stallKills || []).some((k) => k.batchIndex === i) ? 'stalled'
            : (job.timeoutKills || []).some((k) => k.batchIndex === i) ? 'timeout' : null,
          exitCode,
          samples: job.recentSkipped.slice(-2).map((x) => x.reason).filter(Boolean),
        })
        this._push(job, {
          type: 'batch-failed',
          batchIndex: i,
          exitCode,
          count: batch.count,
          firstFile: require('path').basename(batch.files[0] || ''),
        })
      } else if (exitCode === 0) {
        this._push(job, { type: 'batch-done', batchIndex: i })

        // 只有成功的批次才记账 —— 失败的批次下次必须重跑，
        // 否则「续跑」会变成「永久跳过坏批次」。
        this._markDone(job.resumeState, batch.items || [])
        job.stateDirty = true

        if (job.stateDirty) {
          job.resumeState.gameDir = job.gameDir
          this._saveState(job.outputDir, job.resumeState)
          job.stateDirty = false
        }
      }

      // 该批次结束：把它的文件计入已完成，并清掉它的中间进度
      job.completedFiles = (job.completedFiles || 0) + batch.count
      job.batchFractions.delete(i)

      const done = Math.min(job.completedFiles, totalFiles)
      job.progress = {
        current: done,
        total: totalFiles,
        percent: totalFiles ? Math.floor((done * 100) / totalFiles) : 100,
        stage: 'batch',
        batchIndex: i,
        batchCount: job.batches.length,
        concurrency: job.concurrency || 1,
      }
      this._push(job, { type: 'progress', ...job.progress })
    }

    const worker = async () => {
      for (;;) {
        if (job.state !== 'running') return

        // 暂停闸门：批次之间在这里等。若暂停发生在批次执行中，
        // _spawnBatch 已经把子进程 SIGSTOP 住了，这里只保证恢复后不抢先开下一批。
        while (job.paused && job.state === 'running') {
          await new Promise((r) => setTimeout(r, 200))
        }
        if (job.state !== 'running') return

        const i = nextIndex++
        if (i >= job.batches.length) return
        await runOne(i)
      }
    }

    const n = Math.max(1, Math.min(concurrency, job.batches.length))
    await Promise.all(Array.from({ length: n }, () => worker()))

    if (job.state === 'cancelling' || job.state === 'cancelled') {
      this._finish(job, 'cancelled', 0)
      return
    }
    if (job.state !== 'running') return // cancel() 已经收尾

    // 收尾前把进度推到 100%：引擎的最后一条进度事件通常停在九成多
    // （收尾工作没有对应的 progress 回调），不补这一下界面会一直显示 91%。
    job.progress = {
      current: totalFiles,
      total: totalFiles,
      percent: 100,
      stage: 'batch',
      batchIndex: job.batches.length - 1,
      batchCount: job.batches.length,
      concurrency: job.concurrency || 1,
    }
    this._push(job, { type: 'progress', ...job.progress })

    // 收尾落盘。记账在每批成功后就已逐包写入，这里只是补一次最终状态。
    // 失败批次涉及的包没有被标记，下次仍会重跑。
    const failedBatches = job.batchFailures.length
    job.resumeState.gameDir = job.gameDir
    this._saveState(job.outputDir, job.resumeState)

    job.summary = {
      exported: job.counters.exported,
      skipped: job.counters.skipped,
      total: job.exportableTotal || 0,
      elapsedMs: Date.now() - job.startedAt,
      batches: job.batches.length,
      failedBatches,
      resumedFiles: job.resumedFiles || 0,
      concurrency: job.concurrency || 1,
    }
    this._finish(job, failedBatches > 0 && failedBatches === job.batches.length ? 'failed' : 'succeeded', 0)
  }

  /**
   * 启动一批并等它结束。返回退出码。
   *
   * 复用与单次任务相同的 job 对象承载 child / 事件流，这样 getJob、cancel、
   * 渲染进程的事件订阅都不需要为批处理写第二套逻辑。
   */
  /**
   * 子进程内存与时长看门狗。
   *
   * 为什么必须有：某些资源包会让引擎**无限膨胀**。实测 `blocks/00/15424869.blk`
   * （49 MB）在 25 秒内输出 94 万行「Unable to load object」，内存从 0.8 GB 涨到
   * 16 GB 且永不结束 —— 该包里的 CAB 对象表被误读（PathID 全为负数），
   * 引擎拿到天文数字的对象列表，逐个尝试、逐个失败、同时不断缓存。
   *
   * 后果不只是「卡住」：16 GB 的内存压力足以把整台机器拖垮（有用户因此重启）。
   * 所以这里主动盯着子进程的 RSS，越线就杀掉该批次，如实记为失败并继续后面的包 ——
   * 一个坏包不该让 92 GB 的任务全废。
   */
  _startWatchdog(job, child, batchIndex) {
    if (!child || !child.pid) return;
    // 上限取「总内存的 50%」与 8 GB 中的**较小者**。
    //
    // 只按内存比例是不够的：36 GB 的机器上 50% 是 18 GB，等到那时系统早已在重度
    // 交换，用户感受到的就是「整机卡死」。8 GB 对正常批次（48 MB 输入约 4 GB）
    // 留了一倍余量，而失控批次会在拖垮系统之前就被拦下。
    const limitMb = this.memoryLimitMb || Math.min(Math.round(getAvailableMemoryMb() * 0.5), 8192);
    const perBatchMs = this.batchTimeoutMs || 30 * 60 * 1000;

    const monitor = setInterval(() => {
      if (!child.pid || child.exitCode !== null) return;
      execFile('/bin/ps', ['-o', 'rss=', '-p', String(child.pid)], (err, out) => {
        if (err) return;
        const rssMb = parseInt(String(out).trim(), 10) / 1024;
        if (!Number.isFinite(rssMb)) return;
        if (rssMb <= limitMb) return;

        job.memoryKills = job.memoryKills || [];
        job.memoryKills.push({ batchIndex, rssMb: Math.round(rssMb), limitMb });
        this._push(job, {
          type: 'batch-killed',
          batchIndex,
          reason: 'memory',
          rssMb: Math.round(rssMb),
          limitMb,
          message: `批次占用内存 ${Math.round(rssMb)} MB，超过上限 ${limitMb} MB，已终止该批次。`
            + `该资源包可能无法被当前引擎正确解析（对象表误读导致无限膨胀），跳过它不影响其余包。`,
        });
        try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
      });
    }, 3000);

    // ── 停滞检测：卡在**加载**阶段太久 ─────────────────────────────────────
    //
    // 比内存阈值精确得多。实测有个资源包（blocks/00/15424869.blk，49 MB）：
    // 加载阶段以约 440 个对象/秒的速度爬（正常包是几千个/秒），同时不断缓存对象，
    // 20 秒 5.6 万个对象、内存一路涨到 16 GB，**永不结束**。
    //
    // 它的对象数（单个 CAB 几千）达不到「对象表被误读」的判据，
    // 失败率（23%）也达不到异常阈值 —— 靠这些特征都识别不出来。
    // 但「正常的加载阶段是秒级」这件事是确定的：一个包再大，加载也就几十秒。
    // 卡在 load 超过 LOAD_STALL_MS（3 分钟）就是病态，不必等它把内存吃满。
    // 判据是**沉默**：不再看具体卡在哪个阶段，而是「多久没有任何动静」。
    //
    // 为什么改：早先只盯 `load` 阶段，结果漏掉了一整类挂起 —— 实测
    // blocks/00/00612967.blk 加载只要几秒（dry-run 18 秒跑完），却在**导出**阶段
    // 永久卡住：进度停在 `Shader 0%`、内存不涨、一个文件都不产出。
    // 内存看门狗（看内存）和加载检测（看阶段）**都打不中**，用户看到的就是
    // 「第 1/973 批 · 0% · 一直不动」。
    //
    // 引擎在导出时每个资源都会报一次进度，因此「整整 3 分钟一条事件都没有」
    // 本身就是病态的确凿信号，与卡在哪个阶段、哪个类型无关。
    const STALL_MS = 3 * 60 * 1000;
    const stallTimer = setInterval(() => {
      if (!child.pid || child.exitCode !== null) return;
      const last = (job.batchLastAt && job.batchLastAt.get(batchIndex)) || job.startedAt;
      const silentMs = Date.now() - last;
      if (silentMs < STALL_MS) return;

      const phase = (job.batchPhase && job.batchPhase.get(batchIndex)) || '未知';
      const inner = (job.batchInnerStage && job.batchInnerStage.get(batchIndex)) || null;

      job.stallKills = job.stallKills || [];
      job.stallKills.push({ batchIndex, ms: silentMs, phase, inner });
      this._push(job, {
        type: 'batch-killed',
        batchIndex,
        reason: 'stalled',
        phase,
        innerStage: inner,
        message: `批次已有 ${Math.round(silentMs / 60000)} 分钟没有任何进展（阶段：${phase}`
          + (inner ? ` / ${inner}` : '') + `），已终止。`
          + (inner ? `停留在「${inner}」类型的导出上，可在类型选择里取消勾选它。` : '')
          + `跳过该批次不影响其余资源包。`,
      });
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
    }, 15000);

    const timer = setTimeout(() => {
      if (!child.pid || child.exitCode !== null) return;
      job.timeoutKills = job.timeoutKills || [];
      job.timeoutKills.push({ batchIndex, ms: perBatchMs });
      this._push(job, {
        type: 'batch-killed',
        batchIndex,
        reason: 'timeout',
        message: `批次运行超过 ${Math.round(perBatchMs / 60000)} 分钟仍未结束，已终止。`,
      });
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
    }, perBatchMs);

    const stop = () => {
      clearInterval(monitor);
      clearInterval(stallTimer);
      clearTimeout(timer);
    };
    if (typeof monitor.unref === 'function') monitor.unref();
    if (typeof stallTimer.unref === 'function') stallTimer.unref();
    if (typeof timer.unref === 'function') timer.unref();
    return stop;
  }

  _spawnBatch(job, runtime, args, batchIndex) {
    const { command, argv } = this._buildCommand(runtime, args)
    job.args = args

    return new Promise((resolve) => {
      let child
      try {
        child = spawn(command, argv, {
          cwd: runtime.sidecar.dir,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: this._spawnEnv(runtime),
        })
      } catch (e) {
        job.fatalError = job.fatalError || e.message
        resolve(-1)
        return
      }

      // 并发执行时同时存在多个子进程，只记 job.child 会让暂停/取消漏掉其余进程。
      job.children = job.children || new Set()
      job.children.add(child)
      job.child = child
      this._attachStreams(job, child, { batchIndex })

      // 盯住内存与时长：某些包会让引擎无限膨胀（见 _startWatchdog 注释），
      // 不拦的话不只是卡住，还会把整机拖垮。
      const stopWatchdog = this._startWatchdog(job, child, batchIndex)

      let settled = false
      const done = (code) => {
        if (settled) return
        settled = true
        if (typeof stopWatchdog === 'function') stopWatchdog()
        if (job.children) job.children.delete(child)
        if (job.child === child) job.child = null
        resolve(code)
      }

      child.on('error', (err) => {
        job.fatalError = job.fatalError || err.message
        done(-1)
      })
      child.on('close', (code) => done(code === null ? -1 : code))
    })
  }

  /**
   * 扫描已解包目录，建立资源库索引。
   *
   * 全量解包 2000 个资源包会产生**十万量级**的文件，把完整列表推给渲染进程
   * （几十 MB 的 JSON）会把界面直接卡死。因此索引留在主进程里，只把统计信息
   * 和当前页返回给界面，搜索/筛选也走这里。
   *
   * @param {string} root 解包输出根目录
   * @returns {{success: boolean, stats?: object, page?: Array, error?: string}}
   */
  /**
   * 资源库索引：**落盘**的紧凑二进制 + 流式查询。
   *
   * 为什么不能用内存数组：用户的产物实测 757 个包就有 **351 万个文件**，
   * 全量外推约 **1070 万**。按每条一个 JS 对象（路径字符串 + 数字）算要 4 GB 以上，
   * 主进程必然 OOM —— 早先设 20 万条上限就是为了躲这个，但那让资源库对真实产物
   * 基本没用（只能看到前 2%）。
   *
   * 现在改成：
   *
   *   1. 扫描一次，把记录写进 `<输出目录>/.xigou-library.idx` 的二进制文件；
   *   2. 查询时**流式读取**该文件，边读边匹配，只保留命中的下标；
   *   3. 分页展示，翻页只重排命中集，不重新遍历磁盘。
   *
   * 记录格式（小端）：
   *
   *     magic "XGLI" | version u16 | reserved u16 | count u32 | builtAt f64
   *     重复 count 次： pathLen u16 | path(UTF-8) | size u32 | mtime u32(秒)
   *
   * 1070 万条约 1.2 GB，放磁盘没问题；内存里始终只有当前页与命中下标。
   */
  libraryIndexPath(root) {
    const path = require('path')
    return path.join(root, '.xigou-library.idx')
  }

  /** 该输出目录是否已建立索引，以及规模。 */
  libraryIndexInfo(root) {
    const fs = require('fs')
    try {
      const file = this.libraryIndexPath(root)
      const st = fs.statSync(file)
      const fd = fs.openSync(file, 'r')
      try {
        const head = Buffer.alloc(LIBRARY_INDEX_HEADER)
        fs.readSync(fd, head, 0, LIBRARY_INDEX_HEADER, 0)
        if (head.toString('ascii', 0, 4) !== 'XGLI') return { exists: false }
        const count = head.readUInt32LE(8)
        const builtAt = head.readDoubleLE(12)
        return { exists: true, count, builtAt, bytes: st.size }
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      return { exists: false }
    }
  }

  /**
   * 建立资源库索引。可中断续跑：已存在且记录数不为 0 时默认不重建。
   * 通过 NDJSON 事件上报进度，界面显示进度条。
   */
  async buildLibraryIndex(root, options = {}, webContents) {
    const fs = require('fs')
    const path = require('path')

    if (!root || !fs.existsSync(root)) {
      return { success: false, error: '目录不存在' }
    }

    const jobId = `xigou-libidx-${++this._idCounter}-${Date.now()}`
    const job = {
      id: jobId,
      mode: 'library-index',
      state: 'running',
      startedAt: Date.now(),
      webContents: webContents || null,
      counters: { files: 0, dirs: 0 },
      progress: { current: 0, total: 0, percent: 0, stage: 'scan' },
      cancelled: false,
    }
    this.jobs.set(jobId, job)
    this._trackWebContents(job.webContents, job)
    this._push(job, { type: 'library-index-start', jobId, root })

    const outPath = this.libraryIndexPath(root)
    const tmpPath = `${outPath}.part`
    const fd = fs.openSync(tmpPath, 'w')
    // 先占位，最后回填头部
    const header = Buffer.alloc(LIBRARY_INDEX_HEADER)
    header.write('XGLI', 0, 'ascii')
    header.writeUInt16LE(1, 4)
    header.writeUInt32LE(0, 8)
    header.writeDoubleLE(0, 12)
    fs.writeSync(fd, header)

    let count = 0
    let dirs = 0
    let bytesWritten = LIBRARY_INDEX_HEADER
    const stack = [root]
    const chunk = []
    let chunkBytes = 0
    const FLUSH_AT = 4 * 1024 * 1024

    const flush = () => {
      if (!chunk.length) return
      const buf = Buffer.concat(chunk, chunkBytes)
      fs.writeSync(fd, buf)
      bytesWritten += chunkBytes
      chunk.length = 0
      chunkBytes = 0
    }

    const lastPush = { at: 0 }
    const tick = (force) => {
      const now = Date.now()
      if (!force && now - lastPush.at < 500) return
      lastPush.at = now
      job.progress = {
        current: job.counters.files, total: 0,
        percent: 0, stage: 'scan',
        dirs: job.counters.dirs, bytes: bytesWritten,
      }
      this._push(job, { type: 'library-index-progress', jobId, ...job.progress })
    }

    while (stack.length) {
      if (job.cancelled) break
      const dir = stack.pop()
      let dh
      try {
        dh = fs.opendirSync(dir)
      } catch {
        continue
      }
      job.counters.dirs++
      try {
        let entry
        while ((entry = dh.readSync()) !== null) {
          const name = entry.name
          if (name.startsWith('.')) continue   // .xigou-state.json / 索引文件本身都不是资源
          const full = path.join(dir, name)
          let isDir = entry.isDirectory()
          let isFile = entry.isFile()
          if (entry.isSymbolicLink()) {
            try {
              const st = fs.statSync(full)
              isDir = st.isDirectory(); isFile = st.isFile()
            } catch { continue }
          }
          if (isDir) { stack.push(full); continue }
          if (!isFile) continue

          let st
          try { st = fs.statSync(full) } catch { continue }
          const rel = path.relative(root, full)
          const relBytes = Buffer.from(rel, 'utf8')
          if (relBytes.length > 65535) continue   // 理论不可能，防御

          const rec = Buffer.allocUnsafe(2 + relBytes.length + 8)
          rec.writeUInt16LE(relBytes.length, 0)
          relBytes.copy(rec, 2)
          rec.writeUInt32LE(Math.min(st.size, 0xffffffff) >>> 0, 2 + relBytes.length)
          rec.writeUInt32LE(Math.floor(st.mtimeMs / 1000) >>> 0, 6 + relBytes.length)

          chunk.push(rec)
          chunkBytes += rec.length
          count++
          job.counters.files = count
          if (chunkBytes >= FLUSH_AT) { flush(); tick(false) }
        }
      } finally {
        try { dh.closeSync() } catch { /* 已关闭 */ }
      }
    }

    flush()

    // 回填头部
    header.writeUInt32LE(count >>> 0, 8)
    header.writeDoubleLE(Date.now(), 12)
    fs.writeSync(fd, header, 0, LIBRARY_INDEX_HEADER, 0)
    fs.closeSync(fd)

    if (job.cancelled) {
      try { fs.unlinkSync(tmpPath) } catch { /* 忽略 */ }
      job.state = 'cancelled'
      this._push(job, { type: 'library-index-done', jobId, cancelled: true })
      return { success: true, cancelled: true }
    }

    try { fs.renameSync(tmpPath, outPath) } catch (e) {
      job.state = 'failed'
      return { success: false, error: `索引落盘失败：${e.message}` }
    }

    this.allowMediaRoot(root)
    job.state = 'succeeded'
    this._push(job, {
      type: 'library-index-done', jobId,
      count, dirs: job.counters.dirs, bytes: bytesWritten,
    })
    return { success: true, count, dirs: job.counters.dirs, bytes: bytesWritten, indexPath: outPath }
  }

  /**
   * 在索引上查询（流式读取，不把索引读进内存）。
   *
   * 返回命中的**总下标**与当前页；翻页时用同一个 query 再查一次即可 ——
   * 之所以不缓存命中集，是因为命中可能有几十万条，缓存又回到了内存问题。
   */
  queryLibraryIndex(root, opts = {}) {
    const info = this.libraryIndexInfo(root)
    if (!info.exists) {
      return { success: false, reason: 'no-index', error: '资源库索引尚未建立' }
    }

    const {
      query = '', kinds = null, types = null,
      sort = 'name', offset = 0, limit = LIBRARY_PAGE_SIZE, newerThan = 0,
    } = opts

    const kindSet = Array.isArray(kinds) && kinds.length ? new Set(kinds) : null
    const typeSet = Array.isArray(types) && types.length ? new Set(types) : null
    const parts = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean)

    // 命中集只存「第几条」。一条 8 字节，即便命中 20 万条也只有 1.6 MB，
    // 远小于存路径对象（那是早先 OOM 的原因）。
    const hits = []
    let capped = false

    this._streamLibraryIndex(root, (rel, size, mtime, idx) => {
      if (parts.length) {
        const hay = rel.toLowerCase()
        for (const q of parts) { if (!hay.includes(q)) return }
      }
      if (newerThan > 0 && mtime <= newerThan) return
      if (kindSet || typeSet) {
        const { type, kind } = libraryClassify(rel)
        if (kindSet && !kindSet.has(kind)) return
        if (typeSet && !typeSet.has(type)) return
      }
      hits.push(idx)
      if (hits.length >= LIBRARY_MAX_HITS) { capped = true; return false }
    })

    // 排序。键按需从索引里取第二次 —— 只读命中集涉及的位置。
    if (hits.length) {
      const keys = this._librarySortKeys(root, hits, sort)
      hits.sort((a, b) => {
        const ka = keys.get(a)
        const kb = keys.get(b)
        if (ka === undefined || kb === undefined) return 0
        return ka < kb ? -1 : ka > kb ? 1 : 0
      })
    }

    return {
      success: true,
      indexed: info.count,
      builtAt: info.builtAt,
      // total **必须是数字**。早先命中被截断时返回字符串 '>=200000'，
      // 界面用它算 `total > 0` → '>=200000' > 0 是 false（字符串比较得到 NaN），
      // 于是整条分页栏都不渲染；`Math.ceil(total / pageSize)` 也成了 NaN。
      // 截断与否由 capped 单独表达，界面自己决定怎么显示。
      total: hits.length,
      capped,
      offset,
      limit,
      _hits: hits,
      _root: root,
    }
  }

  /** 取排序键（名称/大小/时间）。只读命中集涉及的位置。 */
  _librarySortKeys(root, hits, sort) {
    const out = new Map()
    if (!hits.length) return out
    const want = new Set(hits)
    this._streamLibraryIndex(root, (rel, size, mtime, idx) => {
      if (!want.has(idx)) return
      if (sort === 'size') out.set(idx, size)
      else if (sort === 'time') out.set(idx, mtime)
      else out.set(idx, rel.split('/').pop().toLowerCase())
      want.delete(idx)
      if (!want.size) return false
    })
    return out
  }

  /** 按命中下标取一页记录。 */
  libraryPageFromHits(root, hits, offset, limit) {
    const page = []
    if (!hits.length || limit <= 0) return page

    const sorted = [...hits].sort((a, b) => a - b)
    const wanted = new Map()
    for (let i = offset; i < sorted.length && wanted.size < limit; i++) {
      wanted.set(sorted[i], wanted.size)
      page.push(null)
    }
    if (!page.length) return page

    this._streamLibraryIndex(root, (rel, size, mtime, idx) => {
      if (!wanted.has(idx)) return
      const { type, kind } = libraryClassify(rel)
      page[wanted.get(idx)] = {
        rel,
        name: rel.split('/').pop(),
        size, mtime, type, kind,
      }
      wanted.delete(idx)
      if (!wanted.size) return false
    })
    return page.filter(Boolean)
  }

  /**
   * 只取统计信息，**不重建索引**。
   *
   * 界面每次切换筛选都要显示各类计数，如果为此调用 scanLibrary，
   * 就会把整棵目录树重扫一遍 —— 实测 351 万文件要两分钟，
   * 用户感受就是「每点一下类型都在重新建索引」。统计直接从已有索引流式读出即可。
   */
  /**
   * 流式遍历索引文件的记录。**零拷贝**：只用一块固定读缓冲 + 一小段跨块残留。
   *
   * 早先的实现每读 1 MB 就 `Buffer.concat([leftover, chunk])`、
   * 每轮结束再 `Buffer.from(subarray)` —— 在 477 MB 的索引上就是上千次分配，
   * 全部落在 ArrayBuffer 池里。资源库面板是常驻挂载的，多翻几页就够把主进程的
   * `pooled` 内存推到 110 MB 并 OOM（崩溃日志里的 CppHeap allocation failure）。
   *
   * 现在：读缓冲固定复用；只有「一条记录跨越读块边界」时才把那一小段搬进暂存区，
   * 正常情况下零分配。
   *
   * onRecord 返回 false 表示提前停止遍历。
   */
  _streamLibraryIndex(root, onRecord) {
    const fs = require('fs')
    const info = this.libraryIndexInfo(root)
    if (!info.exists) return { processed: 0, stopped: false }

    const fd = fs.openSync(this.libraryIndexPath(root), 'r')
    const READ = 1 << 20
    const MAXREC = 2 + 65535 + 8          // 单条记录的理论上限
    // **跨调用复用**缓冲。
    //
    // 每次查询都新分配的话，一轮「查询 + 统计」就是约 2 MB Buffer；
    // 资源库面板是常驻挂载的，翻几页就能让 ArrayBuffer 池涨到 48 MB 以上 ——
    // 实测崩溃日志里 `pooled: 110 MB` + `CppHeap allocation failure` 正是这么来的
    // （JS 堆只有 150 MB，涨的是**原生**内存，所以调大堆没用）。
    const bufs = this._libStreamBufs || (this._libStreamBufs = {
      buf: Buffer.allocUnsafe(READ),
      carry: Buffer.allocUnsafe(MAXREC),
      work: Buffer.allocUnsafe(READ + MAXREC),
    })
    const buf = bufs.buf
    const carry = bufs.carry
    // 工作区 = 上次残留 + 本次读入。两块都是固定分配，循环里**不再 new Buffer**。
    //
    // 早先的实现每轮 `Buffer.concat([leftover, chunk])` + `Buffer.from(subarray)`，
    // 在 477 MB 的索引上就是上千次分配，全落进 ArrayBuffer 池 ——
    // 资源库面板常驻挂载，多翻几页就能把主进程的 pooled 内存推到 110 MB 并 OOM。
    const work = bufs.work

    let carryLen = 0
    let pos = LIBRARY_INDEX_HEADER
    let idx = 0
    let stopped = false

    try {
      while (pos < info.bytes) {
        const n = fs.readSync(fd, buf, 0, READ, pos)
        if (n <= 0) break
        pos += n

        if (carryLen > 0) carry.copy(work, 0, 0, carryLen)
        buf.copy(work, carryLen, 0, n)
        const total = carryLen + n

        let off = 0
        while (total - off >= 2) {
          const relLen = work.readUInt16LE(off)
          const recLen = 2 + relLen + 8
          if (total - off < recLen) break
          idx++
          const r = onRecord(
            work.toString('utf8', off + 2, off + 2 + relLen),
            work.readUInt32LE(off + 2 + relLen),
            work.readUInt32LE(off + 6 + relLen) * 1000,
            idx - 1,
          )
          off += recLen
          if (r === false) { stopped = true; break }
        }
        if (stopped) break

        const rest = total - off
        if (rest > 0) work.copy(carry, 0, off, total)
        carryLen = rest
      }
    } finally {
      fs.closeSync(fd)
    }
    return { processed: idx, stopped }
  }

  _libraryStats(root) {
    const byKind = {}
    const byType = {}
    let total = 0
    this._streamLibraryIndex(root, (rel, size) => {
      const { type, kind } = libraryClassify(rel)
      byKind[kind] = (byKind[kind] || 0) + 1
      byType[type] = (byType[type] || 0) + 1
      total += size
    })
    return { byKind, byType, bytes: total }
  }

  async scanLibrary(root) {
    const fs = require('fs')
    if (!root || !fs.existsSync(root)) return { success: false, error: '目录不存在' }
    const started = Date.now()
    const res = await this.buildLibraryIndex(root, {})
    if (!res || !res.success) return { success: false, error: res?.error || '扫描失败' }
    const q = this.queryLibraryIndex(root, { offset: 0, limit: LIBRARY_PAGE_SIZE })
    const info = this.libraryIndexInfo(root)
    const stats = this._libraryStats(root)
    return {
      success: true,
      stats: { root, count: info.count, builtAt: info.builtAt, elapsedMs: Date.now() - started, ...stats },
      page: q.success ? this.libraryPageFromHits(root, q._hits, 0, LIBRARY_PAGE_SIZE) : [],
    }
  }

  // ── 包体索引：反查「想要 X 该解哪个包」 ────────────────────────────────────
  //
  // 全量解包 2295 个包要几百 GB，但资源是**高度聚集**的：实测「角色」相关只出现在
  // 7 个包里、「UI」10 个、「特效」19 个。也就是说绝大多数场景下只需要解几十个包。
  //
  // 索引靠 `--dry-run` 建立：它只解析不写盘，比完整导出快得多，
  // 并且复用同一套并发编排。

  _indexPath(gameDir) {
    const path = require('path')
    const crypto = require('crypto')
    const dir = this.indexDir || path.join(require('os').homedir(), '.xigou-index')
    const hash = crypto.createHash('sha1').update(path.resolve(gameDir)).digest('hex').slice(0, 12)
    return path.join(dir, `${hash}.json`)
  }

  /** 读取已建立的包体索引；不存在或版本不符时返回 null。 */
  loadPackageIndex(gameDir) {
    const fs = require('fs')
    try {
      const file = this._indexPath(gameDir)
      if (!fs.existsSync(file)) return null
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!raw || raw.version !== 1) return null
      return raw
    } catch {
      return null
    }
  }

  /**
   * 建立/更新包体索引。
   *
   * 逐包 dry-run 后按**前缀**归纳：资源名几乎都带语义前缀
   * （Avatar_ / Eff_ / Ani_ / UI_ / Area_ …），而同一个前缀只落在少数几个包里，
   * 因此「前缀 → 包」这张表就是最实用的定位手段，且体积远小于存全部文件名。
   *
   * 已索引过且体积/修改时间未变的包直接跳过，因此可以中断后续跑。
   */
  async buildPackageIndex(gameDir, options = {}, webContents) {
    const fs = require('fs')
    const path = require('path')

    const runtime = await this.detectRuntime()
    if (!runtime.ready) return { success: false, error: runtime.message, reason: runtime.reason }

    const scan = this.scanGameDir(gameDir)
    if (scan.error) return { success: false, error: `无法读取游戏目录：${scan.error}` }
    if (scan.files.length === 0) return { success: false, error: '该目录下没有找到可解包的资源包' }

    const existing = this.loadPackageIndex(gameDir) || { version: 1, gameDir, packages: {} }
    const packages = existing.packages || {}

    const todo = scan.files.filter((f) => {
      const rec = packages[f.rel]
      return !(rec && rec.b === f.size && rec.m === f.mtime)
    })

    const jobId = `xigou-index-${++this._idCounter}-${Date.now()}`
    const job = {
      id: jobId, mode: 'index', gameDir,
      webContents: webContents || null,
      state: 'running', startedAt: Date.now(), finishedAt: null, paused: false,
      counters: { indexed: 0, errors: 0 },
      progress: { current: 0, total: todo.length, percent: 0, stage: 'index' },
    }
    this.jobs.set(jobId, job)
    this._trackWebContents(job.webContents, job)
    this._push(job, {
      type: 'index-plan', jobId,
      total: scan.files.length, todo: todo.length,
      alreadyIndexed: scan.files.length - todo.length,
    })

    if (todo.length === 0) {
      job.state = 'succeeded'
      job.finishedAt = Date.now()
      this._push(job, { type: 'finished', jobId, state: 'succeeded', exitCode: 0 })
      return { success: true, jobId, plan: { total: scan.files.length, todo: 0 } }
    }

    const batches = this._buildBatches(todo)
    const concurrency = Math.max(1, Math.min(
      Math.min(Math.max(1, Math.floor((getAvailableMemoryMb() * 0.4) / 1100)), require('os').cpus().length - 1, 4),
      options.concurrency || 99,
    ))

    const sizeByRel = new Map(scan.files.map((f) => [f.rel, f]))
    let nextIndex = 0
    let done = 0

    const saveIndex = () => {
      try {
        fs.mkdirSync(path.dirname(this._indexPath(gameDir)), { recursive: true })
        fs.writeFileSync(this._indexPath(gameDir), JSON.stringify({
          version: 1, gameDir, builtAt: Date.now(), packages,
        }))
      } catch { /* 落盘失败不影响本次索引 */ }
    }

    const worker = async () => {
      for (;;) {
        if (job.state !== 'running') return
        while (job.paused && job.state === 'running') await new Promise((r) => setTimeout(r, 200))
        if (job.state !== 'running') return
        const i = nextIndex++
        if (i >= batches.length) return
        const batch = batches[i]

        let stdout = ''
        try { stdout = await this._runDryRun(batch, runtime) } catch { job.counters.errors++ }

        const perPkg = new Map()
        for (const line of stdout.split('\n')) {
          if (!line.startsWith('{')) continue
          let ev
          try { ev = JSON.parse(line) } catch { continue }
          if (ev.type !== 'asset' || !ev.source) continue
          const rel = path.relative(gameDir, ev.source)
          let acc = perPkg.get(rel)
          if (!acc) { acc = { t: {}, p: {}, s: [] }; perPkg.set(rel, acc) }
          const cls = ev.classId || '?'
          acc.t[cls] = (acc.t[cls] || 0) + 1
          const m = /^([A-Za-z]{2,14})[_#]/.exec(ev.name || '')
          if (m) acc.p[m[1]] = (acc.p[m[1]] || 0) + 1
          if (acc.s.length < 3 && ev.name) acc.s.push(String(ev.name).slice(0, 80))
        }

        for (const [rel, acc] of perPkg) {
          const f = sizeByRel.get(rel)
          packages[rel] = { t: acc.t, p: acc.p, s: acc.s, b: f ? f.size : 0, m: f ? f.mtime : 0 }
        }
        // 一个资源都没有的包也要记下来，否则每次都会被重扫
        for (const f of batch.items || []) {
          if (!packages[f.rel]) packages[f.rel] = { t: {}, p: {}, s: [], b: f.size, m: f.mtime }
        }

        job.counters.indexed += batch.count
        done += batch.count
        job.progress = {
          current: done, total: todo.length,
          percent: todo.length ? Math.floor((done * 100) / todo.length) : 100,
          stage: 'index',
        }
        this._push(job, { type: 'progress', ...job.progress })
        saveIndex()
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, () => worker()))
    saveIndex()

    if (job.state === 'running') {
      job.state = 'succeeded'
      job.finishedAt = Date.now()
      job.progress = { current: todo.length, total: todo.length, percent: 100, stage: 'index' }
      this._push(job, { type: 'progress', ...job.progress })
      this._push(job, { type: 'finished', jobId, state: 'succeeded', exitCode: 0, indexed: job.counters.indexed })
    }
    return { success: true, jobId, plan: { total: scan.files.length, todo: todo.length } }
  }

  /** 对一批包跑一次 dry-run，返回原始 NDJSON 文本。 */
  _runDryRun(batch, runtime) {
    const { command, argv } = this._buildCommand(runtime, [
      ...batch.files, '--output', require('os').tmpdir(), '--dry-run', '--silent',
    ])
    return new Promise((resolve, reject) => {
      execFile(command, argv, {
        cwd: runtime.sidecar.dir,
        maxBuffer: 256 * 1024 * 1024,
        timeout: 15 * 60 * 1000,
        env: this._spawnEnv(runtime),
      }, (err, stdout) => {
        if (err && !stdout) return reject(err)
        resolve(stdout || '')
      })
    })
  }

  /**
   * 在索引里搜索资源。
   *
   * 匹配顺序：类型名 → 名前缀 → 示例文件名。前缀命中是主路径
   * （资源名几乎都带语义前缀，而同一前缀只落在少数包里）。
   */
  searchPackageIndex(gameDir, query, opts = {}) {
    const index = this.loadPackageIndex(gameDir)
    if (!index) return { success: false, error: '尚未建立包体索引', reason: 'no-index' }

    const q = String(query || '').trim().toLowerCase()
    const limit = opts.limit || 200
    const rows = []

    for (const [rel, rec] of Object.entries(index.packages || {})) {
      const total = Object.values(rec.t || {}).reduce((a, b) => a + b, 0)
      if (!q) {
        rows.push({ rel, total, types: rec.t, prefixes: rec.p, samples: rec.s, size: rec.b || 0 })
        continue
      }
      const prefixHits = Object.entries(rec.p || {})
        .filter(([k]) => k.toLowerCase().includes(q)).map(([k, v]) => ({ k, v }))
      const typeHits = Object.entries(rec.t || {})
        .filter(([k]) => k.toLowerCase().includes(q)).map(([k, v]) => ({ k, v }))
      const sampleHits = (rec.s || []).filter((n) => String(n).toLowerCase().includes(q))
      if (!prefixHits.length && !typeHits.length && !sampleHits.length) continue

      rows.push({
        rel, total,
        matched: prefixHits.reduce((a, x) => a + x.v, 0) || typeHits.reduce((a, x) => a + x.v, 0) || sampleHits.length,
        prefixes: Object.fromEntries(prefixHits.sort((a, b) => b.v - a.v).slice(0, 8).map((x) => [x.k, x.v])),
        types: Object.fromEntries(typeHits.slice(0, 8).map((x) => [x.k, x.v])),
        samples: sampleHits.slice(0, 5),
        size: rec.b || 0,
      })
    }

    rows.sort((a, b) => (b.matched || 0) - (a.matched || 0) || (b.size - a.size))
    return {
      success: true, query,
      packageCount: rows.length,
      totalPackages: Object.keys(index.packages || {}).length,
      totalMatched: rows.reduce((a, r) => a + (r.matched || 0), 0),
      bytes: rows.reduce((a, r) => a + r.size, 0),
      builtAt: index.builtAt,
      rows: rows.slice(0, limit),
      truncated: rows.length > limit,
    }
  }

  libraryStats(root) {
    const info = this.libraryIndexInfo(root)
    if (!info.exists) return { success: false, reason: 'no-index' }
    // 打开资源库就要登记这个根目录，不能只在重建索引时登记。
    //
    // 踩过的坑：改成「索引只建一次」之后，用**已有索引**打开资源库不再走
    // buildLibraryIndex，于是 allowMediaRoot 从没被调用 —— 缩略图全部 403
    // （xigou-media:// 的校验是白名单制）。登记本身很便宜，放在这里最稳妥：
    // 只要用户打开了这个目录，它的图片就该能看。
    this.allowMediaRoot(root)
    const st = this._libraryStats(root)
    return { success: true, stats: { root, count: info.count, builtAt: info.builtAt, ...st } }
  }

  /** 最近用过的输出目录（供资源库快速切换）。 */
  listKnownOutputs() {
    const set = new Set()
    for (const job of this.jobs.values()) {
      if (job.outputDir) set.add(job.outputDir)
    }
    return { success: true, dirs: [...set].slice(-20).reverse() }
  }

  _buildArgs(inputs, outputDir, options) {
    // 注意：这里只产出「传给引擎的参数」，不含 dll 路径 ——
    // apphost 与 dotnet 两种模式的命令行拼装差异由 _buildCommand 处理。
    const args = [...inputs, '--output', outputDir];

    const flagMap = {
      game: '--game',
      groupAssets: '--group-assets',
      exportType: '--export-type',
      modelFormat: '--model-format',
      imageFormat: '--image-format',
      unityVersion: '--unity-version',
    };

    for (const [key, flag] of Object.entries(flagMap)) {
      const value = options[key];
      if (value !== undefined && value !== null && value !== '') {
        args.push(flag, String(value));
      }
    }

    if (Array.isArray(options.types) && options.types.length) {
      args.push('--types', options.types.join(','));
    }
    if (Array.isArray(options.names) && options.names.length) {
      for (const n of options.names) args.push('--names', n);
    }
    if (Array.isArray(options.containers) && options.containers.length) {
      for (const c of options.containers) args.push('--containers', c);
    }

    // 按源目录结构输出（全量解包必需）。--mirror-root 必须显式给出：
    // 分批调用时若靠引擎自己推导，每批只会相对本批文件的公共目录镜像。
    if (options.mirrorRoot) {
      args.push('--mirror-root', String(options.mirrorRoot));
    } else if (options.mirrorStructure) {
      args.push('--mirror-structure');
    }

    if (options.noTextures) args.push('--no-textures');
    if (options.noAudio) args.push('--no-audio');
    if (options.materials) args.push('--materials');
    if (options.allowDuplicates) args.push('--allow-duplicates');
    if (options.dryRun) args.push('--dry-run');
    if (options.silent) args.push('--silent');

    // 始终用 NDJSON；stdout 是协议通道，不能被人类可读文本污染
    return args;
  }

  /**
   * 逐行读取 stdout 并按 NDJSON 解析。
   *
   * 注意：不能用 readline —— 它按 \n 切分但对超长行/无换行结尾的行为
   * 不够可控；这里手动缓冲，并设置行长上限防御异常输出。
   */
  _attachStreams(job, child, ctx) {
    let buffer = '';
    const context = ctx || null;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;

      // 防御：单行异常增长时截断，避免内存被拖垮
      if (buffer.length > MAX_LINE_BYTES && buffer.indexOf('\n') === -1) {
        buffer = '';
        return;
      }

      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) this._handleEvent(job, line, context);
      }
    });

    child.stdout.on('end', () => {
      const rest = buffer.trim();
      if (rest) this._handleEvent(job, rest, context);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      // stderr 是人类可读诊断，保留尾部若干行供排障展示
      for (const line of String(chunk).split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        job.stderrTail.push(trimmed);
        if (job.stderrTail.length > 200) job.stderrTail.shift();
      }
      this._push(job, { type: 'stderr', text: String(chunk) });
    });
  }

  _handleEvent(job, line, ctx = null) {
    // 任何事件都刷新「有动静」时间戳 —— 停滞检测据此判断是否卡死
    if (ctx && typeof ctx.batchIndex === 'number' && job.batchLastAt) {
      job.batchLastAt.set(ctx.batchIndex, Date.now())
    }
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      // 非 JSON 行（例如原生库的告警直接打到 stdout）不致命，转成日志
      this._push(job, { type: 'log', level: 'warning', message: line });
      return;
    }

    switch (event.type) {
      case 'hello':
        job.phase = 'hello';
        break;

      case 'phase':
        // 记下当前阶段与「最后一次有动静的时间」，供停滞检测使用
        if (ctx && typeof ctx.batchIndex === 'number') {
          job.batchPhase = job.batchPhase || new Map()
          job.batchPhaseAt = job.batchPhaseAt || new Map()
          job.batchLastAt = job.batchLastAt || new Map()
          const prev = job.batchPhase.get(ctx.batchIndex)
          if (prev !== event.phase) job.batchPhaseAt.set(ctx.batchIndex, Date.now())
          job.batchPhase.set(ctx.batchIndex, event.phase)
          job.batchLastAt.set(ctx.batchIndex, Date.now())
        }
        job.phase = event.phase;
        break;

      case 'progress': {
        // 批处理时要把「当前批的进度」折算成「全局进度」，并且**必须把折算结果
        // 放进推给渲染进程的那个事件里** —— 界面读的是事件字段，只更新
        // job.progress 的话界面上依然显示单批的百分比。
        //
        // 另外两个坑：
        //  1. 引擎在单批内部会上报多个阶段，每个各从 0 跑到 100%。而且导出阶段的
        //     stage 名是**资源类型名**（Texture2D / Material / …）而不是 "export"。
        //     所以除 load/audio 之外的一律按导出阶段处理。
        //  2. 阶段加权后仍可能因事件乱序而回退，因此对批内进度取单调不减。
        if (job.mode === 'batch' && job.batches) {
          const bi = ctx && typeof ctx.batchIndex === 'number' ? ctx.batchIndex : job.batchIndex;
          const batch = job.batches[bi];
          const total = job.pendingFiles || 0;
          if (batch && total > 0) {
            const pct = Math.min(Math.max(event.percent | 0, 0), 100) / 100;
            const stage = event.stage || 'load';
            // load 只占前三成：解析完还要导出，界面不该在解析结束时显示「快好了」
            const span = stage === 'load' ? [0, 0.3]
              : stage === 'audio' ? [0, 1]
              : [0.3, 1]; // 其余（含 Texture2D 这类类型名）都是导出阶段
            const fraction = span[0] + (span[1] - span[0]) * pct;

            // 并发执行时会有多个批次同时在跑，因此进度按**批次**分别记录。
            // 用全局单个 batchFraction 的话，几个批次会互相覆盖，进度条来回跳。
            job.batchFractions = job.batchFractions || new Map();
            const prev = job.batchFractions.get(bi) || 0;
            job.batchFractions.set(bi, Math.max(prev, fraction));

            let current = job.completedFiles || 0;
            for (const [idx, frac] of job.batchFractions) {
              const b = job.batches[idx];
              if (b) current += b.count * frac;
            }
            current = Math.min(current, total);

            // 记下导出阶段正在处理哪个类型 —— 停滞时这是最有用的线索
            // （实测 Shader 会挂住，报出类型名用户就知道该排除哪一个）
            if (ctx && typeof ctx.batchIndex === 'number') {
              job.batchInnerStage = job.batchInnerStage || new Map()
              job.batchInnerStage.set(ctx.batchIndex, stage)
            }

            job.progress = {
              current: Math.round(current),
              total,
              percent: Math.floor((current * 100) / total),
              stage: 'batch',
              batchIndex: bi,
              batchCount: job.batches.length,
              batchPercent: event.percent | 0,
              innerStage: stage,
              concurrency: job.concurrency || 1,
            };

            this._push(job, { ...event, ...job.progress, type: 'progress' });
            return;
          }
        }
        job.progress = {
          current: event.current | 0,
          total: event.total | 0,
          percent: event.percent | 0,
          stage: event.stage || null,
        };
        break;
      }

      case 'asset':
        // 「资源」事件在加载阶段每个资源一条（实测约 640 条/资源包）。
        // 它唯一的作用就是让界面显示一个计数，按条推送纯属浪费 ——
        // 全量解包下这是百万量级的 IPC。改为按间隔推送**累计值**。
        job.counters.assets++;
        this._pushThrottled(job, 'asset', { type: 'asset', total: job.counters.assets });
        return;

      case 'exported': {
        job.counters.exported++;
        // 主进程侧只留尾部若干条，避免自身内存被撑爆
        job.recentExported.push({ name: event.name, classId: event.classId, path: event.path });
        if (job.recentExported.length > 200) job.recentExported.shift();

        // 内部总线照旧逐条通知（供测试与主进程内部订阅者使用，代价可忽略）
        this.emit('event', { jobId: job.id, ...event });

        // 但**IPC 必须批量**。逐条推送时，每个导出文件就是一条消息；
        // 渲染进程每条都要跑一次 React 状态更新 + 列表重渲染，
        // 一旦它跟不上，消息就堆在主进程的原生队列里 ——
        // 实测堆到 130 MB 后 V8 直接报
        // "V8 process OOM (Oilpan: Large allocation.)"。
        // 这不是 JS 对象泄漏，所以调大堆也没用，只能减少消息条数。
        this._queueItems(job, 'exported', {
          name: event.name, classId: event.classId, path: event.path,
        });
        return;
      }

      case 'skipped': {
        job.counters.skipped++;
        job.recentSkipped.push({ name: event.name, classId: event.classId, reason: event.reason });
        if (job.recentSkipped.length > 200) job.recentSkipped.shift();

        this.emit('event', { jobId: job.id, ...event });
        this._queueItems(job, 'skipped', {
          name: event.name, classId: event.classId, reason: event.reason,
        });
        return;
      }

      case 'summary':
        // 批处理下每批都会发一个 summary。**不要**往 counters 里累加 ——
        // exported/skipped 已经由各自的逐条事件计过数了，再累加就是双倍。
        // 这里只累计「可导出资源总数」这个 summary 独有的字段。
        if (job.mode === 'batch') {
          job.exportableTotal = (job.exportableTotal || 0) + (event.total | 0);
          job.lastBatchSummary = {
            exported: event.exported | 0,
            skipped: event.skipped | 0,
            total: event.total | 0,
            elapsedMs: event.elapsedMs | 0,
          };
        } else {
          job.summary = {
            exported: event.exported | 0,
            skipped: event.skipped | 0,
            total: event.total | 0,
            elapsedMs: event.elapsedMs | 0,
          };
        }
        break;

      case 'error':
        job.counters.errors++;
        job.fatalError = job.fatalError || event.message;
        break;

      case 'log':
        job.logTail.push({ level: event.level, message: event.message });
        if (job.logTail.length > 200) job.logTail.shift();
        break;

      default:
        break;
    }

    this._push(job, event);
  }

  /**
   * 暂停任务。
   *
   * 分两种情况处理，因为「暂停」在两个时刻的含义不同：
   *   * 批次正在跑：对子进程发 SIGSTOP 把它冻住。SIGSTOP 是挂起不是终止，
   *     恢复后引擎从原处继续，正在写的文件不会被截断。
   *   * 批次之间的空隙：置标志位即可，循环会在开下一批之前停住。
   *
   * 之所以不杀进程再重跑当前批：一个批次最多 192 MB 输入、要跑几十秒到几分钟，
   * 杀掉就等于丢掉这批的进度，与「暂停」的预期不符。
   */
  pause(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return { success: false, error: '任务不存在' };
    if (job.mode !== 'batch') return { success: false, error: '仅批量解包支持暂停' };
    if (job.state !== 'running') return { success: false, error: '任务已结束' };
    if (job.paused) return { success: true, alreadyPaused: true };

    job.paused = true;
    job.phase = 'paused';

    // 并发时可能同时有多个子进程在跑，全部都要停 —— 只停一个的话
    // 其余批次会继续推进，「暂停」名不副实。
    const kids = [...(job.children || [])].filter((c) => c && c.pid);
    let stopped = 0;
    for (const child of kids) {
      try { process.kill(child.pid, 'SIGSTOP'); stopped++; } catch { /* 刚好退出 */ }
    }
    job.pauseScope = stopped > 0 ? 'child' : 'between';

    this._push(job, { type: 'paused', jobId, scope: job.pauseScope });
    return { success: true, scope: job.pauseScope };
  }

  /** 继续被暂停的任务。 */
  resumeJob(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return { success: false, error: '任务不存在' };
    if (!job.paused) return { success: false, error: '任务未处于暂停状态' };

    if (job.pauseScope === 'child') {
      for (const child of (job.children || [])) {
        if (!child || !child.pid) continue;
        try { process.kill(child.pid, 'SIGCONT'); } catch { /* 已退出 */ }
      }
    }

    job.paused = false;
    job.pauseScope = null;
    job.phase = 'batch';
    this._push(job, { type: 'resumed', jobId });
    return { success: true };
  }

  /**
   * 取消任务：先 SIGTERM 让引擎有机会收尾（写出的文件保持完整），
   * 宽限期内没退出再 SIGKILL。
   */
  cancel(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return { success: false, error: '任务不存在' };
    if (job.state !== 'running') return { success: false, error: '任务已结束' };

    job.state = 'cancelling';
    // 解除暂停：被 SIGSTOP 冻住的进程收不到 SIGTERM，不先 SIGCONT 的话
    // 取消会「没反应」，一直等到宽限期结束才被 SIGKILL —— 用户会以为卡死了。
    // 并发时要把所有子进程都处理掉，否则「取消」之后还有批次在后台跑。
    const kids = [...(job.children || [])].filter(Boolean);
    if (job.paused) {
      job.paused = false;
      job.pauseScope = null;
      for (const c of kids) {
        try { if (c.pid) process.kill(c.pid, 'SIGCONT'); } catch { /* 已退出 */ }
      }
    }
    this._push(job, { type: 'cancelling', jobId });

    if (kids.length === 0) {
      // 还没有子进程（批次间隙）：直接收尾
      this._finish(job, 'cancelled', null);
      return { success: true };
    }

    for (const c of kids) {
      try { c.kill('SIGTERM'); } catch { /* 已退出 */ }
    }

    job.cancelTimer = setTimeout(() => {
      for (const c of (job.children || [])) {
        try { if (c.exitCode === null) c.kill('SIGKILL'); } catch { /* 已退出 */ }
      }
    }, CANCEL_GRACE_MS);

    return { success: true };
  }

  /** 应用退出时清理所有子进程，避免留下孤儿 dotnet 进程。 */
  disposeAll() {
    for (const job of this.jobs.values()) {
      if (job.cancelTimer) clearTimeout(job.cancelTimer);
      try {
        if (job.child && job.child.exitCode === null) job.child.kill('SIGKILL');
      } catch { /* 忽略 */ }
    }
    this.jobs.clear();
  }

  _finish(job, state, exitCode, signal) {
    if (job._progressTimer) {
      clearTimeout(job._progressTimer);
      job._progressTimer = null;
      job._pendingProgress = null;
    }
    if (job._throttle) {
      for (const st of Object.values(job._throttle)) {
        if (st.timer) clearTimeout(st.timer);
        st.timer = null;
        st.pending = null;
      }
    }
    // 残余的逐条事件批次要冲出去，否则最后几百条导出记录界面看不到
    if (job._itemQueue) {
      for (const [kind, q] of Object.entries(job._itemQueue)) {
        if (q.timer) { clearTimeout(q.timer); q.timer = null; }
        if (q.items.length) {
          this._pushNow(job, {
            type: kind === 'exported' ? 'exported-batch' : 'skipped-batch',
            kind,
            items: q.items,
            total: kind === 'exported' ? job.counters.exported : job.counters.skipped,
          });
          q.items = [];
        }
      }
    }
    if (job.state === 'succeeded' || job.state === 'failed' || job.state === 'cancelled') {
      // 已经结束过（close 与 error 可能都触发），只更新一次
      if (job.finishedAt) return;
    }

    if (job.cancelTimer) {
      clearTimeout(job.cancelTimer);
      job.cancelTimer = null;
    }

    // 取消期间进程退出：统一记为 cancelled。
    // 这里不能用 `state !== 'failed'` 作为条件 —— 被 SIGTERM 终止的子进程
    // close 事件的 code 为 null，走的是失败分支，那样用户主动取消会被误报为失败。
    // 只要任务处于 cancelling，退出原因就是用户取消，与退出码无关。
    if (job.state === 'cancelling') {
      state = 'cancelled';
    }

    job.state = state;
    job.exitCode = exitCode;
    job.signal = signal || null;
    job.finishedAt = Date.now();
    job.child = null;

    this._push(job, {
      type: 'finished',
      jobId: job.id,
      state,
      exitCode,
      signal: signal || null,
      elapsedMs: job.finishedAt - job.startedAt,
      counters: { ...job.counters },
      summary: job.summary,
      error: job.fatalError,
    });
  }

  _gcFinished() {
    const now = Date.now();
    for (const [id, job] of this.jobs) {
      if (job.finishedAt && now - job.finishedAt > FINISHED_TTL_MS) {
        this.jobs.delete(id);
      }
    }
  }

  _summary(job) {
    return {
      id: job.id,
      inputs: job.inputs,
      outputDir: job.outputDir,
      state: job.state,
      phase: job.phase,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      exitCode: job.exitCode,
      progress: { ...job.progress },
      counters: { ...job.counters },
      summary: job.summary,
      fatalError: job.fatalError,
      // 供界面在重新挂载（切走再切回、或关掉小窗又打开）时接管正在跑的任务
      mode: job.mode || 'single',
      paused: Boolean(job.paused),
      gameDir: job.gameDir || null,
      resumedFiles: job.resumedFiles || 0,
      // 批处理任务的进度分母是「本次待处理文件数」
      pendingFiles: job.pendingFiles || 0,
      recentSkipped: job.recentSkipped.slice(-20),
      recentExported: job.recentExported.slice(-20),
    };
  }

  _push(job, payload) {
    this.emit('event', { jobId: job.id, ...payload });

    // ── 进度事件合并 ──────────────────────────────────────────────────────
    //
    // 全量解包实测约 48 条 progress/秒。往渲染进程推这么密既没必要
    // （界面 60fps 也画不出 48 次进度变化），又会把「渲染帧已销毁」这类
    // Electron 内部报错放大成刷屏 —— 那个错误是异步打日志的，try/catch 拦不住，
    // 只能从源头把发送次数降下来。这里按 200ms 合并，只保留最后一次。
    if (payload.type === 'progress') {
      const now = Date.now();
      if (job._lastProgressPush && now - job._lastProgressPush < PROGRESS_PUSH_INTERVAL_MS) {
        job._pendingProgress = payload;
        if (!job._progressTimer) {
          job._progressTimer = setTimeout(() => {
            job._progressTimer = null;
            const pending = job._pendingProgress;
            job._pendingProgress = null;
            if (pending) this._pushNow(job, pending);
          }, PROGRESS_PUSH_INTERVAL_MS);
          if (typeof job._progressTimer.unref === 'function') job._progressTimer.unref();
        }
        return;
      }
      job._lastProgressPush = now;
    }

    this._pushNow(job, payload);
  }

  /**
   * 登记一个 webContents，并在它消失时把所有相关任务标记为「渲染端已死」。
   *
   * 只靠 send 前检查是不够的：渲染帧可能在检查与 send 之间被销毁（导航、关窗、
   * 开发模式下 Vite 整页重载），那个竞态没法用同步检查关掉。挂上生命周期事件
   * 后，绝大多数情况下能在下一次发送前就把标志置上。
   */
  _trackWebContents(wc, job) {
    if (!wc || wc.__xigouTracked) return;
    wc.__xigouTracked = true;
    const kill = () => {
      for (const j of this.jobs.values()) {
        if (j.webContents === wc) j.webContentsDead = true;
      }
    };
    try {
      wc.once('destroyed', kill);
      wc.on('render-process-gone', kill);
      // 整页重载会换掉渲染帧：此时旧帧已经不可用，先标记，
      // 待新一轮 IPC 由界面重新登记（界面挂载时会调用 listJobs 重新接管）。
      wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) kill();
      });
    } catch { /* 老版本 Electron 没有某些事件，忽略 */ }
    if (job) job.webContents = wc;
  }

  /**
   * 把逐条事件攒成批次再推送。
   *
   * 适用于「每条都小、但总量极大」的事件（导出/跳过）：界面需要每一条的内容，
   * 但不需要**实时**看到每一条。攒满 ITEM_BATCH_MAX 条或过了
   * ITEM_BATCH_INTERVAL_MS 就发一批，消息条数降到原来的几十分之一。
   *
   * 每批都带 jobId 与累计计数，界面据此既能追加列表，也能校正计数。
   */
  _queueItems(job, kind, item) {
    job._itemQueue = job._itemQueue || {};
    const q = job._itemQueue[kind] || (job._itemQueue[kind] = { items: [], timer: null });
    q.items.push(item);

    const flush = () => {
      q.timer = null;
      if (!q.items.length) return;
      const items = q.items;
      q.items = [];
      this._pushNow(job, {
        type: kind === 'exported' ? 'exported-batch' : 'skipped-batch',
        kind,
        items,
        total: kind === 'exported' ? job.counters.exported : job.counters.skipped,
      });
    };

    if (q.items.length >= ITEM_BATCH_MAX) {
      if (q.timer) { clearTimeout(q.timer); q.timer = null; }
      flush();
      return;
    }
    if (!q.timer) {
      q.timer = setTimeout(flush, ITEM_BATCH_INTERVAL_MS);
      if (typeof q.timer.unref === 'function') q.timer.unref();
    }
  }

  /**
   * 按类型节流推送：同一类型在 PROGRESS_PUSH_INTERVAL_MS 内只发最后一次。
   *
   * 与 _push 里的 progress 合并是同一套思路，只是给「高频但低频价值」的事件
   * （asset 计数、日志）用。payload 由调用方给出**最新状态**，
   * 因此丢中间帧不影响最终显示的准确性。
   */
  _pushThrottled(job, kind, payload) {
    this.emit('event', { jobId: job.id, ...payload });

    job._throttle = job._throttle || {};
    const st = job._throttle[kind] || (job._throttle[kind] = { last: 0, pending: null, timer: null });
    const now = Date.now();

    if (now - st.last >= PROGRESS_PUSH_INTERVAL_MS) {
      st.last = now;
      this._pushNow(job, payload);
      return;
    }

    st.pending = payload;
    if (!st.timer) {
      st.timer = setTimeout(() => {
        st.timer = null;
        const p = st.pending;
        st.pending = null;
        if (p) { st.last = Date.now(); this._pushNow(job, p); }
      }, PROGRESS_PUSH_INTERVAL_MS);
      if (typeof st.timer.unref === 'function') st.timer.unref();
    }
  }

  /** 真正发一条事件给渲染进程。 */
  _pushNow(job, payload) {
    const wc = job.webContents;
    // 一旦确认渲染端已消失就不再尝试。
    if (!wc || job.webContentsDead) return;

    try {
      if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) {
        job.webContentsDead = true;
        return;
      }

      // 窗口关闭 / 页面重载的过程中，webContents 可能还没标记销毁，
      // 但渲染帧已经没了。这时 send 会在 Electron **内部**报
      // "Render frame was disposed before WebFrameMain could be accessed" ——
      // 那是异步打日志、不是抛异常，try/catch 拦不住，只能提前用 mainFrame 判断。
      const frame = wc.mainFrame;
      if (!frame || frame.detached) {
        job.webContentsDead = true;
        return;
      }

      wc.send('xigou-event', { jobId: job.id, ...payload });
    } catch {
      // 窗口已销毁：忽略。任务继续跑完，结果文件仍在磁盘上。
      job.webContentsDead = true;
    }
  }
}

// ── 单例 ────────────────────────────────────────────────────────────────────

let _instance = null;

function getXigouManager(opts) {
  if (!_instance) _instance = new XigouManager(opts);
  return _instance;
}

/**
 * 只取已有实例，**不创建新的**。
 *
 * 退出流程里用它：那种时刻不该因为「顺手创建一个管理器」而再去探测运行时、
 * 解析路径 —— 只为拿到一个可能根本不存在的对象。返回 null 表示从未用过引擎，
 * 自然也没有子进程要收拾。
 */
function peekXigouManager() {
  return _instance;
}

module.exports = {
  XigouManager,
  getXigouManager,
  peekXigouManager,
  findDotnetExecutable,
  parseRuntimes,
  REQUIRED_DOTNET_MAJOR,
};
