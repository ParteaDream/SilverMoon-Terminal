//! macOS Genshin Impact packet-capture probe.
//!
//! This is a throwaway proof-of-concept, not the shipping engine. It exists to
//! answer one question before any porting work: **are Genshin's UDP packets
//! visible on the macOS host when the game runs under CrossOver?**
//!
//! It uses libpcap/BPF, the same primitive the final `ggcapture` engine uses.
//! It does not decrypt or decode anything; it only counts/filters packets and
//! can save a pcap file for offline replay.
//!
//! Run `sudo ./ggcapture-poc --duration 60` while starting Genshin and logging
//! in. See README.md for details.

use std::env;
use std::fs::File;
use std::io::{self, Write};
use std::net::{IpAddr, Ipv4Addr};
use std::process::ExitCode;
use std::time::{Duration, Instant};

use pcap::{Capture, Device, Error as PcapError};

const PORTS: (u16, u16) = (22101, 22102);
const DEFAULT_FILTER: &str = "udp and (port 22101 or port 22102)";
const LINKTYPE_ETHERNET: i32 = 1;

#[derive(Debug)]
struct Args {
    list: bool,
    check: bool,
    iface: Option<String>,
    duration: u64,
    filter: String,
    save: Option<String>,
    verbose: bool,
    json: bool,
}

impl Default for Args {
    fn default() -> Self {
        Self {
            list: false,
            check: false,
            iface: None,
            duration: 60,
            filter: DEFAULT_FILTER.to_string(),
            save: None,
            verbose: false,
            json: false,
        }
    }
}

fn usage() -> &'static str {
    "ggcapture-poc — macOS Genshin UDP capture probe\n\
     \n\
     USAGE:\n\
       sudo ./ggcapture-poc [OPTIONS]\n\
     \n\
     OPTIONS:\n\
       --list              List pcap interfaces and exit (no root needed)
       --check             Diagnose BPF permissions / ChmodBPF state and exit\n\
       --iface <name>      Capture on this interface (default: en0 / first eligible en*)\n\
       --duration <secs>   Capture duration in seconds (default: 60)\n\
       --filter <bpf>      BPF filter (default: udp and (port 22101 or port 22102))\n\
       --save <path>       Also write raw Ethernet frames to a pcap file\n\
       --verbose           Hex-dump the first 32 payload bytes of the first 10 packets\n\
       --json              Print a JSON summary at the end\n\
       -h, --help          Show this help\n"
}

fn parse_args() -> Result<Args, String> {
    let mut args = Args::default();
    let mut it = env::args().skip(1);
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--list" => args.list = true,
            "--check" => args.check = true,
            "--iface" => args.iface = Some(it.next().ok_or("--iface needs a value")?),
            "--duration" => {
                args.duration = it
                    .next()
                    .ok_or("--duration needs a value")?
                    .parse()
                    .map_err(|_| "--duration must be an integer")?
            },
            "--filter" => args.filter = it.next().ok_or("--filter needs a value")?,
            "--save" => args.save = Some(it.next().ok_or("--save needs a value")?),
            "--verbose" | "-v" => args.verbose = true,
            "--json" => args.json = true,
            "-h" | "--help" => {
                print!("{}", usage());
                std::process::exit(0);
            },
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    Ok(args)
}

fn euid() -> Option<u32> {
    let out = std::process::Command::new("id").arg("-u").output().ok()?;
    String::from_utf8(out.stdout).ok()?.trim().parse().ok()
}

fn ipv4_of(device: &Device) -> Option<Ipv4Addr> {
    for address in &device.addresses {
        if let IpAddr::V4(v4) = address.addr {
            return Some(v4);
        }
    }
    None
}

fn eligible(device: &Device) -> bool {
    let name = device.name.as_str();
    if !name.starts_with("en") {
        return false;
    }
    if matches!(device.flags.connection_status, pcap::ConnectionStatus::Disconnected) {
        return false;
    }
    !name.starts_with("anpi")
}

fn command_output(program: &str, args: &[&str]) -> String {
    match std::process::Command::new(program).args(args).output() {
        Ok(output) => {
            let mut text = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if !err.is_empty() {
                if !text.is_empty() {
                    text.push(' ');
                }
                text.push_str(&err);
            }
            if text.is_empty() {
                format!("(exit {})", output.status)
            } else {
                text
            }
        },
        Err(error) => format!("(not available: {error})"),
    }
}

