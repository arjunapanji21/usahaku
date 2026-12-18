//! Thin Tauri command layer over usahaku-core. All money/stock rules live in core.
//! Command names are snake_case; Tauri maps invoke() camelCase args to the
//! snake_case parameters below. Struct inputs (SaleInput etc.) keep the
//! core's snake_case field names.
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State};
use usahaku_core::{
    AliasMatch, ApplyTemplateResult, AuthStatus, BackupStatus, BonReminder,
    BusinessTemplate, CashCategory, CashClosing, CashEntry, CleanupResult,
    CreateDpInput, CsvImportPreview, CsvImportResult, Customer, Dashboard, Db,
    DiagnosticLog, DiagnosticsInfo, DpOrder, DuplicateCheck, DuplicateCheckInput,
    HeldOrder, Item, ItemAlias, NotificationList, Package, PackageComponentInput,
    Payable, Payment, PaymentResult, PhotoStorageStats, PinSetupResult,
    PinVerifyResult, PriceSuggestion, PrintJob, ProductionDetail,
    ProductionPlanInput, ProductionPlanLine, ProductionResult, ProductionSummary,
    Profile, PurchaseLine, QrisDynamic, QrisInfo, QrisSettings, Receivable,
    ReceiptPhoto, ReceiptPurchaseInput, ReceiptPurchaseResult, Recipe,
    RecipeLineInput, Report, ReportTx, RestoreInfo, ReturLineInput, ReturResult,
    SaleInput, SaleLine, SaleResult, ShoppingSuggestions, StockMove, StorageStats,
    StoreLogo, Supplier, TextFile, TxDetail, TxSummary,
};

/// Mutex database + folder data aplikasi (file backup ditulis ke sana)
/// + buffer log diagnostik error command (kode klasifikasi saja, tanpa
/// data usaha; di-flush ke database saat diagnostik dibuka).
pub struct AppState(
    pub Mutex<Db>,
    pub PathBuf,
    pub Mutex<Vec<(String, String, String)>>,
);

/// Petakan error core ke String untuk frontend + catat ke buffer
/// diagnostik (hanya kode generik dari classify_diagnostic_error;
/// teks mentah yang bisa memuat nama/nominal tidak disimpan).
fn err<T>(state: &AppState, cmd: &str, r: usahaku_core::Result<T>)
    -> Result<T, String> {
    match r {
        Ok(v) => Ok(v),
        Err(e) => {
            let msg = e.to_string();
            let (code, generic) =
                usahaku_core::classify_diagnostic_error(&msg);
            if let Ok(mut buf) = state.2.lock() {
                if buf.len() < 200 {
                    buf.push((cmd.to_string(), code, generic));
                }
            }
            Err(msg)
        }
    }
}
fn err_plain<T>(r: usahaku_core::Result<T>) -> Result<T, String> {
    r.map_err(|e| e.to_string())
}
/// Tulis buffer diagnostik ke database (persisten).
fn flush_diag(state: &AppState) {
    let pending: Vec<(String, String, String)> = match state.2.lock() {
        Ok(mut buf) => std::mem::take(&mut *buf),
        Err(_) => Vec::new(),
    };
    if pending.is_empty() { return; }
    if let Ok(db) = state.0.lock() {
        for (source, code, message) in pending {
            let _ = db.record_diagnostic_classified(&source, &code, &message);
        }
    }
}

/* ---------------- profil / dashboard / item (S1-S3) ---------------- */

