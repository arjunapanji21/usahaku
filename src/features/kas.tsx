import { useEffect, useMemo, useRef, useState } from "react";
import {
  api, errMsg, kindLabel,
  type CashClosing, type CashEntry, type Customer, type Dashboard,
  type Payable, type Receivable, type Supplier,
} from "../lib/api";
import { fmtDate, fmtDateTime, fmtDateTimeShort, parseMoney, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import {
  EmptyState, ErrorBox, Field, Kpi, Loading, MoneyInput, SectionTitle,
  Segmented, Sheet, SoftBadge,
} from "../components/ui";
import {
  KvRow, isOverdue, newIdemKey, todayStr,
} from "./shared";
import { TxDetailSheet } from "./transaksi";
import { clearDraft, readDraft, useAutosaveDraft } from "../lib/draft";
import { normalizeWaNumber, openWhatsApp, whatsAppToast } from "../lib/whatsapp";

/** S6 Kas. Saldo dari ledger (tunai laci + QRIS), Catat Biaya/Pendapatan
 *  solid 56px, prive/modal terpisah dari laba, riwayat ledger + detail +
 *  void, tutup kas dengan selisih beralasan, piutang bon per pelanggan
 *  (bayar sebagian/lunas alokasi tertua, batas bon, pratinjau WA sopan),
 *  hutang supplier. Gas/listrik dicatat di sini sebagai biaya operasional. */

type CashKind = "biaya" | "pendapatan" | "prive" | "modal";
type KasTab = "riwayat" | "piutang" | "hutang" | "tutup";

export function Kas({ dataVersion, storeName, onChanged, onToast }: {
  dataVersion: number; storeName: string;
  onChanged: () => void; onToast: (m: string) => void;
}) {
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [ledger, setLedger] = useState<CashEntry[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [closings, setClosings] = useState<CashClosing[]>([]);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const [tab, setTab] = useState<KasTab>("riwayat");
  const [recordKind, setRecordKind] = useState<CashKind | null>(null);
  const [closingOpen, setClosingOpen] = useState(false);
  const [openTx, setOpenTx] = useState<number | null>(null);
  const [openCustomer, setOpenCustomer] = useState<Customer | null>(null);
  const [openSupplier, setOpenSupplier] = useState<Supplier | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([
      api.dashboard.get(), api.kas.ledger(100), api.customers.list(),
      api.suppliers.list(), api.kas.listClosings(),
    ]).then(([d, rows, custs, sups, closes]) => {
      if (!live) return;
      setDash(d); setLedger(rows); setCustomers(custs);
      setSuppliers(sups); setClosings(closes); setError("");
      setOpenCustomer((prev) => prev
        ? custs.find((c) => c.id === prev.id) ?? prev : prev);
      setOpenSupplier((prev) => prev
        ? sups.find((s) => s.id === prev.id) ?? prev : prev);
    }).catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [dataVersion, nonce]);

  const refresh = () => { setNonce((n) => n + 1); onChanged(); };
  const debtors = useMemo(() =>
    customers.filter((c) => c.outstanding_rupiah > 0)
      .sort((a, b) => b.outstanding_rupiah - a.outstanding_rupiah), [customers]);
  const creditors = useMemo(() =>
    suppliers.filter((s) => s.outstanding_rupiah > 0)
      .sort((a, b) => b.outstanding_rupiah - a.outstanding_rupiah), [suppliers]);

  if (!dash && !error) return <Loading label="Memuat Kas…" />;
  if (!dash) return <ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} />;

  const bigBtn = "flex h-14 items-center justify-center gap-1.5 whitespace-nowrap rounded-[14px] px-2 text-[14px] font-bold text-white shadow-md transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2";

  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        <div className="col-span-2">
          <Kpi label="Saldo Kas" value={rupiah(dash.saldo_rupiah)} note="Tunai laci + QRIS, dari ledger" />
        </div>
        <Kpi label="Tunai Laci" value={rupiah(dash.cash_tunai_rupiah)} note="Uang fisik" />
        <Kpi label="Saldo QRIS" value={rupiah(dash.cash_qris_rupiah)} note="Non-tunai" />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <button onClick={() => setRecordKind("biaya")}
          className={`${bigBtn} bg-rose-600 focus-visible:outline-rose-600`}>
          <Icon name="trending" size={19} className="shrink-0 rotate-180" />Catat Biaya
        </button>
        <button onClick={() => setRecordKind("pendapatan")}
          className={`${bigBtn} bg-emerald-700 focus-visible:outline-emerald-700`}>
          <Icon name="trending" size={19} className="shrink-0" />Catat Pendapatan
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        <button onClick={() => setRecordKind("prive")}
          className="btn-outline flex h-11 items-center justify-center gap-1 rounded-[14px] px-1.5 text-[12.5px] whitespace-nowrap">
          <Icon name="users" size={15} /> Ambil Uang
        </button>
        <button onClick={() => setRecordKind("modal")}
          className="btn-outline flex h-11 items-center justify-center gap-1 rounded-[14px] px-1.5 text-[12.5px] whitespace-nowrap">
          <Icon name="banknote" size={15} /> Tambah Modal
        </button>
        <button onClick={() => setClosingOpen(true)}
          className="btn-outline flex h-11 items-center justify-center gap-1 rounded-[14px] px-1.5 text-[12.5px] whitespace-nowrap">
          <Icon name="lock" size={15} /> Tutup Kas
        </button>
      </div>

      <Segmented label="Kas" value={tab} onChange={setTab} options={[
        { id: "riwayat", label: "Riwayat" },
        { id: "piutang", label: `Piutang${debtors.length ? ` (${debtors.length})` : ""}` },
        { id: "hutang", label: `Hutang${creditors.length ? ` (${creditors.length})` : ""}` },
        { id: "tutup", label: "Tutup Kas" },
      ]} />

      {tab === "riwayat" && (
        ledger.length === 0 ? (
          <EmptyState icon="wallet" title="Belum ada mutasi kas"
            body="Biaya operasional (termasuk gas & listrik), pendapatan lain, penjualan, dan belanja akan tercatat di ledger ini."
            cta="Catat Biaya Pertama" onCta={() => setRecordKind("biaya")} />
        ) : (
          <div className="card divide-y divide-slate-100 rounded-[14px] p-0 dark:divide-zinc-800">
            {ledger.map((entry) => {
              const label = entry.kind ? kindLabel(entry.kind) : "Mutasi Kas";
              const sub = [...new Set([entry.category_name, entry.note, entry.reason]
                .filter((x): x is string => !!x)
                .filter((x) => x.toLowerCase() !== (entry.kind ?? "").toLowerCase()
                  && x.toLowerCase() !== label.toLowerCase()))].join(" · ");
              const row = (
                <>
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] ${
                    entry.delta_rupiah < 0
                      ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                      : "bg-emerald-600/10 text-emerald-700 dark:text-emerald-400"}`}>
                    <Icon name={entry.delta_rupiah < 0 ? "trending" : "banknote"}
                      size={18} className={entry.delta_rupiah < 0 ? "rotate-180" : ""} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="line-clamp-2 min-w-0 text-[14px] leading-[19px] font-medium">
                        {label}{sub ? ` · ${sub}` : ""}
                      </span>
                      <SoftBadge tone={entry.wallet === "qris" ? "emerald" : "slate"}>
                        {entry.wallet === "qris" ? "QRIS" : "Tunai"}
                      </SoftBadge>
                    </span>
                    <span className="num mt-0.5 block truncate text-[11.5px] leading-4 text-slate-500 dark:text-zinc-400">
                      {fmtDateTimeShort(entry.created_at)} · saldo {rupiah(entry.balance_rupiah)}
                    </span>
                  </span>
                  <span className={`num shrink-0 text-[14px] font-bold ${
                    entry.delta_rupiah < 0
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-emerald-700 dark:text-emerald-400"}`}>
                    {entry.delta_rupiah < 0 ? "−" : "+"}{rupiah(Math.abs(entry.delta_rupiah))}
                  </span>
                </>
              );
              const cls = "flex min-h-[52px] w-full items-center gap-2.5 px-3 py-2.5 text-left";
              return entry.transaction_id !== null ? (
                <button key={entry.id} onClick={() => setOpenTx(entry.transaction_id)}
                  className={`${cls} transition active:bg-slate-50 dark:active:bg-zinc-800`}>
                  {row}
                </button>
              ) : (
                <div key={entry.id} className={cls}>{row}</div>
              );
            })}
          </div>
        )
      )}

      {tab === "piutang" && (
        debtors.length === 0 ? (
          <EmptyState icon="users" title="Tidak ada bon berjalan"
            body="Bon pelanggan dari Kasir tampil di sini per pelanggan, lengkap dengan jatuh tempo dan batas bonnya." />
        ) : (
          <>
            <p className="num px-0.5 text-[13px] text-slate-500 dark:text-zinc-400">
              Total piutang {rupiah(dash.piutang_rupiah)} — belum masuk saldo sampai dibayar.
            </p>
            <div className="card divide-y divide-slate-100 rounded-[14px] p-0 dark:divide-zinc-800">
              {debtors.map((c) => (
                <button key={c.id} onClick={() => setOpenCustomer(c)}
                  className="flex min-h-[52px] w-full items-center gap-2.5 px-3 py-2.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="min-w-0 truncate text-[14.5px] leading-5 font-medium">{c.name}</span>
                      {isOverdue(c.nearest_due_date) && <SoftBadge tone="rose">Lewat tempo</SoftBadge>}
                    </span>
                    <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                      {c.open_count} bon
                      {c.nearest_due_date && <> · jatuh tempo {fmtDate(c.nearest_due_date)}</>}
                      {c.bon_limit_rupiah > 0 && <> · batas {rupiah(c.bon_limit_rupiah)}</>}
                    </span>
                  </span>
                  <span className="num shrink-0 text-[14.5px] font-bold text-amber-700 dark:text-amber-400">
                    {rupiah(c.outstanding_rupiah)}
                  </span>
                  <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
                </button>
              ))}
            </div>
          </>
        )
      )}

      {tab === "hutang" && (
        creditors.length === 0 ? (
          <EmptyState icon="truck" title="Tidak ada hutang supplier"
            body="Belanja bayar-nanti dari Belanja Manual tampil di sini per supplier sampai dilunasi." />
        ) : (
          <>
            <p className="num px-0.5 text-[13px] text-slate-500 dark:text-zinc-400">
              Total hutang {rupiah(dash.hutang_rupiah)} — saldo baru berkurang saat dibayar.
            </p>
            <div className="card divide-y divide-slate-100 rounded-[14px] p-0 dark:divide-zinc-800">
              {creditors.map((s) => (
                <button key={s.id} onClick={() => setOpenSupplier(s)}
                  className="flex min-h-[52px] w-full items-center gap-2.5 px-3 py-2.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] leading-5 font-medium">{s.name}</span>
                    <span className="num mt-0.5 block text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                      {s.open_count} belanja belum dibayar
                    </span>
                  </span>
                  <span className="num shrink-0 text-[14.5px] font-bold text-rose-600 dark:text-rose-400">
                    {rupiah(s.outstanding_rupiah)}
                  </span>
                  <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
                </button>
              ))}
            </div>
          </>
        )
      )}

      {tab === "tutup" && (
        <>
          <button onClick={() => setClosingOpen(true)}
            className="btn-primary flex h-11 w-full items-center justify-center gap-1.5 rounded-[14px] text-[13.5px] whitespace-nowrap">
            <Icon name="lock" size={16} /> Tutup Kas Hari Ini
          </button>
          {closings.length === 0 ? (
            <EmptyState icon="lock" title="Belum pernah tutup kas"
              body="Tutup kas membandingkan uang tunai fisik di laci dengan catatan aplikasi. Selisih dicatat beralasan, bukan dilarang." />
          ) : (
            <div className="card divide-y divide-slate-100 rounded-[14px] p-0 dark:divide-zinc-800">
              {closings.map((c) => (
                <div key={c.id} className="px-3 py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="num text-[14.5px] leading-5 font-semibold">{fmtDate(c.closing_date)}</p>
                    {c.variance_rupiah === 0
                      ? <SoftBadge tone="emerald">Pas</SoftBadge>
                      : <SoftBadge tone="amber">Selisih {rupiah(c.variance_rupiah)}</SoftBadge>}
                  </div>
                  <p className="num mt-0.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                    Menurut aplikasi {rupiah(c.expected_rupiah)} · fisik {rupiah(c.physical_rupiah)}
                    {c.note && <> · {c.note}</>}
                  </p>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {recordKind && (
        <RecordCashSheet kind={recordKind} onClose={() => setRecordKind(null)}
          onSaved={(msg) => { setRecordKind(null); onToast(msg); refresh(); }} />
      )}
      {closingOpen && (
        <CloseCashSheet expected={dash.cash_tunai_rupiah}
          onClose={() => setClosingOpen(false)}
          onSaved={(closing) => {
            setClosingOpen(false);
            setTab("tutup");
            onToast(closing.variance_rupiah === 0
              ? "Tutup kas tercatat — pas, tidak ada selisih"
              : `Tutup kas tercatat — selisih ${rupiah(closing.variance_rupiah)}`);
            refresh();
          }} />
      )}
      {openTx !== null && (
        <TxDetailSheet id={openTx} onClose={() => setOpenTx(null)}
          onChanged={refresh} onToast={onToast} />
      )}
      {openCustomer && (
        <CustomerBonSheet customer={openCustomer} storeName={storeName}
          onClose={() => setOpenCustomer(null)} onChanged={refresh} onToast={onToast} />
      )}
      {openSupplier && (
        <SupplierDebtSheet supplier={openSupplier}
          onClose={() => setOpenSupplier(null)} onChanged={refresh} onToast={onToast} />
      )}
    </>
  );
}

/* ------------------------- catat kas ------------------------- */

const RECORD_META: Record<CashKind, { title: string; explain: string; done: string }> = {
  biaya: {
    title: "Catat Biaya",
    explain: "Biaya operasional usaha — termasuk gas dan listrik. Mengurangi saldo dan untung bersih.",
    done: "Biaya tercatat",
  },
  pendapatan: {
    title: "Catat Pendapatan",
    explain: "Pendapatan lain di luar penjualan kasir. Menambah saldo dan untung bersih.",
    done: "Pendapatan tercatat",
  },
  prive: {
    title: "Ambil Uang Pemilik",
    explain: "Uang usaha yang diambil pemilik. Mengurangi saldo, tapi BUKAN biaya — tidak mengurangi untung.",
    done: "Pengambilan uang pemilik tercatat",
  },
  modal: {
    title: "Tambah Modal",
    explain: "Uang pemilik yang dimasukkan ke usaha. Menambah saldo, tapi BUKAN pendapatan — tidak menambah untung.",
    done: "Tambahan modal tercatat",
  },
};

function RecordCashSheet({ kind, onClose, onSaved }: {
  kind: CashKind; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const meta = RECORD_META[kind];
  // Draf form kas per jenis (S12): nominal/kategori/catatan dipulihkan
  // setelah reload/crash; dihapus setelah simpan berhasil.
  const draftKey = `kas-${kind}`;
  const [restored] = useState(() =>
    readDraft<{ amount: string; category: string; note: string }>(draftKey));
  const [amount, setAmount] = useState(restored?.amount ?? "");
  const [categories, setCategories] = useState<string[]>([]);
  const [category, setCategory] = useState(restored?.category ?? "");
  const [newCategory, setNewCategory] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);
  const [note, setNote] = useState(restored?.note ?? "");
  const savedRef = useRef(false);
  const draftValue = useMemo(
    () => ({ amount, category, note }), [amount, category, note]);
  useAutosaveDraft(draftKey, draftValue,
    (d) => savedRef.current || (!d.amount && !d.note));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idem] = useState(() => newIdemKey(`kas-${kind}`));
  const withCategory = kind === "biaya" || kind === "pendapatan";

  useEffect(() => {
    if (!withCategory) return;
    let live = true;
    api.kas.categories()
      .then((rows) => {
        if (!live) return;
        setCategories(rows.map((c) => c.name));
        setCategory((prev) => prev || rows[0]?.name || "");
      })
      .catch(() => { /* kategori bisa diketik manual lewat tambah */ });
    return () => { live = false; };
  }, [withCategory]);

  const addCategory = async () => {
    const name = newCategory.trim();
    if (!name) return setError("Nama kategori wajib diisi");
    setBusy(true); setError("");
    try {
      await api.kas.addCategory(name);
      setCategories((prev) => [...prev.filter((c) => c.toLowerCase() !== name.toLowerCase()), name]
        .sort((a, b) => a.localeCompare(b)));
      setCategory(name);
      setNewCategory("");
      setAddingCategory(false);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const amountNum = parseMoney(amount) || 0;
    if (amountNum <= 0) return setError("Nominal harus lebih dari nol");
    setBusy(true); setError("");
    try {
      await api.kas.record({
        kind, amountRupiah: amountNum,
        categoryName: withCategory ? category || null : null,
        note: note.trim() || null, idempotencyKey: idem,
      });
      savedRef.current = true;
      clearDraft(draftKey);
      onSaved(`${meta.done} — ${rupiah(amountNum)}`);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Sheet title={meta.title} onClose={onClose}>
      <div className="space-y-3.5">
        <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">{meta.explain}</p>
        {restored && (restored.amount || restored.note) && (
          <p role="status" className="rounded-xl bg-amber-500/10 px-3 py-2.5 text-[13px] leading-5 font-medium text-amber-800 dark:text-amber-300">
            Draf {meta.title.toLowerCase()} sebelumnya dipulihkan — periksa
            nominalnya sebelum menyimpan.
          </p>
        )}
        <Field label="Nominal">
          <MoneyInput value={amount} onChange={setAmount} autoFocus />
        </Field>
        {withCategory && (
          <div>
            <p className="mb-1.5 text-[13px] font-semibold">Kategori</p>
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <button key={c} onClick={() => setCategory(c)} aria-pressed={category === c}
                  className={`min-h-11 rounded-full border px-3.5 text-[13px] font-semibold transition active:scale-[0.98] ${
                    category === c
                      ? "border-emerald-700 bg-emerald-700 text-white"
                      : "border-slate-300 bg-white text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"}`}>
                  {c}
                </button>
              ))}
              <button onClick={() => setAddingCategory(true)}
                className="flex min-h-11 items-center gap-1 rounded-full border border-dashed border-slate-300 px-3.5 text-[13px] font-semibold text-slate-600 dark:border-zinc-700 dark:text-zinc-300">
                <Icon name="plus" size={15} /> Kategori
              </button>
            </div>
            {addingCategory && (
              <div className="mt-2.5 flex gap-2.5">
                <input className="input flex-1" autoFocus value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="Mis. Gas, Listrik, Sewa…"
                  aria-label="Nama kategori baru" />
                <button onClick={addCategory} disabled={busy}
                  className="btn-primary shrink-0 px-4 text-[14px]">Tambah</button>
              </div>
            )}
          </div>
        )}
        <Field label="Catatan (boleh kosong)">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)}
            placeholder={kind === "biaya" ? "Mis. isi ulang gas 3 kg" : "Catatan singkat"} />
        </Field>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button onClick={save} disabled={busy}
          className={`flex w-full items-center justify-center text-[15px] ${
            kind === "biaya" || kind === "prive" ? "btn-danger" : "btn-primary"}`}>
          {busy ? "Menyimpan…" : meta.title}
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------- tutup kas ------------------------- */

function CloseCashSheet({ expected, onClose, onSaved }: {
  expected: number; onClose: () => void; onSaved: (c: CashClosing) => void;
}) {
  const [date, setDate] = useState(todayStr());
  const [physical, setPhysical] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idem] = useState(() => newIdemKey("tutup-kas"));
  const physicalNum = parseMoney(physical);
  const variance = Number.isNaN(physicalNum) ? null : physicalNum - expected;

  const save = async () => {
    if (Number.isNaN(physicalNum) || physicalNum < 0) {
      return setError("Isi uang tunai fisik yang kamu hitung di laci");
    }
    if (variance !== 0 && !note.trim()) {
      return setError("Ada selisih — catat alasannya dulu");
    }
    setBusy(true); setError("");
    try {
      onSaved(await api.kas.closeCash({
        closingDate: date, physicalRupiah: physicalNum,
        note: note.trim(), idempotencyKey: idem,
      }));
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Sheet title="Tutup Kas" onClose={onClose}>
      <div className="space-y-3.5">
        <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
          Hitung uang tunai fisik di laci, lalu bandingkan dengan catatan
          aplikasi. Selisih dicatat apa adanya — tujuannya angka yang jujur,
          bukan memaksa nol. Saldo QRIS tidak ikut dihitung fisik.
        </p>
        <div className="space-y-1 rounded-xl bg-slate-50 px-3.5 py-3 text-[13px] dark:bg-zinc-800/60">
          <KvRow label="Tunai menurut aplikasi" value={rupiah(expected)} strong />
          {variance !== null && (
            <KvRow label="Selisih (fisik − aplikasi)" value={rupiah(variance)}
              tone={variance === 0 ? "emerald" : "amber"} strong />
          )}
        </div>
        <Field label="Tanggal tutup kas">
          <input className="input num" type="date" value={date} max={todayStr()}
            onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Uang tunai fisik di laci">
          <MoneyInput value={physical} onChange={setPhysical} autoFocus />
        </Field>
        <Field label={variance !== null && variance !== 0
          ? "Catatan selisih (wajib)"
          : "Catatan (boleh kosong)"}>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Mis. kembalian kurang catat / uang receh" />
        </Field>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button onClick={save} disabled={busy}
          className="btn-primary flex w-full items-center justify-center gap-2 text-[15px]">
          <Icon name="lock" size={18} />
          {busy ? "Menyimpan…" : "Simpan Tutup Kas"}
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------- piutang pelanggan ------------------------- */

function CustomerBonSheet({ customer, storeName, onClose, onChanged, onToast }: {
  customer: Customer; storeName: string;
  onClose: () => void; onChanged: () => void; onToast: (m: string) => void;
}) {
  const [rows, setRows] = useState<Receivable[] | null>(null);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"tunai" | "qris">("tunai");
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(
    customer.bon_limit_rupiah > 0 ? customer.bon_limit_rupiah.toLocaleString("id-ID") : "");
  const [whatsapp, setWhatsapp] = useState(customer.whatsapp ?? "");
  const [idem, setIdem] = useState(() => newIdemKey("bayar-bon"));

  useEffect(() => {
    let live = true;
    api.kas.receivables()
      .then((list) => {
        if (live) {
          setRows(list.filter((r) => r.customer_id === customer.id));
          setError("");
        }
      })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [customer.id, nonce]);

  const outstanding = rows?.reduce((sum, r) => sum + r.remaining_rupiah, 0)
    ?? customer.outstanding_rupiah;
  const amountNum = parseMoney(amount) || 0;
  /* Pratinjau alokasi tertua dulu, sama seperti core. */
  const allocation = useMemo(() => {
    if (!rows || amountNum <= 0) return [];
    let left = amountNum;
    const out: { row: Receivable; take: number }[] = [];
    for (const row of rows) {
      if (left <= 0) break;
      const take = Math.min(left, row.remaining_rupiah);
      out.push({ row, take });
      left -= take;
    }
    return out;
  }, [rows, amountNum]);

  const localWaText = [
    `Assalamu'alaikum ${customer.name}, semoga sehat selalu.`,
    `Kami dari ${storeName} ingin mengingatkan sisa bon sebesar ${rupiah(outstanding)}` +
      (customer.nearest_due_date ? ` yang jatuh tempo ${fmtDate(customer.nearest_due_date)}` : "") + ".",
    "Bila sudah ada rezeki, pembayaran bisa tunai atau QRIS. Kalau sudah dibayar, abaikan pesan ini ya.",
    "Terima kasih banyak atas kepercayaannya.",
  ].join("\n");
  // Teks + tautan resmi dari core (api.bon.reminder); lokal hanya fallback.
  const [coreReminder, setCoreReminder] = useState<{ text: string; wa_url: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    if (outstanding > 0) {
      api.bon.reminder(customer.id)
        .then((r) => { if (live) setCoreReminder(r); })
        .catch(() => { /* fallback lokal */ });
    }
    return () => { live = false; };
  }, [customer.id, outstanding]);
  const waText = coreReminder?.text ?? localWaText;
  // Nomor tersimpan pelanggan, ternormalisasi untuk wa.me (lib/whatsapp).
  // coreReminder.wa_url tidak dipakai langsung: membuka URL di WebView
  // tidak membuka WhatsApp — opener plugin yang melakukannya.
  const waNumber = normalizeWaNumber(customer.whatsapp);
  const [waBusy, setWaBusy] = useState(false);
  const openWa = async () => {
    if (waBusy) return;
    setWaBusy(true);
    try {
      const r = await openWhatsApp({
        number: customer.whatsapp, text: waText, requireNumber: true,
      });
      onToast(whatsAppToast(r,
        `WhatsApp ${customer.name} terbuka — periksa pesan lalu tekan kirim`));
    } finally {
      setWaBusy(false);
    }
  };

  const pay = async () => {
    if (amountNum <= 0) return setError("Nominal pembayaran harus lebih dari nol");
    if (amountNum > outstanding) return setError(`Nominal melebihi sisa bon ${rupiah(outstanding)}`);
    setBusy(true); setError("");
    try {
      await api.kas.payCustomerBon(customer.id, amountNum, method, idem);
      setIdem(newIdemKey("bayar-bon"));
      setAmount("");
      setNonce((n) => n + 1);
      onChanged();
      onToast(amountNum === outstanding
        ? `Bon ${customer.name} lunas`
        : `Pembayaran bon tercatat — sisa ${rupiah(outstanding - amountNum)}`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const saveLimit = async () => {
    setBusy(true); setError("");
    try {
      await api.customers.save({
        id: customer.id, name: customer.name,
        whatsapp: whatsapp.trim() || null,
        bonLimitRupiah: parseMoney(limit) || 0,
      });
      onChanged();
      onToast(`Batas bon ${customer.name} diperbarui`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const copyWa = async () => {
    try {
      await navigator.clipboard.writeText(waText);
      onToast("Pesan pengingat disalin — tempel di WhatsApp");
    } catch {
      onToast("Gagal menyalin otomatis — salin teks pratinjau manual");
    }
  };

  return (
    <Sheet title={`Bon ${customer.name}`} onClose={onClose}>
      <div className="space-y-3.5">
        <div className="space-y-1 text-[13px]">
          <KvRow label="Sisa bon" value={rupiah(outstanding)} strong tone="amber" />
          <KvRow label="Batas bon" value={customer.bon_limit_rupiah > 0 ? rupiah(customer.bon_limit_rupiah) : "tanpa batas"} />
          {customer.nearest_due_date && (
            <KvRow label="Jatuh tempo terdekat" value={fmtDate(customer.nearest_due_date)}
              tone={isOverdue(customer.nearest_due_date) ? "rose" : undefined} />
          )}
        </div>

        {rows === null && !error && <Loading label="Memuat bon…" />}
        {rows !== null && rows.length > 0 && (
          <div>
            <SectionTitle>Rincian Bon (tertua dulu)</SectionTitle>
            <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
              {rows.map((r) => (
                <div key={r.id} className="flex items-center gap-3 px-3.5 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="num block text-[13px] font-medium">{fmtDateTime(r.created_at)}</span>
                    <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                      bon awal {rupiah(r.amount_rupiah)}
                      {r.due_date && <> · tempo {fmtDate(r.due_date)}</>}
                      {isOverdue(r.due_date) && <span className="font-bold text-rose-600 dark:text-rose-400"> · lewat tempo</span>}
                    </span>
                  </span>
                  <span className="num shrink-0 text-[14px] font-bold">{rupiah(r.remaining_rupiah)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {outstanding > 0 && (
          <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
            <p className="text-[14px] font-semibold">Terima Pembayaran Bon</p>
            <Field label="Nominal dibayar" hint="Boleh sebagian; dialokasikan ke bon tertua dulu">
              <MoneyInput value={amount} onChange={setAmount} />
            </Field>
            <div className="flex gap-2">
              <button onClick={() => setAmount(outstanding.toLocaleString("id-ID"))}
                className="btn-outline num flex-1 text-[13px]">
                Lunas {rupiah(outstanding)}
              </button>
            </div>
            {allocation.length > 0 && amountNum <= outstanding && (
              <p className="num text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                Alokasi: {allocation.map(({ row, take }) =>
                  `${rupiah(take)} ke bon ${fmtDate(row.created_at)}`).join(" · ")}
              </p>
            )}
            <Segmented label="Metode pembayaran bon" value={method} onChange={setMethod} options={[
              { id: "tunai", label: "Tunai" }, { id: "qris", label: "QRIS" },
            ]} />
            <button onClick={pay} disabled={busy}
              className="btn-primary num flex w-full items-center justify-center text-[14px]">
              {busy ? "Memproses…" : `Terima ${amountNum > 0 ? rupiah(amountNum) : "Pembayaran"}`}
            </button>
          </div>
        )}

        <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
          <p className="flex items-center gap-2 text-[14px] font-semibold">
            <Icon name="message" size={18} /> Pengingat WhatsApp
          </p>
          <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-[13px] leading-5 whitespace-pre-line text-slate-700 dark:bg-zinc-800/60 dark:text-zinc-200">
            {waText}
          </p>
          <button onClick={copyWa}
            className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="copy" size={17} /> Salin Teks Pengingat
          </button>
          <button onClick={() => void openWa()} disabled={waBusy}
            className="btn-primary flex w-full items-center justify-center gap-2 text-[14px] disabled:opacity-50">
            <Icon name="message" size={17} />
            {waBusy ? "Membuka WhatsApp…"
              : waNumber ? `Buka WhatsApp ${customer.name}`
                : customer.whatsapp ? "Nomor WhatsApp Tidak Valid — Salin Pengingat"
                  : "Nomor Belum Ada — Salin Pengingat"}
          </button>
          <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
            {waNumber
              ? "WhatsApp terbuka dengan pesan terisi — kamu yang menekan kirim, aplikasi tidak mengirim diam-diam."
              : customer.whatsapp
                ? `Nomor tersimpan (${customer.whatsapp}) tidak valid untuk WhatsApp. Perbaiki di Pengaturan Pelanggan di bawah, simpan, lalu coba lagi — sementara ini teks pengingat disalin.`
                : "Isi nomor WhatsApp di Pengaturan Pelanggan di bawah lalu simpan, supaya pengingat bisa dibuka langsung di WhatsApp. Sementara ini teks pengingat disalin."}
          </p>
        </div>

        <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
          <p className="text-[14px] font-semibold">Pengaturan Pelanggan</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Batas bon" hint="Kosong = tanpa batas">
              <MoneyInput value={limit} onChange={setLimit} />
            </Field>
            <Field label="Nomor WhatsApp">
              <input className="input num" inputMode="tel" value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)} placeholder="08…" />
            </Field>
          </div>
          <button onClick={saveLimit} disabled={busy}
            className="btn-outline flex w-full items-center justify-center text-[14px]">
            Simpan Pengaturan
          </button>
        </div>

        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      </div>
    </Sheet>
  );
}

/* ------------------------- hutang supplier ------------------------- */

function SupplierDebtSheet({ supplier, onClose, onChanged, onToast }: {
  supplier: Supplier; onClose: () => void;
  onChanged: () => void; onToast: (m: string) => void;
}) {
  const [rows, setRows] = useState<Payable[] | null>(null);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"tunai" | "qris">("tunai");
  const [busy, setBusy] = useState(false);
  const [idem, setIdem] = useState(() => newIdemKey("bayar-hutang"));

  useEffect(() => {
    let live = true;
    api.kas.payables()
      .then((list) => {
        if (live) {
          setRows(list.filter((p) => p.supplier_id === supplier.id));
          setError("");
        }
      })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [supplier.id, nonce]);

  const outstanding = rows?.reduce((sum, p) => sum + p.remaining_rupiah, 0)
    ?? supplier.outstanding_rupiah;
  const amountNum = parseMoney(amount) || 0;
  const allocation = useMemo(() => {
    if (!rows || amountNum <= 0) return [];
    let left = amountNum;
    const out: { row: Payable; take: number }[] = [];
    for (const row of rows) {
      if (left <= 0) break;
      const take = Math.min(left, row.remaining_rupiah);
      out.push({ row, take });
      left -= take;
    }
    return out;
  }, [rows, amountNum]);

  const pay = async () => {
    if (amountNum <= 0) return setError("Nominal pembayaran harus lebih dari nol");
    if (amountNum > outstanding) return setError(`Nominal melebihi sisa hutang ${rupiah(outstanding)}`);
    setBusy(true); setError("");
    try {
      await api.kas.paySupplier(supplier.id, amountNum, method, idem);
      setIdem(newIdemKey("bayar-hutang"));
      setAmount("");
      setNonce((n) => n + 1);
      onChanged();
      onToast(amountNum === outstanding
        ? `Hutang ke ${supplier.name} lunas`
        : `Pembayaran hutang tercatat — sisa ${rupiah(outstanding - amountNum)}`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title={`Hutang ke ${supplier.name}`} onClose={onClose}>
      <div className="space-y-3.5">
        <div className="space-y-1 text-[13px]">
          <KvRow label="Sisa hutang" value={rupiah(outstanding)} strong tone="rose" />
        </div>
        {rows === null && !error && <Loading label="Memuat hutang…" />}
        {rows !== null && rows.length > 0 && (
          <div>
            <SectionTitle>Rincian Belanja Belum Dibayar (tertua dulu)</SectionTitle>
            <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
              {rows.map((p) => (
                <div key={p.id} className="flex items-center gap-3 px-3.5 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="num block text-[13px] font-medium">{fmtDateTime(p.created_at)}</span>
                    <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                      belanja awal {rupiah(p.amount_rupiah)}
                    </span>
                  </span>
                  <span className="num shrink-0 text-[14px] font-bold">{rupiah(p.remaining_rupiah)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {outstanding > 0 && (
          <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
            <p className="text-[14px] font-semibold">Bayar Hutang</p>
            <Field label="Nominal dibayar" hint="Boleh sebagian; dialokasikan ke hutang tertua dulu">
              <MoneyInput value={amount} onChange={setAmount} />
            </Field>
            <button onClick={() => setAmount(outstanding.toLocaleString("id-ID"))}
              className="btn-outline num flex w-full items-center justify-center text-[13px]">
              Lunas {rupiah(outstanding)}
            </button>
            {allocation.length > 0 && amountNum <= outstanding && (
              <p className="num text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                Alokasi: {allocation.map(({ row, take }) =>
                  `${rupiah(take)} ke belanja ${fmtDate(row.created_at)}`).join(" · ")}
              </p>
            )}
            <Segmented label="Metode pembayaran hutang" value={method} onChange={setMethod} options={[
              { id: "tunai", label: "Tunai" }, { id: "qris", label: "QRIS" },
            ]} />
            <button onClick={pay} disabled={busy}
              className="btn-danger num flex w-full items-center justify-center text-[14px]">
              {busy ? "Memproses…" : `Bayar ${amountNum > 0 ? rupiah(amountNum) : "Hutang"}`}
            </button>
          </div>
        )}
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      </div>
    </Sheet>
  );
}
