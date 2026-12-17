//! Thin Tauri command layer over usahaku-core. All money/stock rules live in core.
use std::sync::Mutex;
use tauri::{Manager, State};
use usahaku_core::{Dashboard, Db, Item, Payment, SaleLine};

pub struct AppState(pub Mutex<Db>);

fn err<T>(r: usahaku_core::Result<T>) -> Result<T, String> {
    r.map_err(|e| e.to_string())
}

#[tauri::command]
fn get_dashboard(state: State<AppState>) -> Result<Dashboard, String> {
    err(state.0.lock().unwrap().dashboard())
}
#[tauri::command]
fn list_items(state: State<AppState>) -> Result<Vec<Item>, String> {
    err(state.0.lock().unwrap().list_items())
}
#[tauri::command]
fn set_profile(state: State<AppState>, owner: String, store: String,
               business_type: String, opening_cash: i64) -> Result<(), String> {
    err(state.0.lock().unwrap().set_profile(&owner, &store, &business_type, opening_cash))
}
#[tauri::command]
fn record_expense(state: State<AppState>, amount: i64, idempotency_key: Option<String>)
    -> Result<i64, String> {
    err(state.0.lock().unwrap().expense(amount, idempotency_key.as_deref()))
}
#[tauri::command]
fn record_income(state: State<AppState>, amount: i64, idempotency_key: Option<String>)
    -> Result<i64, String> {
    err(state.0.lock().unwrap().income(amount, idempotency_key.as_deref()))
}
#[tauri::command]
fn record_sale(state: State<AppState>, lines: Vec<SaleLine>, payments: Vec<Payment>,
               customer_id: Option<i64>, idempotency_key: Option<String>)
    -> Result<i64, String> {
    err(state.0.lock().unwrap().sale(&lines, &payments, customer_id, idempotency_key.as_deref()))
}
#[tauri::command]
fn void_transaction(state: State<AppState>, transaction_id: i64, reason: String)
    -> Result<i64, String> {
    err(state.0.lock().unwrap().void(transaction_id, &reason))
}
#[tauri::command]
fn get_setting(state: State<AppState>, key: String) -> Result<Option<String>, String> {
    err(state.0.lock().unwrap().get_setting(&key))
}
#[tauri::command]
fn set_setting(state: State<AppState>, key: String, value: String) -> Result<(), String> {
    err(state.0.lock().unwrap().set_setting(&key, &value))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir().expect("app data dir");
            std::fs::create_dir_all(&dir).ok();
            let db = Db::open(dir.join("usahaku.db").to_str().unwrap())
                .expect("open UsahaKu database");
            app.manage(AppState(Mutex::new(db)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_dashboard, list_items, set_profile, record_expense, record_income,
            record_sale, void_transaction, get_setting, set_setting
        ])
        .run(tauri::generate_context!())
        .expect("error while running UsahaKu");
}