#[tauri::command]
fn get_dashboard(state: State<AppState>) -> Result<Dashboard, String> {
    err(&state, "get_dashboard", state.0.lock().unwrap().dashboard())
}
#[tauri::command]
fn get_profile(state: State<AppState>) -> Result<Profile, String> {
    err(&state, "get_profile", state.0.lock().unwrap().get_profile())
}
#[tauri::command]
fn set_profile(state: State<AppState>, owner: String, store: String,
               business_type: String, opening_cash: i64) -> Result<(), String> {
    err(&state, "set_profile", state.0.lock().unwrap().set_profile(&owner, &store, &business_type, opening_cash))
}
#[tauri::command]
fn list_items(state: State<AppState>, include_inactive: bool) -> Result<Vec<Item>, String> {
    err(&state, "list_items", state.0.lock().unwrap().list_items(include_inactive))
}
#[tauri::command]
fn create_item_full(state: State<AppState>, name: String, kind: String, unit: String,
                    sell_price_rupiah: i64, min_stock_milli: i64,
                    opening_stock_milli: i64, opening_cost_rupiah: i64)
    -> Result<i64, String> {
    err(&state, "create_item_full", state.0.lock().unwrap().create_item_full(
        &name, &kind, &unit, sell_price_rupiah, min_stock_milli,
        opening_stock_milli, opening_cost_rupiah))
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn create_item_ext(state: State<AppState>, name: String, kind: String, unit: String,
                   sell_price_rupiah: i64, min_stock_milli: i64,
                   opening_stock_milli: i64, opening_cost_rupiah: i64,
                   barcode: Option<String>, wholesale_price_rupiah: i64,
                   wholesale_min_qty_milli: i64)
    -> Result<i64, String> {
    err(&state, "create_item_ext", state.0.lock().unwrap().create_item_full2(
        &name, &kind, &unit, sell_price_rupiah, min_stock_milli,
        opening_stock_milli, opening_cost_rupiah, barcode.as_deref(),
        wholesale_price_rupiah, wholesale_min_qty_milli))
}
#[tauri::command]
fn update_item(state: State<AppState>, id: i64, name: String, kind: String, unit: String,
               sell_price_rupiah: i64, min_stock_milli: i64) -> Result<(), String> {
    err(&state, "update_item", state.0.lock().unwrap().update_item(
        id, &name, &kind, &unit, sell_price_rupiah, min_stock_milli))
}
#[tauri::command]
fn update_item_pricing(state: State<AppState>, id: i64, sell_price_rupiah: i64,
                       wholesale_price_rupiah: i64, wholesale_min_qty_milli: i64,
                       barcode: Option<String>) -> Result<(), String> {
    err(&state, "update_item_pricing", state.0.lock().unwrap().update_item_pricing(
        id, sell_price_rupiah, wholesale_price_rupiah, wholesale_min_qty_milli,
        barcode.as_deref()))
}
#[tauri::command]
fn find_item_by_barcode(state: State<AppState>, barcode: String)
    -> Result<Option<Item>, String> {
    err(&state, "find_item_by_barcode", state.0.lock().unwrap().find_item_by_barcode(&barcode))
}
#[tauri::command]
fn set_item_active(state: State<AppState>, id: i64, active: bool) -> Result<(), String> {
    err(&state, "set_item_active", state.0.lock().unwrap().set_item_active(id, active))
}
#[tauri::command]
fn add_item_unit(state: State<AppState>, item_id: i64, unit_name: String,
                 factor_milli: i64) -> Result<(), String> {
    err(&state, "add_item_unit", state.0.lock().unwrap().add_item_unit(item_id, &unit_name, factor_milli))
}
#[tauri::command]
fn add_variant(state: State<AppState>, item_id: i64, name: String,
               price_delta_rupiah: i64) -> Result<i64, String> {
    err(&state, "add_variant", state.0.lock().unwrap().add_variant(item_id, &name, price_delta_rupiah))
}
#[tauri::command]
fn update_variant(state: State<AppState>, variant_id: i64, name: String,
                  price_delta_rupiah: i64) -> Result<(), String> {
    err(&state, "update_variant", state.0.lock().unwrap().update_variant(variant_id, &name, price_delta_rupiah))
}
#[tauri::command]
fn delete_variant(state: State<AppState>, variant_id: i64) -> Result<(), String> {
    err(&state, "delete_variant", state.0.lock().unwrap().delete_variant(variant_id))
}
#[tauri::command]
fn purchase_multi(state: State<AppState>, lines: Vec<PurchaseLine>, pay_later: bool,
                  supplier_name: Option<String>, note: Option<String>,
                  idempotency_key: Option<String>) -> Result<i64, String> {
    err(&state, "purchase_multi", state.0.lock().unwrap().purchase_multi(
        &lines, pay_later, supplier_name.as_deref(), note.as_deref(),
        idempotency_key.as_deref()))
}
#[tauri::command]
fn list_transactions(state: State<AppState>, kind: Option<String>)
    -> Result<Vec<TxSummary>, String> {
    err(&state, "list_transactions", state.0.lock().unwrap().list_transactions(kind.as_deref()))
}
#[tauri::command]
fn get_transaction(state: State<AppState>, id: i64) -> Result<TxDetail, String> {
    err(&state, "get_transaction", state.0.lock().unwrap().get_transaction(id))
}
#[tauri::command]
fn opname(state: State<AppState>, item_id: i64, physical_milli: i64, reason: String,
          idempotency_key: Option<String>) -> Result<i64, String> {
    err(&state, "opname", state.0.lock().unwrap().opname_with_key(
        item_id, physical_milli, &reason, idempotency_key.as_deref()))
}
#[tauri::command]
fn item_history(state: State<AppState>, item_id: i64) -> Result<Vec<StockMove>, String> {
    err(&state, "item_history", state.0.lock().unwrap().item_history(item_id))
}
#[tauri::command]
fn shopping_list(state: State<AppState>) -> Result<Vec<Item>, String> {
    err(&state, "shopping_list", state.0.lock().unwrap().shopping_list())
}
#[tauri::command]
fn reset_all_data(state: State<AppState>) -> Result<(), String> {
    err(&state, "reset_all_data", state.0.lock().unwrap().reset_all_data())
}
#[tauri::command]
fn void_transaction(state: State<AppState>, transaction_id: i64, reason: String)
    -> Result<i64, String> {
    err(&state, "void_transaction", state.0.lock().unwrap().void(transaction_id, &reason))
}
#[tauri::command]
fn get_setting(state: State<AppState>, key: String) -> Result<Option<String>, String> {
    err(&state, "get_setting", state.0.lock().unwrap().get_setting(&key))
}
#[tauri::command]
fn set_setting(state: State<AppState>, key: String, value: String) -> Result<(), String> {
    err(&state, "set_setting", state.0.lock().unwrap().set_setting(&key, &value))
}

/* ---------------- S4: resep + produksi ---------------- */

#[tauri::command]
fn set_recipe(state: State<AppState>, menu_item_id: i64, yield_milli: i64,
              lines: Vec<RecipeLineInput>) -> Result<(), String> {
    err(&state, "set_recipe", state.0.lock().unwrap().set_recipe(menu_item_id, yield_milli, &lines))
}
#[tauri::command]
fn get_recipe(state: State<AppState>, menu_item_id: i64) -> Result<Option<Recipe>, String> {
    err(&state, "get_recipe", state.0.lock().unwrap().get_recipe(menu_item_id))
}
#[tauri::command]
fn list_recipes(state: State<AppState>) -> Result<Vec<Recipe>, String> {
    err(&state, "list_recipes", state.0.lock().unwrap().list_recipes())
}
#[tauri::command]
fn produce(state: State<AppState>, menu_item_id: i64, output_qty_milli: i64,
           note: Option<String>, idempotency_key: Option<String>)
    -> Result<ProductionResult, String> {
    err(&state, "produce", state.0.lock().unwrap().produce(
        menu_item_id, output_qty_milli, note.as_deref(), idempotency_key.as_deref()))
}
#[tauri::command]
fn list_productions(state: State<AppState>) -> Result<Vec<ProductionSummary>, String> {
    err(&state, "list_productions", state.0.lock().unwrap().list_productions())
}
#[tauri::command]
fn get_production(state: State<AppState>, transaction_id: i64)
    -> Result<ProductionDetail, String> {
    err(&state, "get_production", state.0.lock().unwrap().get_production(transaction_id))
}
#[tauri::command]
fn void_production(state: State<AppState>, transaction_id: i64, reason: String)
    -> Result<i64, String> {
    err(&state, "void_production", state.0.lock().unwrap().void_production(transaction_id, &reason))
}

/* ---------------- S5: paket, pelanggan, supplier ---------------- */

#[tauri::command]
fn save_package(state: State<AppState>, id: Option<i64>, name: String,
                price_rupiah: i64, components: Vec<PackageComponentInput>)
    -> Result<i64, String> {
    err(&state, "save_package", state.0.lock().unwrap().save_package(id, &name, price_rupiah, &components))
}
#[tauri::command]
fn list_packages(state: State<AppState>, include_inactive: bool)
    -> Result<Vec<Package>, String> {
    err(&state, "list_packages", state.0.lock().unwrap().list_packages(include_inactive))
}
#[tauri::command]
fn set_package_active(state: State<AppState>, id: i64, active: bool) -> Result<(), String> {
    err(&state, "set_package_active", state.0.lock().unwrap().set_package_active(id, active))
}
#[tauri::command]
fn list_customers(state: State<AppState>) -> Result<Vec<Customer>, String> {
    err(&state, "list_customers", state.0.lock().unwrap().list_customers())
}
#[tauri::command]
fn save_customer(state: State<AppState>, id: Option<i64>, name: String,
                 whatsapp: Option<String>, bon_limit_rupiah: i64) -> Result<i64, String> {
    err(&state, "save_customer", state.0.lock().unwrap().save_customer(
        id, &name, whatsapp.as_deref(), bon_limit_rupiah))
}
#[tauri::command]
fn list_suppliers(state: State<AppState>) -> Result<Vec<Supplier>, String> {
    err(&state, "list_suppliers", state.0.lock().unwrap().list_suppliers())
}
#[tauri::command]
fn save_supplier(state: State<AppState>, id: Option<i64>, name: String,
                 whatsapp: Option<String>) -> Result<i64, String> {
    err(&state, "save_supplier", state.0.lock().unwrap().save_supplier(id, &name, whatsapp.as_deref()))
}

/* ---------------- S5: kasir ---------------- */

#[tauri::command]
fn checkout(state: State<AppState>, input: SaleInput) -> Result<SaleResult, String> {
    err(&state, "checkout", state.0.lock().unwrap().checkout(&input))
}
#[tauri::command]
fn record_sale(state: State<AppState>, lines: Vec<SaleLine>, payments: Vec<Payment>,
               customer_id: Option<i64>, idempotency_key: Option<String>)
    -> Result<i64, String> {
    err(&state, "record_sale", state.0.lock().unwrap().sale(&lines, &payments, customer_id, idempotency_key.as_deref()))
}
#[tauri::command]
fn hold_order(state: State<AppState>, name: String, payload_json: String,
              total_rupiah: i64, idempotency_key: Option<String>) -> Result<i64, String> {
    err(&state, "hold_order", state.0.lock().unwrap().hold_order(
        &name, &payload_json, total_rupiah, idempotency_key.as_deref()))
}
#[tauri::command]
fn update_held_order(state: State<AppState>, id: i64, name: String,
                     payload_json: String, total_rupiah: i64) -> Result<(), String> {
    err(&state, "update_held_order", state.0.lock().unwrap().update_held_order(id, &name, &payload_json, total_rupiah))
}
#[tauri::command]
fn list_held_orders(state: State<AppState>) -> Result<Vec<HeldOrder>, String> {
    err(&state, "list_held_orders", state.0.lock().unwrap().list_held_orders())
}
#[tauri::command]
fn get_held_order(state: State<AppState>, id: i64) -> Result<HeldOrder, String> {
    err(&state, "get_held_order", state.0.lock().unwrap().get_held_order(id))
}
#[tauri::command]
fn delete_held_order(state: State<AppState>, id: i64) -> Result<(), String> {
    err(&state, "delete_held_order", state.0.lock().unwrap().delete_held_order(id))
}
#[tauri::command]
fn save_cart_draft(state: State<AppState>, payload_json: String) -> Result<(), String> {
    err(&state, "save_cart_draft", state.0.lock().unwrap().save_cart_draft(&payload_json))
}
#[tauri::command]
fn get_cart_draft(state: State<AppState>) -> Result<Option<String>, String> {
    err(&state, "get_cart_draft", state.0.lock().unwrap().get_cart_draft())
}
#[tauri::command]
fn clear_cart_draft(state: State<AppState>) -> Result<(), String> {
    err(&state, "clear_cart_draft", state.0.lock().unwrap().clear_cart_draft())
}
#[tauri::command]
fn create_dp(state: State<AppState>, input: CreateDpInput) -> Result<DpOrder, String> {
    err(&state, "create_dp", state.0.lock().unwrap().create_dp(&input))
}
#[tauri::command]
fn get_dp(state: State<AppState>, id: i64) -> Result<DpOrder, String> {
    err(&state, "get_dp", state.0.lock().unwrap().get_dp(id))
}
#[tauri::command]
fn list_dps(state: State<AppState>, include_settled: bool) -> Result<Vec<DpOrder>, String> {
    err(&state, "list_dps", state.0.lock().unwrap().list_dps(include_settled))
}
#[tauri::command]
fn pay_dp(state: State<AppState>, dp_id: i64, amount_rupiah: i64, method: String,
          idempotency_key: Option<String>) -> Result<DpOrder, String> {
    err(&state, "pay_dp", state.0.lock().unwrap().pay_dp(
        dp_id, amount_rupiah, &method, idempotency_key.as_deref()))
}
#[tauri::command]
fn settle_dp(state: State<AppState>, dp_id: i64, input: SaleInput)
    -> Result<SaleResult, String> {
    err(&state, "settle_dp", state.0.lock().unwrap().settle_dp(dp_id, &input))
}
#[tauri::command]
fn retur_sale(state: State<AppState>, sale_transaction_id: i64,
              lines: Vec<ReturLineInput>, reason: String, refund_method: String,
              idempotency_key: Option<String>) -> Result<ReturResult, String> {
    err(&state, "retur_sale", state.0.lock().unwrap().retur_sale(
        sale_transaction_id, &lines, &reason, &refund_method,
        idempotency_key.as_deref()))
}

/* ---------------- S6: kas, tutup kas, piutang/hutang ---------------- */

#[tauri::command]
fn record_cash(state: State<AppState>, kind: String, amount_rupiah: i64,
               category_name: Option<String>, note: Option<String>,
               idempotency_key: Option<String>) -> Result<i64, String> {
    err(&state, "record_cash", state.0.lock().unwrap().record_cash(
        &kind, amount_rupiah, category_name.as_deref(), note.as_deref(),
        idempotency_key.as_deref()))
}
#[tauri::command]
fn record_expense(state: State<AppState>, amount: i64, idempotency_key: Option<String>)
    -> Result<i64, String> {
    err(&state, "record_expense", state.0.lock().unwrap().expense(amount, idempotency_key.as_deref()))
}
#[tauri::command]
fn record_income(state: State<AppState>, amount: i64, idempotency_key: Option<String>)
    -> Result<i64, String> {
    err(&state, "record_income", state.0.lock().unwrap().income(amount, idempotency_key.as_deref()))
}
#[tauri::command]
fn list_categories(state: State<AppState>) -> Result<Vec<CashCategory>, String> {
    err(&state, "list_categories", state.0.lock().unwrap().list_categories())
}
#[tauri::command]
fn add_category(state: State<AppState>, name: String) -> Result<i64, String> {
    err(&state, "add_category", state.0.lock().unwrap().add_category(&name))
}
#[tauri::command]
fn cash_ledger_list(state: State<AppState>, limit: i64) -> Result<Vec<CashEntry>, String> {
    err(&state, "cash_ledger_list", state.0.lock().unwrap().cash_ledger_list(limit))
}
#[tauri::command]
fn close_cash(state: State<AppState>, closing_date: String, physical_rupiah: i64,
              note: String, idempotency_key: Option<String>)
    -> Result<CashClosing, String> {
    err(&state, "close_cash", state.0.lock().unwrap().close_cash_full(
        &closing_date, physical_rupiah, &note, idempotency_key.as_deref()))
}
#[tauri::command]
fn list_cash_closings(state: State<AppState>) -> Result<Vec<CashClosing>, String> {
    err(&state, "list_cash_closings", state.0.lock().unwrap().list_cash_closings())
}
#[tauri::command]
fn list_receivables(state: State<AppState>, include_paid: bool)
    -> Result<Vec<Receivable>, String> {
    err(&state, "list_receivables", state.0.lock().unwrap().list_receivables(include_paid))
}
#[tauri::command]
fn list_payables(state: State<AppState>, include_paid: bool)
    -> Result<Vec<Payable>, String> {
    err(&state, "list_payables", state.0.lock().unwrap().list_payables(include_paid))
}
#[tauri::command]
fn pay_receivable(state: State<AppState>, receivable_id: i64, amount_rupiah: i64,
                  method: String, idempotency_key: Option<String>)
    -> Result<PaymentResult, String> {
    err(&state, "pay_receivable", state.0.lock().unwrap().pay_receivable_full(
        receivable_id, amount_rupiah, &method, idempotency_key.as_deref()))
}
#[tauri::command]
fn pay_customer_bon(state: State<AppState>, customer_id: i64, amount_rupiah: i64,
                    method: String, idempotency_key: Option<String>)
    -> Result<PaymentResult, String> {
    err(&state, "pay_customer_bon", state.0.lock().unwrap().pay_customer_bon(
        customer_id, amount_rupiah, &method, idempotency_key.as_deref()))
}
#[tauri::command]
fn pay_payable(state: State<AppState>, payable_id: i64, amount_rupiah: i64,
               method: String, idempotency_key: Option<String>)
    -> Result<PaymentResult, String> {
    err(&state, "pay_payable", state.0.lock().unwrap().pay_payable_full(
        payable_id, amount_rupiah, &method, idempotency_key.as_deref()))
}
#[tauri::command]
fn pay_supplier_hutang(state: State<AppState>, supplier_id: i64, amount_rupiah: i64,
                       method: String, idempotency_key: Option<String>)
    -> Result<PaymentResult, String> {
    err(&state, "pay_supplier_hutang", state.0.lock().unwrap().pay_supplier_hutang(
        supplier_id, amount_rupiah, &method, idempotency_key.as_deref()))
}


/* ---------------- S7: laporan + export CSV ---------------- */

#[tauri::command]
fn get_report(state: State<AppState>, start_date: String, end_date: String)
    -> Result<Report, String> {
    err(&state, "get_report", state.0.lock().unwrap().report(&start_date, &end_date))
}
#[tauri::command]
fn get_report_drilldown(state: State<AppState>, component: String,
                        start_date: String, end_date: String)
    -> Result<Vec<ReportTx>, String> {
    err(&state, "get_report_drilldown", state.0.lock().unwrap().report_drilldown(&component, &start_date, &end_date))
}
#[tauri::command]
fn export_csv(state: State<AppState>, kind: String, start_date: String,
              end_date: String) -> Result<TextFile, String> {
    err(&state, "export_csv", state.0.lock().unwrap().export_csv(&kind, &start_date, &end_date))
}

/* ---------------- S8: PIN + pemulihan ---------------- */

#[tauri::command]
fn auth_status(state: State<AppState>) -> Result<AuthStatus, String> {
    err(&state, "auth_status", state.0.lock().unwrap().auth_status())
}
#[tauri::command]
fn set_pin(state: State<AppState>, pin: String, confirm_pin: String)
    -> Result<PinSetupResult, String> {
    err(&state, "set_pin", state.0.lock().unwrap().set_pin(&pin, &confirm_pin))
}
#[tauri::command]
fn verify_pin(state: State<AppState>, pin: String)
    -> Result<PinVerifyResult, String> {
    err(&state, "verify_pin", state.0.lock().unwrap().verify_pin(&pin))
}
#[tauri::command]
fn change_pin(state: State<AppState>, old_pin: String, new_pin: String,
              confirm_pin: String) -> Result<(), String> {
    err(&state, "change_pin", state.0.lock().unwrap().change_pin(&old_pin, &new_pin, &confirm_pin))
}
#[tauri::command]
fn regenerate_recovery_code(state: State<AppState>, pin: String)
    -> Result<PinSetupResult, String> {
    err(&state, "regenerate_recovery_code", state.0.lock().unwrap().regenerate_recovery_code(&pin))
}
#[tauri::command]
fn reset_pin_with_recovery_code(state: State<AppState>, code: String,
                                new_pin: String, confirm_pin: String)
    -> Result<PinSetupResult, String> {
    err(&state, "reset_pin_with_recovery_code", state.0.lock().unwrap()
        .reset_pin_with_recovery_code(&code, &new_pin, &confirm_pin))
}
#[tauri::command]
fn set_auto_lock_minutes(state: State<AppState>, minutes: i64)
    -> Result<(), String> {
    err(&state, "set_auto_lock_minutes", state.0.lock().unwrap().set_auto_lock_minutes(minutes))
}
#[tauri::command]
fn set_fingerprint_enabled(state: State<AppState>, enabled: bool)
    -> Result<(), String> {
    err(&state, "set_fingerprint_enabled", state.0.lock().unwrap().set_fingerprint_enabled(enabled))
}
#[tauri::command]
fn set_recovery_help_enabled(state: State<AppState>, enabled: bool)
    -> Result<(), String> {
    err(&state, "set_recovery_help_enabled", state.0.lock().unwrap().set_recovery_help_enabled(enabled))
}
#[tauri::command]
fn create_recovery_request(state: State<AppState>) -> Result<TextFile, String> {
    err(&state, "create_recovery_request", state.0.lock().unwrap().create_recovery_request())
}
#[tauri::command]
fn reset_pin_with_reset_token(state: State<AppState>, token_content: String,
                              new_pin: String, confirm_pin: String)
    -> Result<PinSetupResult, String> {
    err(&state, "reset_pin_with_reset_token", state.0.lock().unwrap()
        .reset_pin_with_reset_token(&token_content, &new_pin, &confirm_pin))
}

/* ---------------- S8: backup terenkripsi ---------------- */

#[derive(Serialize)]
struct BackupExport {
    filename: String,
    /// Isi file .usahaku base64 untuk share/download frontend.
    base64: String,
    size_bytes: i64,
    /// Path salinan di folder data aplikasi.
    saved_path: String,
}

#[tauri::command]
fn export_backup(state: State<AppState>, pin: String)
    -> Result<BackupExport, String> {
    let bytes = err(&state, "export_backup", state.0.lock().unwrap().export_backup(&pin))?;
    let filename = format!("usahaku-backup-{}.usahaku",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs()).unwrap_or(0));
    let dir = state.1.join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(&filename);
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(BackupExport {
        filename, base64: B64.encode(&bytes),
        size_bytes: bytes.len() as i64,
        saved_path: path.to_string_lossy().into_owned(),
    })
}
fn decode_base64(s: &str) -> Result<Vec<u8>, String> {
    B64.decode(s.trim()).map_err(|_| "data base64 tidak valid".to_string())
}
#[tauri::command]
fn test_restore_backup(state: State<AppState>, base64: String, pin: String)
    -> Result<RestoreInfo, String> {
    let bytes = decode_base64(&base64)?;
    err(&state, "test_restore_backup", state.0.lock().unwrap().test_restore_backup(&bytes, &pin))
}
#[tauri::command]
fn restore_backup(state: State<AppState>, base64: String, pin: String)
    -> Result<RestoreInfo, String> {
    let bytes = decode_base64(&base64)?;
    err(&state, "restore_backup", state.0.lock().unwrap().restore_backup(&bytes, &pin))
}
#[tauri::command]
fn backup_status(state: State<AppState>) -> Result<BackupStatus, String> {
    err(&state, "backup_status", state.0.lock().unwrap().backup_status())
}
#[tauri::command]
fn set_backup_reminder_days(state: State<AppState>, days: i64)
    -> Result<(), String> {
    err(&state, "set_backup_reminder_days", state.0.lock().unwrap().set_backup_reminder_days(days))
}
#[tauri::command]
fn mark_backup_restore_tested(state: State<AppState>, backup_id: i64)
    -> Result<(), String> {
    err(&state, "mark_backup_restore_tested", state.0.lock().unwrap().mark_backup_restore_tested(backup_id))
}

