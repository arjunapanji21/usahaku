//! Thin Tauri command layer over usahaku-core. All money/stock rules live in core.
use std::sync::Mutex;
use tauri::{Manager, State};
use usahaku_core::{
    Dashboard, Db, Item, Payment, Profile, PurchaseLine, SaleLine, StockMove, TxDetail,
    TxSummary,
};

pub struct AppState(pub Mutex<Db>);

fn err<T>(r: usahaku_core::Result<T>) -> Result<T, String> {
    r.map_err(|e| e.to_string())
}

#[tauri::command]
fn get_dashboard(state: State<AppState>) -> Result<Dashboard, String> {
    err(state.0.lock().unwrap().dashboard())
}
#[tauri::command]
fn get_profile(state: State<AppState>) -> Result<Profile, String> {
    err(state.0.lock().unwrap().get_profile())
}
#[tauri::command]
fn set_profile(state: State<AppState>, owner: String, store: String,
               business_type: String, opening_cash: i64) -> Result<(), String> {
    err(state.0.lock().unwrap().set_profile(&owner, &store, &business_type, opening_cash))
}
#[tauri::command]
fn list_items(state: State<AppState>, include_inactive: bool) -> Result<Vec<Item>, String> {
    err(state.0.lock().unwrap().list_items(include_inactive))
}
#[tauri::command]
fn create_item_full(state: State<AppState>, name: String, kind: String, unit: String,
                    sell_price_rupiah: i64, min_stock_milli: i64,
                    opening_stock_milli: i64, opening_cost_rupiah: i64)
    -> Result<i64, String> {
    err(state.0.lock().unwrap().create_item_full(
        &name, &kind, &unit, sell_price_rupiah, min_stock_milli,
        opening_stock_milli, opening_cost_rupiah))
}
#[tauri::command]
fn update_item(state: State<AppState>, id: i64, name: String, kind: String, unit: String,
               sell_price_rupiah: i64, min_stock_milli: i64) -> Result<(), String> {
    err(state.0.lock().unwrap().update_item(
        id, &name, &kind, &unit, sell_price_rupiah, min_stock_milli))
}
#[tauri::command]
fn set_item_active(state: State<AppState>, id: i64, active: bool) -> Result<(), String> {
    err(state.0.lock().unwrap().set_item_active(id, active))
}
#[tauri::command]
fn add_item_unit(state: State<AppState>, item_id: i64, unit_name: String,
                 factor_milli: i64) -> Result<(), String> {
    err(state.0.lock().unwrap().add_item_unit(item_id, &unit_name, factor_milli))
}
#[tauri::command]
fn purchase_multi(state: State<AppState>, lines: Vec<PurchaseLine>, pay_later: bool,
                  supplier_name: Option<String>, note: Option<String>,
                  idempotency_key: Option<String>) -> Result<i64, String> {
    err(state.0.lock().unwrap().purchase_multi(
        &lines, pay_later, supplier_name.as_deref(), note.as_deref(),
        idempotency_key.as_deref()))
}
#[tauri::command]
fn list_transactions(state: State<AppState>, kind: Option<String>)
    -> Result<Vec<TxSummary>, String> {
    err(state.0.lock().unwrap().list_transactions(kind.as_deref()))
}
#[tauri::command]
fn get_transaction(state: State<AppState>, id: i64) -> Result<TxDetail, String> {
    err(state.0.lock().unwrap().get_transaction(id))
}
#[tauri::command]
fn opname(state: State<AppState>, item_id: i64, physical_milli: i64, reason: String)
    -> Result<i64, String> {
    err(state.0.lock().unwrap().opname(item_id, physical_milli, &reason))
}
#[tauri::command]
fn item_history(state: State<AppState>, item_id: i64) -> Result<Vec<StockMove>, String> {
    err(state.0.lock().unwrap().item_history(item_id))
}
#[tauri::command]
fn shopping_list(state: State<AppState>) -> Result<Vec<Item>, String> {
    err(state.0.lock().unwrap().shopping_list())
}
#[tauri::command]
fn reset_all_data(state: State<AppState>) -> Result<(), String> {
    err(state.0.lock().unwrap().reset_all_data())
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
            get_dashboard, get_profile, set_profile, list_items, create_item_full,
            update_item, set_item_active, add_item_unit, purchase_multi,
            list_transactions, get_transaction, opname, item_history, shopping_list,
            reset_all_data, record_expense, record_income, record_sale,
            void_transaction, get_setting, set_setting
        ])
        .run(tauri::generate_context!())
        .expect("error while running UsahaKu");
}