fn check() {
    use std::os::unix::fs::MetadataExt;

    println!("euid              : {}", euid().map(|v| v.to_string()).unwrap_or_else(|| "?".into()));
    println!("groups            : {}", command_output("id", &["-Gn"]));
    println!("default route     : {}", command_output("route", &["-n", "get", "default"]));

    for path in ["/dev/bpf0", "/dev/bpf1"] {
        match std::fs::metadata(path) {
            Ok(meta) => println!(
                "{:<18}: mode={:o} uid={} gid={}",
                path,
                meta.mode() & 0o777,
                meta.uid(),
                meta.gid()
            ),
            Err(error) => println!("{:<18}: unavailable ({error})", path),
        }
    }

    let plist = "/Library/LaunchDaemons/org.wireshark.ChmodBPF.plist";
    println!(
        "ChmodBPF plist    : {}",
        if std::path::Path::new(plist).exists() { "installed" } else { "missing" }
    );
    let script = "/Library/Application Support/Wireshark/ChmodBPF/ChmodBPF";
    println!(
        "ChmodBPF script   : {}",
        if std::path::Path::new(script).exists() { "installed" } else { "missing" }
    );
    println!(
        "ChmodBPF service  : {}",
        command_output("launchctl", &["print", "system/org.wireshark.ChmodBPF"])
    );
    println!(
        "access_bpf group  : {}",
        command_output("dscl", &[".", "-read", "/Groups/access_bpf", "GroupMembership"])
    );

    println!(
        "\ninterpretation:\n\
         - mode=600 owner=root means only root can capture.\n\
         - If you are already in access_bpf and the ChmodBPF files exist but the service is not loaded:\n\
             sudo launchctl bootstrap system {plist}\n\
             sudo \"{script}\"\n\
           then re-run this check: /dev/bpf0 should become root:access_bpf mode 660.\n\
         - Otherwise run the probe with sudo for a one-off test."
    );
}

fn list_interfaces() -> Result<(), PcapError> {
    let devices = Device::list()?;
    println!("{:<12} {:<10} {:<12} {}", "IFACE", "CONNECTED", "IPV4", "FLAGS");
    for device in devices {
        let ip = ipv4_of(&device)
            .map(|ip| ip.to_string())
            .unwrap_or_else(|| "-".to_string());
        println!(
            "{:<12} {:?} {:<12} {:?}",
            device.name, device.flags.connection_status, ip, device.flags.if_flags
        );
    }
    Ok(())
}