/* ---------------- S9: QRIS ---------------- */

#[tauri::command]
fn parse_qris(payload: String) -> Result<QrisInfo, String> {
    err_plain(usahaku_core::parse_qris(&payload))
}
#[tauri::command]
fn save_qris_static(state: State<AppState>, payload: String)
    -> Result<QrisInfo, String> {
    err(&state, "save_qris_static", state.0.lock().unwrap().save_qris_static(&payload))
}
#[tauri::command]
fn get_qris_settings(state: State<AppState>) -> Result<QrisSettings, String> {
    err(&state, "get_qris_settings", state.0.lock().unwrap().qris_settings())
}
#[tauri::command]
fn set_qris_enabled(state: State<AppState>, enabled: bool) -> Result<(), String> {
    err(&state, "set_qris_enabled", state.0.lock().unwrap().set_qris_enabled(enabled))
}
#[tauri::command]
fn generate_qris_dynamic(state: State<AppState>, amount_rupiah: i64)
    -> Result<QrisDynamic, String> {
    err(&state, "generate_qris_dynamic", state.0.lock().unwrap().generate_qris_dynamic(amount_rupiah))
}

/* ---------------- S9: logo + antrean cetak ---------------- */

#[tauri::command]
fn set_store_logo(state: State<AppState>, width: i64, height: i64,
                  gray_base64: String) -> Result<(), String> {
    err(&state, "set_store_logo", state.0.lock().unwrap().set_store_logo(width, height, &gray_base64))
}
#[tauri::command]
fn get_store_logo(state: State<AppState>) -> Result<Option<StoreLogo>, String> {
    err(&state, "get_store_logo", state.0.lock().unwrap().get_store_logo())
}
#[tauri::command]
fn clear_store_logo(state: State<AppState>) -> Result<(), String> {
    err(&state, "clear_store_logo", state.0.lock().unwrap().clear_store_logo())
}
#[tauri::command]
fn set_logo_toggle(state: State<AppState>, enabled: bool) -> Result<(), String> {
    err(&state, "set_logo_toggle", state.0.lock().unwrap().set_logo_toggle(enabled))
}
#[tauri::command]
fn enqueue_print(state: State<AppState>, transaction_id: i64,
                 paper_width_mm: i64) -> Result<PrintJob, String> {
    err(&state, "enqueue_print", state.0.lock().unwrap().enqueue_print(transaction_id, paper_width_mm))
}
#[tauri::command]
fn enqueue_test_print(state: State<AppState>, paper_width_mm: i64)
    -> Result<PrintJob, String> {
    err(&state, "enqueue_test_print", state.0.lock().unwrap().enqueue_test_print(paper_width_mm))
}
#[tauri::command]
fn list_print_queue(state: State<AppState>, status: Option<String>)
    -> Result<Vec<PrintJob>, String> {
    err(&state, "list_print_queue", state.0.lock().unwrap().list_print_queue(status.as_deref()))
}

