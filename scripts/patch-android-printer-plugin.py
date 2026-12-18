#!/usr/bin/env python3
"""Wire the local printer plugin into the app build (idempotent).

The plugin itself is committed at plugins/tauri-plugin-printer/
(Rust crate + Kotlin Android library + permissions). Two app files
must reference it before `tauri android build` can compile:

1. src-tauri/Cargo.toml  -> path dependency on the plugin crate
2. src-tauri/capabilities/default.json -> "printer:default" permission

Those files are owned by another workstream, so instead of editing
them in the repo this script patches them in CI (and can be run
locally before a device build). It is idempotent per-part: a partial
patch is completed, a complete patch is a no-op, and an unexpected
file shape fails loudly instead of silently shipping an APK without
the printer bridge.

AndroidManifest permissions (BLUETOOTH_CONNECT etc.) do NOT need a
patch here: they live in the plugin library's own AndroidManifest.xml
and are merged by Gradle.
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CARGO = ROOT / "src-tauri" / "Cargo.toml"
CAPABILITY = ROOT / "src-tauri" / "capabilities" / "default.json"
PLUGIN_DIR = ROOT / "plugins" / "tauri-plugin-printer"

DEP_LINE = 'tauri-plugin-printer = { path = "../plugins/tauri-plugin-printer" }'
PERMISSION = "printer:default"


def patch_cargo() -> bool:
    if not CARGO.exists():
        sys.exit(f"not found: {CARGO}")
    text = CARGO.read_text()
    if "tauri-plugin-printer" in text:
        print("Cargo.toml: already patched")
        return False
    if "[dependencies]" not in text:
        sys.exit("unexpected src-tauri/Cargo.toml: no [dependencies] section")
    marker = "[dependencies]\n"
    text = text.replace(
        marker,
        marker
        + "# Plugin lokal UsahaKu (worker A): printer Bluetooth ESC/POS +\n"
        + "# kecerahan QRIS. Baris ini dipasang scripts/patch-android-printer-plugin.py.\n"
        + DEP_LINE
        + "\n",
        1,
    )
    CARGO.write_text(text)
    print("Cargo.toml: added tauri-plugin-printer path dependency")
    return True


def patch_capability() -> bool:
    if not CAPABILITY.exists():
        sys.exit(f"not found: {CAPABILITY}")
    data = json.loads(CAPABILITY.read_text())
    permissions = data.get("permissions")
    if not isinstance(permissions, list):
        sys.exit("unexpected capabilities/default.json: permissions is not a list")
    present = any(
        p == PERMISSION or (isinstance(p, dict) and p.get("identifier") == PERMISSION)
        for p in permissions
    )
    if present:
        print("capabilities/default.json: already patched")
        return False
    permissions.append(PERMISSION)
    CAPABILITY.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    print('capabilities/default.json: added "printer:default"')
    return True


def main() -> None:
    if not (PLUGIN_DIR / "Cargo.toml").exists():
        sys.exit(f"plugin crate not found: {PLUGIN_DIR}")
    if not (PLUGIN_DIR / "android" / "src" / "main" / "AndroidManifest.xml").exists():
        sys.exit(f"plugin AndroidManifest not found under {PLUGIN_DIR}/android")
    changed = patch_cargo() | patch_capability()
    print("patched" if changed else "already patched (no changes)")


if __name__ == "__main__":
    main()
