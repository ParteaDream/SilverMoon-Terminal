# ggcapture-poc — macOS 原神抓包探针

这是一个**一次性验证工具**，用来回答移植前最关键的一个问题：

> 原神通过 CrossOver 在 macOS 上运行时，游戏发出的 UDP 包（22101 / 22102）能不能在宿主机的网卡上被 libpcap/BPF 抓到？

它只做三件事：列出网卡、按 BPF 过滤抓包、统计/保存原始以太网帧。**它不解密、不解析 KCP、不导出 GOOD 数据。** 正式的抓包引擎在 GPL fork 里，会复用本探针相同的 pcap 后端。

> 该目录可以随时整个删除，不影响 SilverMoon 主程序。

---

## 1. 为什么需要 root（或一次权限授权）

macOS 的 BPF 设备默认是：

```text
crw-------  root  wheel  /dev/bpf0
```

只有 root 能打开。这正是 [Wireshark 在 macOS 上安装 ChmodBPF](https://www.wireshark.org/docs/wsug_html_chunked/ChSetupUNIX.html) 的原因：由 LaunchDaemon 在开机时把 `/dev/bpf*` 改成 `root:access_bpf` + `660`，之后普通用户就能抓包。

两条路：

| 方式 | 命令 | 特点 |
| --- | --- | --- |
| 临时 | `sudo ./ggcapture-poc ...` | 不改系统，每次抓包都要密码 |
| 永久 | `sudo sh macos-chmodbpf.sh --install` | 安装 LaunchDaemon，之后免密；与 Wireshark 共用 `access_bpf` 组 |

---

## 2. 构建

```bash
cd native/ggcapture-poc

# 若默认 cargo 是 Homebrew 的 x86_64 版本，建议显式用 rustup 的 arm64 工具链：
rustup toolchain install stable-aarch64-apple-darwin
RUSTC="$HOME/.cargo/bin/rustc" cargo build --release

# 或者：
# rustup run stable-aarch64-apple-darwin cargo build --release
```

产物：`./target/release/ggcapture-poc`

> 需要较新的工具链（`Cargo.lock` 为 v4）。如果 `cargo` 报 lock file version 错误，先 `rustup update stable`。

依赖只有 `pcap`（MIT），链接系统自带的 `libpcap`。macOS SDK 自带 pcap 头文件，不需要额外安装。

---

## 3. 三步验证

### 第一步：体检（不需要 root）

```bash
./target/release/ggcapture-poc --check
```

会输出当前用户、组、默认路由网卡、`/dev/bpf*` 权限、Wireshark ChmodBPF 是否存在/加载、`access_bpf` 成员。典型输出：

```text
euid              : 501
groups            : staff access_bpf ...
default route     : ... interface: en0
/dev/bpf0         : mode=600 uid=0 gid=0
ChmodBPF plist    : installed
ChmodBPF service  : Could not find service "org.wireshark.ChmodBPF"
access_bpf group  : GroupMembership: <you>
```

如果 `mode=600 uid=0 gid=0`，说明当前还不能以普通用户抓包。

### 第二步：授权

临时（推荐先这样验证）：

```bash
sudo ./target/release/ggcapture-poc --duration 90 --save /tmp/gi.pcap
```

或者永久（Wireshark 同款思路）：

```bash
# 只修当前这一轮（重启后失效）
sudo sh macos-chmodbpf.sh

# 安装 LaunchDaemon，开机自动生效
sudo sh macos-chmodbpf.sh --install
```

安装后重新 `--check`，期望看到：

```text
/dev/bpf0         : mode=660 uid=0 gid=<access_bpf 的 gid>
```

> 如果 `id -Gn` 里还没有 `access_bpf`，需要注销/重新登录（或重启）。
> 你的 Mac 上若已安装 Wireshark 的 ChmodBPF 但服务未加载，可以直接：
> `sudo launchctl bootstrap system /Library/LaunchDaemons/org.wireshark.ChmodBPF.plist`
> 然后运行 `/Library/Application Support/Wireshark/ChmodBPF/ChmodBPF`。

### 第三步：抓包

**先启动探针，再在 CrossOver 里退出游戏并重新登录**（会话密钥是在登录握手里协商的，晚于抓包开始才能解出来）。

```bash
# 有 sudo（或已装 ChmodBPF）
sudo ./target/release/ggcapture-poc --duration 120 --save /tmp/gi.pcap

# 已授权后可不用 sudo
./target/release/ggcapture-poc --duration 120 --save /tmp/gi.pcap
```

期望看到类似：

```text
[probe] iface=en0 euid=501 filter="udp and (port 22101 or port 22102)" duration=120s
[packet] #1     sent 192.168.2.9:52344 -> 43.x.x.x:22101 payload=120B
[packet] #2     recv 43.x.x.x:22101 -> 192.168.2.9:52344 payload=96B
...
[summary] packets=812 sent=401 recv=411 other=0 bytes=... saved=/tmp/gi.pcap
```

只要有 `sent` 和 `recv` 两个方向，就证明**抓包链路成立**，后续只剩移植解码层。

---

## 4. 常用参数

```text
--list               列出所有网卡（不需要 root）
--check              权限与网卡体检
--iface en0          指定网卡（默认 en0；有线/雷雳网卡可能是 en1）
--duration 120       抓多少秒
--filter "udp ..."   自定义 BPF
--save /tmp/gi.pcap  保存原始以太网帧（可离线回放给正式引擎）
--verbose            前 10 个包打印 payload 前 32 字节
--json               结束输出一行 JSON 摘要
```

---

## 5. 抓不到包怎么排查

| 现象 | 处理 |
| --- | --- |
| `Operation not permitted` | 看 `--check`；用 `sudo` 或安装 ChmodBPF |
| 0 个包 | 确认是**先开探针、后登录**；确认游戏已进入大厅；换 `--iface en1` |
| 只有 `sent` 没有 `recv` | 可能抓到了错误的网卡；用 `--list` 对照默认路由 |
| 完全看不到 22101/22102 | 检查是否开了 VPN：`route -n get default`，若 interface 是 `utun*`，游戏流量被 VPN 封装，en0 上看不到明文 UDP；关闭 VPN 或做分流 |
| CrossOver 刚启动就登录完了 | 退出游戏 → 开始探针 → 重新启动并登录 |
| 有包但解码失败 | 这是解码层的事：密钥/协议版本问题，不是抓包问题 |

> `utun0..7`、`awdl0`、`llw0`、`anpi*`、`bridge0` 都不是我们要抓的接口。探针默认只选 `en*`。

---

## 6. 它和正式引擎的关系

```text
ggcapture-poc（本目录，MIT，探针）
      │ 证明：CrossOver 的 UDP 在 en0 可见 + BPF 权限方案可行
      ▼
ggcapture（GPL fork 中的正式引擎）
      ├─ 同一个 pcap 后端（Device::list / filter / 非阻塞读取）
      ├─ 复用上游 auto-artifactarium 解密（KCP + dispatch keys）
      ├─ 复用 CaptureMonitor 启发式匹配
      └─ 输出 GOOD v3 JSON 给 SilverMoon 导入
```

正式引擎运行在独立进程里；SilverMoon（MIT）只通过 job 目录 / NDJSON 事件与它通信，不链接 GPL 代码。

---

## 7. 安全与卸载

- 探针不会上传任何数据；`--save` 只写本地 pcap。
- `macos-chmodbpf.sh --install` 会安装：
  - `/Library/LaunchDaemons/com.silvermoon.ChmodBPF.plist`
  - `/Library/Application Support/SilverMoon/ChmodBPF/chmodbpf.sh`
  - 把当前用户加入 `access_bpf` 组
- 卸载：

```bash
sudo launchctl bootout system /Library/LaunchDaemons/com.silvermoon.ChmodBPF.plist
sudo rm -f /Library/LaunchDaemons/com.silvermoon.ChmodBPF.plist
sudo rm -rf "/Library/Application Support/SilverMoon/ChmodBPF"
```

- 不想留任何系统改动：只用 `sudo` 跑探针，不执行 `--install`。

---

## 8. 删除本目录

```bash
rm -rf native/ggcapture-poc
```
