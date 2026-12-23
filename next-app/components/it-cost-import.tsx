"use client";
// Nhập một hoặc nhiều hóa đơn PDF: đọc ngay trên máy người dùng, mỗi hóa đơn là một thẻ để
// kiểm tra, bổ sung phần còn thiếu rồi lưu tất cả một lần.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AppModal } from "@/components/app-modal";
import { ItProviderField, useItProviders } from "@/components/it-providers";
import { canonicalProvider } from "@/lib/it-providers";
import { useActionToast } from "@/components/action-toast";
import {
  compareItDocument, discardItUpload, prepareItUpload, registerItDocument, saveItEntry,
} from "@/app/(protected)/it-costs/actions";
import { itDocumentSchema, type ItCategory, type ItPeriod, type ItService } from "@/lib/it-costs";
import {
  addMonthsMinusDay, nameKey, nextDay, parseItInvoice, serviceNameOf, type ItInvoice, type ItInvoiceLine,
} from "@/lib/it-invoice-parser";
import { formatDate, formatMoney } from "@/lib/format";

type Item = {
  id: string; requestId: string; file: File; url: string; hash: string;
  status: "waiting" | "reading" | "ready" | "duplicate" | "failed" | "saving" | "saved";
  message: string; error: string; overlap: boolean; expanded: boolean;
  /** Dòng hóa đơn không ghi ngày bắt đầu: luôn mở sẵn ô ngày cho người dùng. */
  askDates: string[];
  invoice: ItInvoice | null; savedDocument: string;
  payment: "unconfirmed" | "unpaid" | "paid"; paidOn: string;
};
type Props = {
  categories: ItCategory[]; services: ItService[]; periods: ItPeriod[];
  /** Mở từ nút gia hạn của một dịch vụ: gán sẵn dịch vụ đó cho hóa đơn. */
  renewService?: ItService; label?: string; className?: string;
};

async function sha256(file: File) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())))
    .map((v) => v.toString(16).padStart(2, "0")).join("");
}
const identity = (i: ItInvoice) => (i.number && i.series && i.issuer_tax_code ? `${i.issuer_tax_code}|${i.series}|${i.number}` : "");
/** Hai dòng cùng khóa là cùng một dịch vụ (vd. phí tên miền và phí tài khoản quản trị tên miền). */
const lineKey = (l: ItInvoiceLine) => l.service_id || `${l.category_id}|${nameKey(l.new_service_name)}|${nameKey(l.new_identifier)}`;
const leader = (lines: ItInvoiceLine[], index: number) => {
  if (!lines[index].recurring || (!lines[index].service_id && !lines[index].new_service_name)) return index;
  return lines.findIndex((l) => l.recurring && lineKey(l) === lineKey(lines[index]));
};
const latestPeriod = (periods: ItPeriod[], serviceId: string) =>
  periods.filter((p) => p.service_id === serviceId && p.status === "active").sort((a, b) => b.expires_on.localeCompare(a.expires_on))[0];

function blockers(item: Item) {
  const i = item.invoice;
  if (!i) return [];
  const out: string[] = [];
  if (!i.provider.trim()) out.push("nhà cung cấp");
  if (!i.issued_on) out.push("ngày hóa đơn");
  if (item.payment === "paid" && !item.paidOn) out.push("ngày thanh toán");
  i.lines.forEach((l, n) => {
    const at = i.lines.length > 1 ? ` dòng ${n + 1}` : "";
    if (!l.description.trim()) out.push(`nội dung${at}`);
    if (!l.category_id) out.push(`danh mục${at}`);
    if (![l.amount_before_tax, l.tax_amount, l.amount_after_tax].every(Number.isFinite)) out.push(`số tiền${at}`);
    else if (Math.abs(l.amount_before_tax + l.tax_amount - l.amount_after_tax) > 1) out.push(`số tiền${at} (trước thuế + VAT chưa khớp sau thuế)`);
    if (!l.recurring || leader(i.lines, n) !== n) return;
    if (!l.service_id && !l.new_service_name.trim()) out.push(`tên dịch vụ${at}`);
    if (!!l.starts_on !== !!l.expires_on) out.push(`đủ ngày bắt đầu và hết hạn${at}`);
    else if (l.starts_on && l.expires_on < l.starts_on) out.push(`ngày hết hạn${at} phải sau ngày bắt đầu`);
  });
  return out;
}
const undated = (item: Item) => item.invoice?.lines.some((l, n, all) => l.recurring && leader(all, n) === n && !l.starts_on && !l.expires_on) ?? false;

