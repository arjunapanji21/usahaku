//! UsahaKu local Tauri v2 plugin `printer` (Android only).
//!
//! Two jobs, both implemented in Kotlin (`android/.../PrinterPlugin.kt`):
//! 1. Bluetooth thermal printing: list *already paired* devices (no
//!    discovery, so no BLUETOOTH_SCAN), connect over the standard SPP
//!    UUID and write the ESC/POS bytes the Rust core already built
//!    (text + 1-bit logo raster). Android 12+ runtime permission is
//!    BLUETOOTH_CONNECT only.
//! 2. QRIS fullscreen display: window brightness to max +
//!    FLAG_KEEP_SCREEN_ON while shown, restored on close.
//!
//! The Rust side is a thin delegating layer, following the official
//! mobile-plugin shape (cf. tauri-plugin-opener): `init()` registers
//! the Android plugin class in `setup` and exposes commands that call
//! `run_mobile_plugin_async`. On non-Android targets every command
//! returns an honest error instead of pretending to work; the browser
//! preview never reaches this code (frontend mock).
//!
//! Frontend invokes: `plugin:printer|<command>` (snake_case), granted
//! via the `printer:default` permission set (permissions/default.toml).

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder as PluginBuilder, TauriPlugin},
    AppHandle, Manager, Runtime,
};

#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;

/// Android package of the Kotlin plugin class. Must match the
/// `namespace` in android/build.gradle.kts and the Kotlin `package`.
#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.lunakeras.usahaku.printer";

pub struct Printer<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: PluginHandle<R>,
    #[cfg(not(target_os = "android"))]
    _marker: std::marker::PhantomData<fn() -> R>,
}

// PluginHandle<R> is Send+Sync; explicit impls stop rustc failing to
// infer R through the blanket Send impls in State<Printer<R>>.
unsafe impl<R: Runtime> Send for Printer<R> {}
unsafe impl<R: Runtime> Sync for Printer<R> {}

impl<R: Runtime> Printer<R> {
    async fn call<T: serde::de::DeserializeOwned>(
        &self,
        _command: &str,
        _payload: impl Serialize,
    ) -> Result<T, String> {
        #[cfg(target_os = "android")]
        {
            self.handle
                .run_mobile_plugin_async(_command, _payload)
                .await
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        {
            Err("bridge printer/kecerahan hanya tersedia di aplikasi Android UsahaKu".into())
        }
    }
}

/* ---------------- DTOs (snake_case on the wire, app convention) ---------------- */

#[derive(Debug, Serialize, Deserialize)]
pub struct BluetoothState {
    pub supported: bool,
    pub enabled: bool,
    /// True when printing may proceed: Android < 12 needs no runtime
    /// permission; Android 12+ needs BLUETOOTH_CONNECT granted.
    pub permission_granted: bool,
    pub sdk_int: i32,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PairedDevice {
    pub name: String,
    pub address: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PairedDevices {
    pub devices: Vec<PairedDevice>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PrintResult {
    pub bytes_written: i64,
    pub address: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DisconnectResult {
    pub disconnected: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct BrightnessResult {
    pub enabled: bool,
}

/* ---------------- commands ---------------- */

/// Permission states keyed by alias (`{"bluetooth": "granted"|...}`),
/// implemented by the Kotlin Plugin base class from the
/// `@TauriPlugin(permissions = [...])` annotation.
#[tauri::command]
async fn check_permissions<R: Runtime>(
    app: AppHandle<R>,
) -> Result<serde_json::Value, String> {
    app.state::<Printer<R>>()
        .call("checkPermissions", serde_json::json!({}))
        .await
}

/// Requests the BLUETOOTH_CONNECT runtime permission (Android 12+).
/// Resolves with the resulting permission states, same shape as
/// `check_permissions`. The frontend only calls this on SDK >= 31.
#[tauri::command]
async fn request_permissions<R: Runtime>(
    app: AppHandle<R>,
    permissions: Option<Vec<String>>,
) -> Result<serde_json::Value, String> {
    app.state::<Printer<R>>()
        .call(
            "requestPermissions",
            serde_json::json!({ "permissions": permissions }),
        )
        .await
}

#[tauri::command]
async fn bluetooth_state<R: Runtime>(
    app: AppHandle<R>,
) -> Result<BluetoothState, String> {
    app.state::<Printer<R>>().call("bluetoothState", serde_json::json!({})).await
}

#[tauri::command]
async fn list_paired<R: Runtime>(
    app: AppHandle<R>,
) -> Result<PairedDevices, String> {
    app.state::<Printer<R>>().call("listPaired", serde_json::json!({})).await
}

/// Sends raw ESC/POS bytes (base64) to a paired printer over SPP.
/// Resolves only after every byte was written and flushed; any
/// connect/write failure rejects with `[CODE] - message` so the
/// caller can mark the queue job failed with the real reason.
#[tauri::command]
async fn print_bytes<R: Runtime>(
    app: AppHandle<R>,
    address: String,
    data_base64: String,
    timeout_ms: Option<i64>,
) -> Result<PrintResult, String> {
    if address.trim().is_empty() {
        return Err("[INVALID_ADDRESS] - alamat printer kosong".into());
    }
    if data_base64.is_empty() {
        return Err("[EMPTY_DATA] - data struk kosong, tidak ada yang dicetak".into());
    }
    let timeout_ms = timeout_ms.unwrap_or(10_000).clamp(3_000, 30_000);
    app.state::<Printer<R>>()
        .call(
            "printBytes",
            serde_json::json!({
                "address": address,
                "data_base64": data_base64,
                "timeout_ms": timeout_ms,
            }),
        )
        .await
}

/// Closes the in-flight/last SPP socket if one is open. Safe to call
/// when nothing is connected (`disconnected: false`).
#[tauri::command]
async fn disconnect<R: Runtime>(
    app: AppHandle<R>,
) -> Result<DisconnectResult, String> {
    app.state::<Printer<R>>().call("disconnect", serde_json::json!({})).await
}

/// QRIS fullscreen: `enabled = true` sets window brightness to max
/// and FLAG_KEEP_SCREEN_ON; `false` restores the system brightness
/// (BRIGHTNESS_OVERRIDE_NONE) and clears the flag.
#[tauri::command]
async fn set_brightness<R: Runtime>(
    app: AppHandle<R>,
    enabled: bool,
) -> Result<BrightnessResult, String> {
    app.state::<Printer<R>>()
        .call("setBrightness", serde_json::json!({ "enabled": enabled }))
        .await
}

/// Initializes the plugin. Register with
/// `.plugin(tauri_plugin_printer::init())` on the app builder.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = PluginBuilder::<R, ()>::new("printer");
    #[cfg(not(target_os = "android"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
            check_permissions,
            request_permissions,
            bluetooth_state,
            list_paired,
            print_bytes,
            disconnect,
            set_brightness,
        ]);
    builder
        .setup(|app: &tauri::AppHandle<R>, _api: tauri::plugin::PluginApi<R, ()>| {
            #[cfg(target_os = "android")]
            let handle = _api.register_android_plugin(PLUGIN_IDENTIFIER, "PrinterPlugin")?;
            app.manage(Printer::<R> {
                #[cfg(target_os = "android")]
                handle,
                #[cfg(not(target_os = "android"))]
                _marker: std::marker::PhantomData,
            });
            Ok(())
        })
        .build()
}
