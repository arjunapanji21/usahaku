const COMMANDS: &[&str] = &[
    "check_permissions",
    "request_permissions",
    "bluetooth_state",
    "list_paired",
    "print_bytes",
    "disconnect",
    "set_brightness",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();

    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap();
    let mobile = target_os == "ios" || target_os == "android";
    alias("desktop", !mobile);
    alias("mobile", mobile);
}

/// Creates a cfg alias if `has_feature` is true (same pattern as the
/// official Tauri plugins, e.g. tauri-plugin-opener).
fn alias(alias: &str, has_feature: bool) {
    println!("cargo:rustc-check-cfg=cfg({alias})");
    if has_feature {
        println!("cargo:rustc-cfg={alias}");
    }
}