#[derive(Serialize)]
struct PrintJobDetail {
    job: PrintJob,
    /// Bytes ESC/POS base64 untuk bridge Bluetooth frontend/native.
    escpos_base64: String,
}

#[tauri::command]
fn get_print_job(state: State<AppState>, id: i64)
    -> Result<PrintJobDetail, String> {
    let db = state.0.lock().unwrap();
    let job = err(&state, "get_print_job", db.get_print_job(id))?;
    let escpos = err(&state, "get_print_job", db.print_job_escpos(id))?;
    Ok(PrintJobDetail { job, escpos_base64: B64.encode(escpos) })
}
#[tauri::command]
fn mark_print_printed(state: State<AppState>, id: i64)
    -> Result<PrintJob, String> {
    err(&state, "mark_print_printed", state.0.lock().unwrap().mark_print_printed(id))
}
#[tauri::command]
fn mark_print_failed(state: State<AppState>, id: i64, error: String)
    -> Result<PrintJob, String> {
    err(&state, "mark_print_failed", state.0.lock().unwrap().mark_print_failed(id, &error))
}
#[tauri::command]
fn retry_print(state: State<AppState>, id: i64) -> Result<PrintJob, String> {
    err(&state, "retry_print", state.0.lock().unwrap().retry_print(id))
}