export function ItCostImport({ categories, services, periods, renewService, label = "Nhập hóa đơn PDF", className = "primary-button" }: Props) {
  const [open, setOpen] = useState(false), [items, setItems] = useState<Item[]>([]), [busy, setBusy] = useState(false), [dragging, setDragging] = useState(false);
  const session = useRef(0), controller = useRef<AbortController | null>(null), current = useRef<Item[]>([]), queue = useRef<Promise<void>>(Promise.resolve());
  current.current = items;
  const router = useRouter(), { showToast } = useActionToast(), providers = useItProviders();
  useEffect(() => () => { controller.current?.abort(); current.current.forEach((i) => URL.revokeObjectURL(i.url)); }, []);

  const update = (id: string, patch: Partial<Item>) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  const patchInvoice = (id: string, patch: Partial<ItInvoice>) =>
    setItems((list) => list.map((i) => (i.id === id && i.invoice ? { ...i, error: "", overlap: false, invoice: { ...i.invoice, ...patch } } : i)));
  const patchLine = (id: string, index: number, patch: Partial<ItInvoiceLine>) =>
    setItems((list) => list.map((i) => (i.id === id && i.invoice
      ? { ...i, error: "", overlap: false, invoice: { ...i.invoice, lines: i.invoice.lines.map((l, n) => (n === index ? { ...l, ...patch } : l)) } } : i)));

  const close = () => {
    session.current++;
    controller.current?.abort();
    controller.current = null;
    items.forEach((i) => URL.revokeObjectURL(i.url));
    const changed = items.some((i) => i.status === "saved");
    setItems([]); setBusy(false); setOpen(false);
    if (changed) setTimeout(() => router.refresh(), 0);
  };

  /** Gán danh mục và nhận ra dịch vụ đã theo dõi từ các năm trước. */
  function prepare(read: ItInvoice): ItInvoice {
    const invoice = { ...read, provider: canonicalProvider(providers, read.provider, read.issuer_tax_code) };
    const byCode = (code: string) => categories.find((c) => c.code === code && c.active)?.id ?? categories.find((c) => c.code === "other" && c.active)?.id ?? "";
    const recurring = invoice.lines.filter((l) => l.recurring);
    const forced = renewService ? recurring.find((l) => byCode(l.category_code) === renewService.category_id) ?? (invoice.lines.length === 1 ? invoice.lines[0] : undefined) : undefined;
    return {
      ...invoice,
      lines: invoice.lines.map((l) => {
        const category_id = byCode(l.category_code), key = nameKey(l.new_service_name);
        const same = services.filter((s) => s.status === "active" && s.category_id === category_id);
        const match = l === forced ? renewService : l.recurring
          ? (l.new_identifier && same.find((s) => s.identifier.toLowerCase() === l.new_identifier.toLowerCase()))
            || same.find((s) => nameKey(s.name) === key && nameKey(s.provider) === nameKey(invoice.provider))
          : undefined;
        return { ...l, ...(match ? { service_id: match.id, category_id: match.category_id, recurring: true } : { category_id }) };
      }),
    };
  }

  async function readOne(item: Item, run: number) {
    update(item.id, { status: "reading", message: "Đang đọc…" });
    try {
      const [{ readItDocument }, hash] = await Promise.all([import("@/lib/it-document-reader"), sha256(item.file)]);
      const signal = (controller.current ??= new AbortController()).signal;
      const sources = await readItDocument(item.file, signal, (message) => run === session.current && update(item.id, { message }));
      const invoice = prepare(parseItInvoice(sources));
      const twin = current.current.some((o) => o.id !== item.id && o.invoice && (o.hash === hash || (identity(invoice) && identity(o.invoice) === identity(invoice))));
      const found = await compareItDocument(hash, "", { issuer_tax_code: invoice.issuer_tax_code, number: invoice.number, series: invoice.series, kind: "invoice" });
      if (run !== session.current) return;
      if (found.error) throw new Error(found.error);
      const used = !!found.saved && (found.used?.length ?? 0) > 0;
      update(item.id, {
        hash, invoice, savedDocument: found.saved?.id || "", status: twin || used || found.differentFile ? "duplicate" : "ready",
        message: twin ? "Hóa đơn này đã có trong danh sách đang nhập." : used || found.differentFile ? "Hóa đơn này đã được lưu trước đây nên không ghi nhận thêm lần nữa. Cần sửa thì mở mục Chi phí & hóa đơn." : "",
        askDates: invoice.lines.filter((l, n, all) => l.recurring && leader(all, n) === n && !l.starts_on).map((l) => l.source_key),
        expanded: blockers({ ...item, invoice }).length > 0 || invoice.missing.length > 0,
      });
    } catch (e) {
      if (run === session.current) update(item.id, { status: "failed", message: e instanceof Error ? e.message : "Không đọc được tệp." });
    }
  }
  function add(files: FileList | File[]) {
    const list = Array.from(files).slice(0, 50).map((file): Item => ({
      id: crypto.randomUUID(), requestId: crypto.randomUUID(), file, url: URL.createObjectURL(file), hash: "",
      status: /\.pdf$/i.test(file.name) ? "waiting" : "failed", message: /\.pdf$/i.test(file.name) ? "Đang chờ đọc…" : "Chỉ nhận tệp PDF.",
      error: "", overlap: false, expanded: false, askDates: [], invoice: null, savedDocument: "", payment: "unconfirmed", paidOn: "",
    }));
    setItems((old) => [...old, ...list]);
    const run = session.current;
    // Đọc lần lượt để máy yếu không bị treo khi thả nhiều tệp.
    for (const item of list) if (item.status === "waiting") queue.current = queue.current.then(() => (run === session.current ? readOne(item, run) : undefined));
  }
  const remove = (item: Item) => { URL.revokeObjectURL(item.url); setItems((list) => list.filter((i) => i.id !== item.id)); };

  async function saveOne(item: Item) {
    const invoice = item.invoice!;
    update(item.id, { status: "saving", error: "" });
    let path = "", documentId = item.savedDocument;
    try {
      if (!documentId) {
        const meta = itDocumentSchema.safeParse({ ...invoice, id: item.id, kind: "invoice", hash: item.hash, name: item.file.name.slice(-200), mime: "application/pdf", size: item.file.size });
        if (!meta.success) throw new Error("Kiểm tra lại số, ngày và tổng tiền hóa đơn.");
        const upload = await prepareItUpload(item.id, "application/pdf");
        if (upload.error || !upload.token || !upload.path) throw new Error(upload.error || "Không tải được tệp lên.");
        path = upload.path;
        const sent = await fetch(upload.token, { method: "PUT", body: item.file, headers: { "Content-Type": "application/pdf" } });
        if (!sent.ok) throw new Error("Tải tệp lên thất bại. Hãy thử lại.");
        const saved = await registerItDocument(meta.data);
        if (saved.error || !saved.id) throw new Error(saved.error || "Không lưu được hóa đơn.");
        documentId = saved.id;
        if (documentId === item.id) path = "";
        update(item.id, { savedDocument: documentId });
      }
      const result = await saveItEntry({
        id: "", version: 1, request_id: item.requestId, provider: invoice.provider, recognized_on: invoice.issued_on,
        description: "", status: "confirmed", payment_status: item.payment, paid_on: item.payment === "paid" ? item.paidOn : "",
        document_id: documentId, discrepancy_reason: "",
        lines: invoice.lines.map((l, n) => {
          const first = invoice.lines[leader(invoice.lines, n)];
          return {
            ...l, allow_overlap: item.overlap, period_id: "",
            ...(l.recurring
              ? { starts_on: first.starts_on, expires_on: first.expires_on, remind_days: first.remind_days, ...(l.service_id ? { new_service_name: "", new_identifier: "" } : {}) }
              : { service_id: "", new_service_name: "", new_identifier: "", starts_on: "", expires_on: "" }),
          };
        }),
      });
      if (result.error) throw new Error(result.error);
      update(item.id, { status: "saved", message: "Đã lưu" });
      return true;
    } catch (e) {
      const error = e instanceof Error ? e.message : "Không lưu được hóa đơn.";
      update(item.id, { status: "ready", error, expanded: true });
      return false;
    } finally {
      if (path) await discardItUpload(path).catch(() => undefined);
    }
  }
  async function saveAll() {
    const run = session.current, list = items.filter((i) => i.status === "ready" && !blockers(i).length);
    setBusy(true);
    let saved = 0;
    for (const item of list) {
      if (run !== session.current) return;
      if (await saveOne(item)) saved++;
    }
    if (run !== session.current) return;
    setBusy(false);
    if (saved) showToast(`Đã lưu ${saved} hóa đơn.`);
    const left = items.filter((i) => i.status !== "duplicate" && i.status !== "saved" && i.status !== "failed").length - saved;
    if (saved && !left) close();
  }

  const ready = items.filter((i) => i.status === "ready"), savable = ready.filter((i) => !blockers(i).length);
  const total = savable.reduce((n, i) => n + i.invoice!.lines.reduce((s, l) => s + l.amount_after_tax, 0), 0);
  const reading = items.some((i) => i.status === "waiting" || i.status === "reading");
  return (
    <>
      <button className={className} type="button" onClick={() => setOpen(true)}>{label}</button>
      <AppModal
        open={open} onClose={close} size="wide" eyebrow="CHI PHÍ CNTT"
        title={renewService ? `Hóa đơn gia hạn: ${renewService.name}` : "Nhập hóa đơn PDF"}
        description="Thả một hoặc nhiều hóa đơn vào đây. Hệ thống tự đọc, bạn kiểm tra và bổ sung phần còn thiếu rồi lưu."
      >
        <div className="it-import" data-unsaved-changes={items.some((i) => i.status !== "saved" && i.status !== "duplicate") ? "true" : "false"}>
          <label
            className={`it-drop ${dragging ? "it-drop--over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); if (!busy) add(e.dataTransfer.files); }}
          >
            <strong>Thả hóa đơn PDF vào đây hoặc bấm để chọn</strong>
            <span>Chọn được nhiều tệp cùng lúc, tối đa 20 MB mỗi tệp</span>
            <input type="file" accept=".pdf,application/pdf" multiple disabled={busy} aria-label="Chọn hóa đơn PDF"
              onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
          </label>
          {items.map((item) => (
            <InvoiceCard key={item.id} item={item} busy={busy} categories={categories} services={services} periods={periods}
              onRemove={() => remove(item)} onItem={(p) => update(item.id, p)} onInvoice={(p) => patchInvoice(item.id, p)}
              onLine={(n, p) => patchLine(item.id, n, p)} />
          ))}
          {items.length ? (
            <div className="it-form-footer it-import-footer">
              <p>
                {reading ? "Đang đọc hóa đơn…" : `${savable.length} hóa đơn sẵn sàng lưu · ${formatMoney(total)}`}
                {ready.length > savable.length ? ` · ${ready.length - savable.length} hóa đơn cần bổ sung` : ""}
              </p>
              <button className="primary-button" type="button" disabled={busy || reading || !savable.length} onClick={() => void saveAll()}>
                {busy ? "Đang lưu…" : `Lưu ${savable.length} hóa đơn`}
              </button>
            </div>
          ) : null}
        </div>
      </AppModal>
    </>
  );
}

const badge = (item: Item) => {
  if (item.status === "saved") return ["status-pill--active", "Đã lưu"];
  if (item.status === "saving") return ["status-pill--new", "Đang lưu…"];
  if (item.status === "duplicate") return ["status-pill--inactive", "Đã nhập trước đây"];
  if (item.status === "failed") return ["status-pill--retiring", "Không đọc được"];
  if (item.status !== "ready") return ["status-pill--new", "Đang đọc"];
  if (blockers(item).length) return ["status-pill--retiring", "Cần bổ sung"];
  return undated(item) ? ["status-pill--attention", "Chưa có ngày hạn"] : ["status-pill--active", "Sẵn sàng"];
};
const numeric = (v: number) => (Number.isFinite(v) ? v : "");
const toNumber = (v: string) => (v === "" ? NaN : Number(v));

function InvoiceCard({ item, busy, categories, services, periods, onRemove, onItem, onInvoice, onLine }: {
  item: Item; busy: boolean; categories: ItCategory[]; services: ItService[]; periods: ItPeriod[];
  onRemove: () => void; onItem: (p: Partial<Item>) => void; onInvoice: (p: Partial<ItInvoice>) => void; onLine: (n: number, p: Partial<ItInvoiceLine>) => void;
}) {
  const { invoice } = item, [tone, text] = badge(item), editable = item.status === "ready", need = editable ? blockers(item) : [];
  return (
    <section className={`it-invoice ${item.status === "saved" || item.status === "duplicate" ? "it-line-saved" : ""}`} aria-label={item.file.name}>
      <header className="it-invoice-head">
        <div>
          <strong>{invoice?.provider || item.file.name}</strong>
          <small>
            {invoice ? [invoice.number && `Số ${invoice.number}`, invoice.issued_on && formatDate(invoice.issued_on), invoice.reference && `HĐ ${invoice.reference}`].filter(Boolean).join(" · ") : item.message}
          </small>
          {invoice ? <small>Tệp: {item.file.name}</small> : null}
        </div>
        {invoice ? <strong className="it-money">{formatMoney(invoice.total_amount ?? 0)}</strong> : null}
        <span className={`status-pill ${tone}`}>{text}</span>
      </header>
      {item.status === "duplicate" ? <p className="muted">{item.message}</p> : null}
      {item.error ? (
        <p className="form-error" role="alert">
          {item.error}{" "}
          {item.error.includes("chồng") ? <button className="text-button" type="button" onClick={() => onItem({ overlap: true, error: "" })}>Vẫn lưu, tôi đã kiểm tra</button> : null}
        </p>
      ) : null}
      {editable && invoice ? (
        <>
          {invoice.warnings.map((w) => <p className="it-notice" key={w}>{w}</p>)}
          {need.length ? <p className="it-notice">Cần bổ sung: {need.join(", ")}.</p> : null}
          {invoice.lines.map((l, n) => {
            const first = leader(invoice.lines, n), shared = first !== n;
            const previous = l.service_id ? latestPeriod(periods, l.service_id) : undefined;
            const open = item.expanded || item.askDates.includes(l.source_key);
            const start = (starts_on: string) => onLine(n, { starts_on, ...(l.months ? { expires_on: addMonthsMinusDay(starts_on, l.months) } : {}) });
            return (
              <div className="it-invoice-line" key={l.source_key}>
                <div className="it-invoice-line-top">
                  <p>{l.description || "Chưa đọc được nội dung"}</p>
                  <strong className="it-money">{Number.isFinite(l.amount_after_tax) ? formatMoney(l.amount_after_tax) : "Chưa có số tiền"}</strong>
                </div>
                {!open ? (
                  <p className="muted">
                    {categories.find((c) => c.id === l.category_id)?.name}
                    {l.recurring ? ` · ${services.find((s) => s.id === l.service_id)?.name || l.new_service_name}` : " · Chi một lần, không nhắc gia hạn"}
                    {l.recurring && !shared && l.starts_on ? ` · ${formatDate(l.starts_on)} → ${formatDate(l.expires_on)} · nhắc trước ${l.remind_days} ngày` : ""}
                  </p>
                ) : (
                <div className="it-fields it-line-fields">
                  <label>
                    Danh mục
                    <select value={l.category_id} onChange={(e) => onLine(n, { category_id: e.target.value })}>
                      <option value="">Chọn danh mục</option>
                      {categories.filter((c) => c.active || c.id === l.category_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </label>
                  <label>
                    Loại chi phí
                    <select value={l.recurring ? "period" : "once"} onChange={(e) => onLine(n, e.target.value === "once" ? { recurring: false } : {
                      recurring: true, new_service_name: l.new_service_name || serviceNameOf(l.description, "", ""),
                    })}>
                      <option value="period">Có thời hạn, cần nhắc gia hạn</option>
                      <option value="once">Chi một lần, không nhắc</option>
                    </select>
                  </label>
                  {l.recurring ? (
                    <label>
                      Dịch vụ
                      <select value={l.service_id} onChange={(e) => {
                        const s = services.find((x) => x.id === e.target.value);
                        onLine(n, { service_id: e.target.value, ...(s ? { category_id: s.category_id } : {}) });
                      }}>
                        <option value="">+ Dịch vụ mới</option>
                        {services.filter((s) => s.status === "active" || s.id === l.service_id)
                          .sort((a, b) => Number(b.category_id === l.category_id) - Number(a.category_id === l.category_id))
                          .map((s) => <option key={s.id} value={s.id}>{s.name}{s.identifier && !s.name.includes(s.identifier) ? ` · ${s.identifier}` : ""}</option>)}
                      </select>
                    </label>
                  ) : null}
                  {l.recurring && !l.service_id ? (
                    <>
                      <label className="it-span-2">
                        Tên dịch vụ mới
                        <input value={l.new_service_name} maxLength={200} onChange={(e) => onLine(n, { new_service_name: e.target.value })} />
                      </label>
                      <label>
                        Tên miền / mã đường truyền
                        <input value={l.new_identifier} maxLength={200} placeholder="Không bắt buộc" onChange={(e) => onLine(n, { new_identifier: e.target.value })} />
                      </label>
                    </>
                  ) : null}
                  {l.recurring && !shared ? (
                    <>
                      <label>
                        Bắt đầu
                        <input type="date" value={l.starts_on} onChange={(e) => start(e.target.value)} />
                      </label>
                      <label>
                        Hết hạn
                        <input type="date" value={l.expires_on} onChange={(e) => onLine(n, { expires_on: e.target.value })} />
                      </label>
                      <label>
                        Nhắc trước
                        <select value={l.remind_days} onChange={(e) => onLine(n, { remind_days: Number(e.target.value) })}>
                          {[15, 30, 45, 60, 90].map((d) => <option key={d} value={d}>{d} ngày</option>)}
                        </select>
                      </label>
                    </>
                  ) : null}
                </div>
                )}
                {shared ? <p className="muted">Cùng dịch vụ với dòng {first + 1}, dùng chung kỳ hạn.</p> : null}
                {l.recurring && !shared && !l.starts_on ? (
                  <div className="it-date-hint">
                    <span>{l.months ? `Hóa đơn ghi ${l.months % 12 ? `${l.months} tháng` : `${l.months / 12} năm`} nhưng không ghi ngày bắt đầu. Chọn ngày bắt đầu, ngày hết hạn sẽ tự tính.` : "Hóa đơn không ghi thời hạn. Nhập ngày bắt đầu và hết hạn."}</span>
                    {previous ? <button className="text-button" type="button" onClick={() => start(nextDay(previous.expires_on))}>Nối tiếp kỳ trước ({formatDate(nextDay(previous.expires_on))})</button> : null}
                    {invoice.issued_on ? <button className="text-button" type="button" onClick={() => start(invoice.issued_on)}>Tính từ ngày hóa đơn ({formatDate(invoice.issued_on)})</button> : null}
                  </div>
                ) : null}
                {item.expanded ? (
                  <div className="it-fields it-line-fields it-invoice-more">
                    <label className="it-span">Nội dung<textarea value={l.description} maxLength={2000} onChange={(e) => onLine(n, { description: e.target.value })} /></label>
                    <label>Trước thuế<input type="number" min="0" step="0.01" value={numeric(l.amount_before_tax)} onChange={(e) => onLine(n, { amount_before_tax: toNumber(e.target.value) })} /></label>
                    <label>VAT<input type="number" min="0" step="0.01" value={numeric(l.tax_amount)} onChange={(e) => onLine(n, { tax_amount: toNumber(e.target.value) })} /></label>
                    <label>Sau thuế<input type="number" min="0" step="0.01" value={numeric(l.amount_after_tax)} onChange={(e) => onLine(n, { amount_after_tax: toNumber(e.target.value) })} /></label>
                  </div>
                ) : null}
              </div>
            );
          })}
          {item.expanded ? (
            <div className="it-fields it-line-fields it-invoice-more">
              <ItProviderField className="it-span-2" value={invoice.provider} onChange={(provider) => onInvoice({ provider })} />
              <label>Mã số thuế<input value={invoice.issuer_tax_code} maxLength={20} onChange={(e) => onInvoice({ issuer_tax_code: e.target.value })} /></label>
              <label>Số hóa đơn<input value={invoice.number} maxLength={150} onChange={(e) => onInvoice({ number: e.target.value })} /></label>
              <label>Ký hiệu<input value={invoice.series} maxLength={50} onChange={(e) => onInvoice({ series: e.target.value })} /></label>
              <label>Ngày hóa đơn<input type="date" value={invoice.issued_on} onChange={(e) => onInvoice({ issued_on: e.target.value })} /></label>
              <label>Số hợp đồng<input value={invoice.reference} maxLength={200} onChange={(e) => onInvoice({ reference: e.target.value })} /></label>
              <label>Tổng thanh toán<input type="number" min="0" step="0.01" value={invoice.total_amount ?? ""} onChange={(e) => onInvoice({ total_amount: e.target.value === "" ? null : Number(e.target.value) })} /></label>
            </div>
          ) : null}
          <div className="it-invoice-pay">
            <label>
              Thanh toán
              <select value={item.payment} onChange={(e) => onItem({ payment: e.target.value as Item["payment"] })}>
                <option value="unconfirmed">Chưa xác nhận</option>
                <option value="unpaid">Chưa thanh toán</option>
                <option value="paid">Đã thanh toán</option>
              </select>
            </label>
            {item.payment === "paid" ? <label>Ngày thanh toán<input type="date" value={item.paidOn} onChange={(e) => onItem({ paidOn: e.target.value })} /></label> : null}
          </div>
        </>
      ) : null}
      <div className="it-toolbar">
        <a className="text-button" href={item.url} target="_blank" rel="noreferrer">Xem PDF</a>
        {editable ? <button className="text-button" type="button" onClick={() => onItem({ expanded: !item.expanded })}>{item.expanded ? "Thu gọn" : "Sửa thông tin"}</button> : null}
        {item.status !== "saved" && item.status !== "saving" ? <button className="text-button text-danger" type="button" disabled={busy} onClick={onRemove}>Bỏ tệp này</button> : null}
      </div>
    </section>
  );
}
