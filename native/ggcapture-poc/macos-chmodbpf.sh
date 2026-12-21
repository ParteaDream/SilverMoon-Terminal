#!/bin/sh
#
# SilverMoon — macOS BPF permission helper (proof of concept)
#
# macOS creates /dev/bpf* as root:wheel 0600. Packet capture therefore needs
# either root or a one-time permission fix. This script implements the same
# approach Wireshark uses (the "ChmodBPF" helper): pre-create the BPF devices,
# give the access_bpf group read/write access, and optionally keep it applied
# across reboots with a LaunchDaemon.
#
# Usage:
#   sudo sh macos-chmodbpf.sh            # apply now (resets after reboot)
#   sudo sh macos-chmodbpf.sh --install  # apply now + install LaunchDaemon
#
set -eu

GROUP="access_bpf"
LABEL="com.silvermoon.ChmodBPF"
PLIST="/Library/LaunchDaemons/${LABEL}.plist"
SUPPORT="/Library/Application Support/SilverMoon/ChmodBPF"

if [ "$(id -u)" -ne 0 ]; then
    echo "run as root: sudo sh $0 $*" >&2
    exit 1
fi

# The user who should be allowed to capture. When launched by launchd there is
# no SUDO_USER; fall back to the current console user.
TARGET_USER="${SUDO_USER:-$(stat -f '%Su' /dev/console 2>/dev/null || true)}"

apply_permissions() {
    # Pre-create up to 256 BPF devices (macOS BPF is non-cloning).
    i=0
    while [ "$i" -lt 256 ]; do
        : < "/dev/bpf$i" 2>/dev/null || true
        i=$((i + 1))
    done

    if ! dscl . -read "/Groups/$GROUP" >/dev/null 2>&1; then
        # Pick a free GID (same idea as Wireshark's installer).
        GID=$(dscl . -list /Groups PrimaryGroupID | awk 'BEGIN { i = 500 } { if ($2 == i) i++ } END { print i }')
        dseditgroup -q -o create -i "$GID" -r "BPF device access" "$GROUP" || true
    fi
    if [ -n "$TARGET_USER" ]; then
        dseditgroup -q -o edit -a "$TARGET_USER" -t user "$GROUP" >/dev/null 2>&1 || true
    fi

    chgrp "$GROUP" /dev/bpf* 2>/dev/null || true
    chmod g+rw /dev/bpf* 2>/dev/null || true
}

apply_permissions

if [ "${1:-}" = "--install" ]; then
    mkdir -p "$SUPPORT"
    cp "$0" "$SUPPORT/chmodbpf.sh"
    chown root:wheel "$SUPPORT" "$SUPPORT/chmodbpf.sh"
    chmod 755 "$SUPPORT/chmodbpf.sh"

    cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>RunAtLoad</key>
    <true/>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/sh</string>
        <string>${SUPPORT}/chmodbpf.sh</string>
    </array>
</dict>
</plist>
PLIST_EOF
    chown root:wheel "$PLIST"
    chmod 644 "$PLIST"

    launchctl bootout system "$PLIST" >/dev/null 2>&1 || true
    launchctl bootstrap system "$PLIST"
    echo "installed LaunchDaemon: $PLIST"
fi

echo
echo "BPF devices:"
ls -l /dev/bpf0 /dev/bpf1 2>/dev/null || true
echo
echo "Current user must be in '$GROUP' (checked in a new login session)."
echo "Run: id -Gn | tr ' ' '\\n' | grep $GROUP"