/* ---------------- S10: alias, barcode, foto struk, dobel ---------------- */

#[tauri::command]
fn match_item_by_name(state: State<AppState>, query: String,
                      supplier_name: Option<String>)
    -> Result<Option<AliasMatch>, String> {
    err(&state, "match_item_by_name", state.0.lock().unwrap()
        .match_item_by_name(&query, supplier_name.as_deref()))
}
#[tauri::command]
fn suggest_item_matches(state: State<AppState>, query: String,
                        supplier_name: Option<String>, limit: i64)
    -> Result<Vec<AliasMatch>, String> {
    err(&state, "suggest_item_matches", state.0.lock().unwrap()
        .suggest_item_matches(&query, supplier_name.as_deref(), limit))
}
#[tauri::command]
fn link_item_alias(state: State<AppState>, item_id: i64, alias: String,
                   supplier_name: Option<String>)
    -> Result<ItemAlias, String> {
    err(&state, "link_item_alias", state.0.lock().unwrap()
        .link_item_alias(item_id, &alias, supplier_name.as_deref()))
}
#[tauri::command]
fn list_item_aliases(state: State<AppState>, item_id: Option<i64>)
    -> Result<Vec<ItemAlias>, String> {
    err(&state, "list_item_aliases", state.0.lock().unwrap()
        .list_item_aliases(item_id))
}
#[tauri::command]
fn delete_item_alias(state: State<AppState>, alias_id: i64)
    -> Result<(), String> {
    err(&state, "delete_item_alias", state.0.lock().unwrap()
        .delete_item_alias(alias_id))
}
#[tauri::command]
fn link_barcode(state: State<AppState>, item_id: i64, barcode: String)
    -> Result<Item, String> {
    err(&state, "link_barcode", state.0.lock().unwrap()
        .link_barcode(item_id, &barcode))
}
#[tauri::command]
fn unlink_barcode(state: State<AppState>, item_id: i64) -> Result<(), String> {
    err(&state, "unlink_barcode", state.0.lock().unwrap()
        .unlink_barcode(item_id))
}
#[tauri::command]
fn save_receipt_photo(state: State<AppState>, photo_base64: String,
                      transaction_id: Option<i64>,
                      supplier_name: Option<String>,
                      receipt_date: Option<String>,
                      total_rupiah: Option<i64>)
    -> Result<ReceiptPhoto, String> {
    err(&state, "save_receipt_photo", state.0.lock().unwrap()
        .save_receipt_photo(&photo_base64, transaction_id,
            supplier_name.as_deref(), receipt_date.as_deref(), total_rupiah))
}
#[tauri::command]
fn get_receipt_photo(state: State<AppState>, photo_id: i64)
    -> Result<ReceiptPhoto, String> {
    err(&state, "get_receipt_photo", state.0.lock().unwrap()
        .get_receipt_photo(photo_id))
}
#[tauri::command]
fn get_transaction_photo(state: State<AppState>, transaction_id: i64)
    -> Result<Option<ReceiptPhoto>, String> {
    err(&state, "get_transaction_photo", state.0.lock().unwrap()
        .get_transaction_photo(transaction_id))
}
#[tauri::command]
fn list_receipt_photos(state: State<AppState>, limit: i64)
    -> Result<Vec<ReceiptPhoto>, String> {
    err(&state, "list_receipt_photos", state.0.lock().unwrap()
        .list_receipt_photos(limit))
}
#[tauri::command]
fn delete_receipt_photo(state: State<AppState>, photo_id: i64)
    -> Result<CleanupResult, String> {
    err(&state, "delete_receipt_photo", state.0.lock().unwrap()
        .delete_receipt_photo(photo_id))
}
#[tauri::command]
fn photo_storage_stats(state: State<AppState>)
    -> Result<PhotoStorageStats, String> {
    err(&state, "photo_storage_stats", state.0.lock().unwrap()
        .photo_storage_stats())
}
#[tauri::command]
fn cleanup_old_photos(state: State<AppState>, older_than_days: i64)
    -> Result<CleanupResult, String> {
    err(&state, "cleanup_old_photos", state.0.lock().unwrap()
        .cleanup_old_photos(older_than_days))
}
#[tauri::command]
fn check_receipt_duplicate(state: State<AppState>, input: DuplicateCheckInput)
    -> Result<DuplicateCheck, String> {
    err(&state, "check_receipt_duplicate", state.0.lock().unwrap()
        .check_receipt_duplicate(&input))
}
#[tauri::command]
fn save_receipt_purchase(state: State<AppState>, input: ReceiptPurchaseInput)
    -> Result<ReceiptPurchaseResult, String> {
    err(&state, "save_receipt_purchase", state.0.lock().unwrap()
        .save_receipt_purchase(&input))
}