fn default_route_interface() -> Option<String> {
    let output = std::process::Command::new("route")
        .args(["-n", "get", "default"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().find_map(|line| {
        line.trim()
            .strip_prefix("interface:")
            .map(|value| value.trim().to_string())
    })
}

fn pick_interface(requested: &Option<String>) -> Result<Device, String> {
    let devices = Device::list().map_err(|e| format!("cannot list interfaces: {e}"))?;

    if let Some(name) = requested {
        return devices
            .into_iter()
            .find(|device| &device.name == name)
            .ok_or_else(|| format!("interface not found: {name}"));
    }

    // Prefer the interface that actually carries the default route.
    if let Some(name) = default_route_interface() {
        if name.starts_with("en") {
            if let Some(device) = devices.iter().find(|device| device.name == name) {
                return Ok(device.clone());
            }
        } else {
            eprintln!(
                "warning: default route is {name} (VPN/tunnel?); falling back to en0. \
                 Game UDP may be encapsulated and invisible on en*."
            );
        }
    }

    // en0 is the primary interface on virtually every Apple Silicon Mac
    // (Wi-Fi on laptops, Ethernet on desktops).
    if let Some(device) = devices.iter().find(|device| device.name == "en0") {
        return Ok(device.clone());
    }

    devices
        .into_iter()
        .find(eligible)
        .ok_or_else(|| "no eligible en* interface found; use --list / --iface".to_string())
}

fn open_capture(device: Device) -> Result<Capture<pcap::Active>, PcapError> {
    let capture = Capture::from_device(device)?
        .promisc(false)
        .immediate_mode(true)
        .timeout(500)
        .snaplen(65535)
        .open()?;
    Ok(capture)
}

struct UdpMeta {
    src: IpAddr,
    dst: IpAddr,
    sport: u16,
    dport: u16,
    payload_len: usize,
    payload_off: usize,
}

/// Parse an Ethernet frame with a single (optional) VLAN tag and an IPv4/UDP
/// payload. Returns `None` for anything else; the probe only needs the common
/// Wi-Fi/Ethernet case.
fn parse_udp(frame: &[u8]) -> Option<UdpMeta> {
    if frame.len() < 14 {
        return None;
    }
    let mut off = 12usize;
    let mut ether_type = u16::from_be_bytes([frame[off], frame[off + 1]]);
    off += 2;

    while matches!(ether_type, 0x8100 | 0x88a8 | 0x9100) {
        if frame.len() < off + 4 {
            return None;
        }
        ether_type = u16::from_be_bytes([frame[off + 2], frame[off + 3]]);
        off += 4;
    }

    if ether_type != 0x0800 {
        return None; // IPv4 only in the probe
    }
    if frame.len() < off + 20 {
        return None;
    }

    let ihl = ((frame[off] & 0x0f) as usize) * 4;
    if ihl < 20 || frame.len() < off + ihl + 8 {
        return None;
    }
    if frame[off + 9] != 17 {
        return None; // UDP
    }

    let src = IpAddr::V4(Ipv4Addr::new(
        frame[off + 12],
        frame[off + 13],
        frame[off + 14],
        frame[off + 15],
    ));
    let dst = IpAddr::V4(Ipv4Addr::new(
        frame[off + 16],
        frame[off + 17],
        frame[off + 18],
        frame[off + 19],
    ));

    let udp_off = off + ihl;
    let sport = u16::from_be_bytes([frame[udp_off], frame[udp_off + 1]]);
    let dport = u16::from_be_bytes([frame[udp_off + 2], frame[udp_off + 3]]);
    let udp_len = u16::from_be_bytes([frame[udp_off + 4], frame[udp_off + 5]]) as usize;
    let payload_off = udp_off + 8;
    let payload_len = udp_len.saturating_sub(8);

    Some(UdpMeta {
        src,
        dst,
        sport,
        dport,
        payload_len,
        payload_off,
    })
}

fn direction(dport: u16, sport: u16) -> &'static str {
    let in_range = |port: u16| (PORTS.0..=PORTS.1).contains(&port);
    if in_range(dport) {
        "sent"
    } else if in_range(sport) {
        "recv"
    } else {
        "other"
    }
}

struct PcapWriter {
    file: File,
}

impl PcapWriter {
    fn create(path: &str) -> io::Result<Self> {
        let mut file = File::create(path)?;
        let mut header = [0u8; 24];
        header[0..4].copy_from_slice(&0xa1b2_c3d4u32.to_le_bytes());
        header[4..6].copy_from_slice(&2u16.to_le_bytes());
        header[6..8].copy_from_slice(&4u16.to_le_bytes());
        header[16..20].copy_from_slice(&65535u32.to_le_bytes());
        header[20..24].copy_from_slice(&(LINKTYPE_ETHERNET as u32).to_le_bytes());
        file.write_all(&header)?;
        Ok(Self { file })
    }

    fn write(&mut self, sec: i64, usec: i64, data: &[u8]) -> io::Result<()> {
        let mut header = [0u8; 16];
        header[0..4].copy_from_slice(&(sec as u32).to_le_bytes());
        header[4..8].copy_from_slice(&(usec.max(0) as u32).to_le_bytes());
        header[8..12].copy_from_slice(&(data.len() as u32).to_le_bytes());
        header[12..16].copy_from_slice(&(data.len() as u32).to_le_bytes());
        self.file.write_all(&header)?;
        self.file.write_all(data)
    }
}

fn hex_preview(frame: &[u8], payload_off: usize) -> String {
    let end = (payload_off + 32).min(frame.len());
    let start = payload_off.min(frame.len());
    frame[start..end]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn permission_hint() -> &'static str {
    "no packet-capture permission: /dev/bpf* is root-only by default\n\
     \n\
     temporary (this run):\n\
       sudo ./ggcapture-poc --duration 60\n\
     \n\
     permanent (Wireshark-style ChmodBPF):\n\
       install a LaunchDaemon that chgrp/chmod /dev/bpf*, then run as your user\n\
     \n\
     this probe does not install anything; see README.md"
}

fn main() -> ExitCode {
    let args = match parse_args() {
        Ok(args) => args,
        Err(error) => {
            eprintln!("error: {error}\n\n{}", usage());
            return ExitCode::from(2);
        },
    };

    if args.check {
        check();
        return ExitCode::SUCCESS;
    }

    if args.list {
        return match list_interfaces() {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("cannot list interfaces: {error}");
                ExitCode::from(4)
            },
        };
    }

    let device = match pick_interface(&args.iface) {
        Ok(device) => device,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(4);
        },
    };
    let iface_name = device.name.clone();
    let uid = euid();
    println!(
        "[probe] iface={} euid={} filter={:?} duration={}s",
        iface_name,
        uid.map(|uid| uid.to_string())
            .unwrap_or_else(|| "?".to_string()),
        args.filter,
        args.duration
    );

    let mut capture = match open_capture(device) {
        Ok(capture) => capture,
        Err(error) => {
            eprintln!("cannot open {iface_name}: {error}");
            if error.to_string().contains("permitted") || error.to_string().contains("Permission") {
                eprintln!("\n{}", permission_hint());
                return ExitCode::from(3);
            }
            return ExitCode::from(5);
        },
    };

    let datalink = capture.get_datalink();
    if datalink.0 != LINKTYPE_ETHERNET {
        eprintln!(
            "warning: {} has datalink {:?} (expected Ethernet); frames may not parse",
            iface_name, datalink
        );
    }

    if let Err(error) = capture.filter(&args.filter, true) {
        eprintln!("cannot install BPF filter {:?}: {error}", args.filter);
        return ExitCode::from(5);
    }

    let mut writer = match &args.save {
        Some(path) => match PcapWriter::create(path) {
            Ok(writer) => Some(writer),
            Err(error) => {
                eprintln!("cannot create {path}: {error}");
                return ExitCode::from(5);
            },
        },
        None => None,
    };

    let deadline = Instant::now() + Duration::from_secs(args.duration);
    let mut total = 0u64;
    let mut sent = 0u64;
    let mut recv = 0u64;
    let mut other = 0u64;
    let mut bytes = 0u64;
    let mut last_tick = Instant::now();

    while Instant::now() < deadline {
        match capture.next_packet() {
            Ok(packet) => {
                total += 1;
                bytes += packet.data.len() as u64;

                let ts = packet.header.ts;
                if let Some(writer) = writer.as_mut() {
                    let _ = writer.write(ts.tv_sec as i64, ts.tv_usec as i64, packet.data);
                }

                if let Some(meta) = parse_udp(packet.data) {
                    let dir = direction(meta.dport, meta.sport);
                    match dir {
                        "sent" => sent += 1,
                        "recv" => recv += 1,
                        _ => other += 1,
                    }
                    if total <= 20 || total % 100 == 0 {
                        println!(
                            "[packet] #{:<6} {} {}:{} -> {}:{} payload={}B",
                            total, dir, meta.src, meta.sport, meta.dst, meta.dport, meta.payload_len
                        );
                    }
                    if args.verbose && total <= 10 {
                        println!("         {}", hex_preview(packet.data, meta.payload_off));
                    }
                } else if total <= 10 || args.verbose {
                    println!(
                        "[packet] #{:<6} other len={} (not IPv4/UDP)",
                        total,
                        packet.data.len()
                    );
                }

                if last_tick.elapsed() >= Duration::from_secs(10) {
                    println!(
                        "[progress] {}s left, total={} sent={} recv={} other={} bytes={}",
                        deadline.saturating_duration_since(Instant::now()).as_secs(),
                        total,
                        sent,
                        recv,
                        other,
                        bytes
                    );
                    last_tick = Instant::now();
                }
            },
            Err(PcapError::TimeoutExpired) => continue,
            Err(error) => {
                eprintln!("capture error: {error}");
                return ExitCode::from(5);
            },
        }
    }

    if let Some(writer) = writer.as_mut() {
        let _ = writer.file.flush();
    }

    if args.json {
        println!(
            "{{\"iface\":\"{}\",\"filter\":\"{}\",\"packets\":{},\"sent\":{},\"recv\":{},\"other\":{},\"bytes\":{},\"saved\":{}}}",
            iface_name,
            args.filter.replace('"', "\\\""),
            total,
            sent,
            recv,
            other,
            bytes,
            args.save
                .as_deref()
                .map(|path| format!("\"{}\"", path.replace('"', "\\\"")))
                .unwrap_or_else(|| "null".to_string())
        );
    } else {
        println!(
            "[summary] packets={} sent={} recv={} other={} bytes={} saved={}",
            total,
            sent,
            recv,
            other,
            bytes,
            args.save.as_deref().unwrap_or("-")
        );
    }

    if total == 0 {
        eprintln!(
            "\nno packets matched {:?} on {}.\n\
             - Is the game launched and logged in *after* this probe started?\n\
             - Is CrossOver using a VPN/utun interface? Try --list / --iface en1.\n\
             - Does `sudo tcpdump -i {} -n udp` show anything?",
            args.filter, iface_name, iface_name
        );
        return ExitCode::from(6);
    }

    ExitCode::SUCCESS
}