/* ---------------- S11: template + import CSV ---------------- */

#[tauri::command]
fn list_templates(state: State<AppState>)
    -> Result<Vec<BusinessTemplate>, String> {
    err(&state, "list_templates", state.0.lock().unwrap().list_templates())
}
#[tauri::command]
fn apply_template(state: State<AppState>, template_id: String)
    -> Result<ApplyTemplateResult, String> {
    err(&state, "apply_template", state.0.lock().unwrap()
        .apply_template(&template_id))
}
#[tauri::command]
fn preview_import_csv(state: State<AppState>, csv: String)
    -> Result<CsvImportPreview, String> {
    err(&state, "preview_import_csv", state.0.lock().unwrap()
        .preview_import_csv(&csv))
}
#[tauri::command]
fn import_csv(state: State<AppState>, csv: String)
    -> Result<CsvImportResult, String> {
    err(&state, "import_csv", state.0.lock().unwrap().import_csv(&csv))
}
#[tauri::command]
fn csv_import_example() -> TextFile {
    usahaku_core::csv_import_example()
}

/* ---------------- S11: saran harga / margin ---------------- */

#[tauri::command]
fn price_suggestions(state: State<AppState>)
    -> Result<Vec<PriceSuggestion>, String> {
    err(&state, "price_suggestions", state.0.lock().unwrap()
        .price_suggestions())
}
#[tauri::command]
fn get_target_margin_bp(state: State<AppState>) -> Result<i64, String> {
    err(&state, "get_target_margin_bp", state.0.lock().unwrap()
        .target_margin_bp())
}
#[tauri::command]
fn set_target_margin_bp(state: State<AppState>, bp: i64)
    -> Result<(), String> {
    err(&state, "set_target_margin_bp", state.0.lock().unwrap()
        .set_target_margin_bp(bp))
}
#[tauri::command]
fn snooze_margin(state: State<AppState>, item_id: i64, days: Option<i64>)
    -> Result<(), String> {
    err(&state, "snooze_margin", state.0.lock().unwrap()
        .snooze_margin(item_id, days))
}
#[tauri::command]
fn dismiss_margin(state: State<AppState>, item_id: i64) -> Result<(), String> {
    err(&state, "dismiss_margin", state.0.lock().unwrap()
        .dismiss_margin(item_id))
}
#[tauri::command]
fn clear_margin_snooze(state: State<AppState>, item_id: i64)
    -> Result<(), String> {
    err(&state, "clear_margin_snooze", state.0.lock().unwrap()
        .clear_margin_snooze(item_id))
}

/* ---------------- S11: daftar belanja + rencana produksi ---------------- */

#[tauri::command]
fn set_production_plan(state: State<AppState>,
                       lines: Vec<ProductionPlanInput>)
    -> Result<Vec<ProductionPlanLine>, String> {
    err(&state, "set_production_plan", state.0.lock().unwrap()
        .set_production_plan(&lines))
}
#[tauri::command]
fn get_production_plan(state: State<AppState>)
    -> Result<Vec<ProductionPlanLine>, String> {
    err(&state, "get_production_plan", state.0.lock().unwrap()
        .get_production_plan())
}
#[tauri::command]
fn shopping_suggestions(state: State<AppState>,
                        plan: Option<Vec<ProductionPlanInput>>)
    -> Result<ShoppingSuggestions, String> {
    err(&state, "shopping_suggestions", state.0.lock().unwrap()
        .shopping_suggestions(plan.as_deref()))
}
#[tauri::command]
fn set_shopping_checked(state: State<AppState>, item_id: i64, checked: bool)
    -> Result<(), String> {
    err(&state, "set_shopping_checked", state.0.lock().unwrap()
        .set_shopping_checked(item_id, checked))
}
#[tauri::command]
fn clear_shopping_checks(state: State<AppState>) -> Result<(), String> {
    err(&state, "clear_shopping_checks", state.0.lock().unwrap()
        .clear_shopping_checks())
}
#[tauri::command]
fn shopping_list_text(state: State<AppState>,
                      plan: Option<Vec<ProductionPlanInput>>)
    -> Result<TextFile, String> {
    err(&state, "shopping_list_text", state.0.lock().unwrap()
        .shopping_list_text(plan.as_deref()))
}

/* ---------------- S11: notifikasi lokal ---------------- */

#[tauri::command]
fn generate_notifications(state: State<AppState>)
    -> Result<NotificationList, String> {
    err(&state, "generate_notifications", state.0.lock().unwrap()
        .generate_notifications())
}
#[tauri::command]
fn list_notifications(state: State<AppState>, limit: i64)
    -> Result<NotificationList, String> {
    err(&state, "list_notifications", state.0.lock().unwrap()
        .list_notifications(limit))
}
#[tauri::command]
fn notification_unread_count(state: State<AppState>) -> Result<i64, String> {
    err(&state, "notification_unread_count", state.0.lock().unwrap()
        .notification_unread_count())
}
#[tauri::command]
fn mark_notification_read(state: State<AppState>, id: i64)
    -> Result<i64, String> {
    err(&state, "mark_notification_read", state.0.lock().unwrap()
        .mark_notification_read(id))
}
#[tauri::command]
fn mark_all_notifications_read(state: State<AppState>) -> Result<i64, String> {
    err(&state, "mark_all_notifications_read", state.0.lock().unwrap()
        .mark_all_notifications_read())
}

/* ---------------- S11: penyimpanan + diagnostik ---------------- */

#[tauri::command]
fn storage_stats(state: State<AppState>) -> Result<StorageStats, String> {
    err(&state, "storage_stats", state.0.lock().unwrap().storage_stats())
}
#[tauri::command]
fn diagnostics_info(state: State<AppState>)
    -> Result<DiagnosticsInfo, String> {
    flush_diag(&state);
    err(&state, "diagnostics_info", state.0.lock().unwrap()
        .diagnostics_info())
}
#[tauri::command]
fn list_diagnostic_logs(state: State<AppState>, limit: i64)
    -> Result<Vec<DiagnosticLog>, String> {
    flush_diag(&state);
    err(&state, "list_diagnostic_logs", state.0.lock().unwrap()
        .list_diagnostic_logs(limit))
}
#[tauri::command]
fn export_diagnostic_log(state: State<AppState>) -> Result<TextFile, String> {
    flush_diag(&state);
    err(&state, "export_diagnostic_log", state.0.lock().unwrap()
        .export_diagnostic_log())
}
#[tauri::command]
fn log_diagnostic(state: State<AppState>, source: String, message: String)
    -> Result<DiagnosticLog, String> {
    err(&state, "log_diagnostic", state.0.lock().unwrap()
        .log_diagnostic(&source, &message))
}
#[tauri::command]
fn clear_diagnostic_logs(state: State<AppState>) -> Result<(), String> {
    flush_diag(&state);
    err(&state, "clear_diagnostic_logs", state.0.lock().unwrap()
        .clear_diagnostic_logs())
}

/* ---------------- S11: batas bon + pengingat WA ---------------- */

#[tauri::command]
fn get_bon_limit_mode(state: State<AppState>) -> Result<String, String> {
    err(&state, "get_bon_limit_mode", state.0.lock().unwrap()
        .bon_limit_mode())
}
#[tauri::command]
fn set_bon_limit_mode(state: State<AppState>, mode: String)
    -> Result<(), String> {
    err(&state, "set_bon_limit_mode", state.0.lock().unwrap()
        .set_bon_limit_mode(&mode))
}
#[tauri::command]
fn bon_reminder(state: State<AppState>, customer_id: i64)
    -> Result<BonReminder, String> {
    err(&state, "bon_reminder", state.0.lock().unwrap()
        .bon_reminder(customer_id))
}


#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Worker B: plugin resmi sidik jari (biometric) + pembuka URL
        // eksternal (opener, untuk wa.me). Izinnya di capabilities/default.json.
        .plugin(tauri_plugin_biometric::init())
        .plugin(tauri_plugin_opener::init())
        // Worker A: plugin lokal printer Bluetooth ESC/POS + kecerahan
        // QRIS (plugins/tauri-plugin-printer). Dependensi path +
        // izin "printer:default" dipasang idempoten di CI oleh
        // scripts/patch-android-printer-plugin.py.
        .plugin(tauri_plugin_printer::init())
        .setup(|app| {
            let dir = app.path().app_data_dir().expect("app data dir");
            std::fs::create_dir_all(&dir).ok();
            let db = Db::open(dir.join("usahaku.db").to_str().unwrap())
                .expect("open UsahaKu database");
            app.manage(AppState(Mutex::new(db), dir, Mutex::new(Vec::new())));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_dashboard, get_profile, set_profile, list_items, create_item_full,
            create_item_ext, update_item, update_item_pricing, find_item_by_barcode,
            set_item_active, add_item_unit, add_variant, update_variant, delete_variant,
            purchase_multi, list_transactions, get_transaction, opname, item_history,
            shopping_list, reset_all_data, void_transaction, get_setting, set_setting,
            set_recipe, get_recipe, list_recipes, produce, list_productions,
            get_production, void_production,
            save_package, list_packages, set_package_active,
            list_customers, save_customer, list_suppliers, save_supplier,
            checkout, record_sale, hold_order, update_held_order, list_held_orders,
            get_held_order, delete_held_order, save_cart_draft, get_cart_draft,
            clear_cart_draft, create_dp, get_dp, list_dps, pay_dp, settle_dp, retur_sale,
            record_cash, record_expense, record_income, list_categories, add_category,
            cash_ledger_list, close_cash, list_cash_closings,
            list_receivables, list_payables, pay_receivable, pay_customer_bon,
            pay_payable, pay_supplier_hutang,
            get_report, get_report_drilldown, export_csv,
            auth_status, set_pin, verify_pin, change_pin,
            regenerate_recovery_code, reset_pin_with_recovery_code,
            set_auto_lock_minutes, set_fingerprint_enabled,
            set_recovery_help_enabled, create_recovery_request,
            reset_pin_with_reset_token,
            export_backup, test_restore_backup, restore_backup, backup_status,
            set_backup_reminder_days, mark_backup_restore_tested,
            parse_qris, save_qris_static, get_qris_settings, set_qris_enabled,
            generate_qris_dynamic,
            set_store_logo, get_store_logo, clear_store_logo, set_logo_toggle,
            enqueue_print, enqueue_test_print, list_print_queue, get_print_job,
            mark_print_printed, mark_print_failed, retry_print,
            match_item_by_name, suggest_item_matches, link_item_alias,
            list_item_aliases, delete_item_alias, link_barcode, unlink_barcode,
            save_receipt_photo, get_receipt_photo, get_transaction_photo,
            list_receipt_photos, delete_receipt_photo, photo_storage_stats,
            cleanup_old_photos, check_receipt_duplicate, save_receipt_purchase,
            list_templates, apply_template, preview_import_csv, import_csv,
            csv_import_example,
            price_suggestions, get_target_margin_bp, set_target_margin_bp,
            snooze_margin, dismiss_margin, clear_margin_snooze,
            set_production_plan, get_production_plan, shopping_suggestions,
            set_shopping_checked, clear_shopping_checks, shopping_list_text,
            generate_notifications, list_notifications,
            notification_unread_count, mark_notification_read,
            mark_all_notifications_read,
            storage_stats, diagnostics_info, list_diagnostic_logs,
            export_diagnostic_log, log_diagnostic, clear_diagnostic_logs,
            get_bon_limit_mode, set_bon_limit_mode, bon_reminder
        ])
        .run(tauri::generate_context!())
        .expect("error while running UsahaKu");
}
