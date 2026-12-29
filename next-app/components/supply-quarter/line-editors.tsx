"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  deleteInvoiceLineAction,
  deleteProposalLineAction,
  saveInvoiceHeaderAction,
  saveInvoiceLineAction,
  saveProposalLineAction,
} from "@/app/(protected)/supplies/quarter-actions";
import { parseDepartments } from "@/lib/supply-quarter/matching";
import { defaultApproved, formatDepartments, sumQty } from "@/lib/supply-quarter/proposal-line";
import type { Invoice, InvoiceLine, ProposalLine } from "@/lib/supply-quarter/service";
import { MoneyInput } from "@/components/money-input";

const money = (value: number) => Math.round(value).toLocaleString("vi-VN");
type Option = { id: string; name: string; category: string };

function Dialog({ trigger, triggerClass, title, children }: { trigger: string; triggerClass: string; title: string; children: (close: () => void) => ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => { ref.current?.close(); setOpen(false); };
  return (
    <>
      <button className={triggerClass} onClick={() => { setOpen(true); requestAnimationFrame(() => ref.current?.showModal()); }} type="button">{trigger}</button>
      <dialog className="sq-dialog sq-dialog--form" onClose={() => setOpen(false)} ref={ref}>
        {open ? (
          <div className="sq-dialog-body">
            <header>
              <h3>{title}</h3>
              <button aria-label="Đóng" className="text-button" onClick={close} type="button">✕</button>
            </header>
            {children(close)}
          </div>
        ) : null}
      </dialog>
    </>
  );
}

function useSubmit() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const run = (work: () => Promise<{ ok: boolean; error?: string }>, done?: () => void) => {
    setError("");
    startTransition(async () => {
      const result = await work();
      if (!result.ok) setError(result.error ?? "Có lỗi xảy ra.");
      else {
        done?.();
        router.refresh();
      }
    });
  };
  return { error, pending, run };
}

const num = (value: string) => Number(String(value).replace(/\s/g, "").replace(",", ".")) || 0;

// ---------- Dòng đề xuất ----------

function ProposalLineForm({ proposalId, line, nextLineNo, close }: { proposalId: string; line?: ProposalLine; nextLineNo: number; close: () => void }) {
  const { error, pending, run } = useSubmit();
  const initialApproved = line ? formatDepartments(line.allocations.filter((item) => item.qty > 0).map((item) => ({ department: item.department, qty: item.qty }))) : "";
  const [form, setForm] = useState({
    lineNo: String(line?.lineNo ?? nextLineNo),
    name: line?.name ?? "",
    unit: line?.unit ?? "",
    qtyProposed: String(line?.qtyProposed ?? ""),
    qtyStock: String(line?.qtyStock ?? 0),
    qtyOrder: String(line?.qtyOrder ?? ""),
    departmentsText: line?.departmentsText ?? "",
    approvedText: initialApproved,
    unitPrice: line?.unitPrice ?? null,
    approval: line?.approval ?? "Duyệt mua",
    note: line?.note ?? "",
    deviationNote: line?.deviationNote ?? "",
    purchaseStatus: line?.purchaseStatus ?? "buy",
    skipReason: line?.skipReason ?? "",
  });
  const [approvedTouched, setApprovedTouched] = useState(false);
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const requested = parseDepartments(form.departmentsText);
  const qtyOrder = num(form.qtyOrder);
  const deviates = requested.length > 0 && Math.abs(sumQty(requested) - qtyOrder) > 0.001;
  // Chưa tự sửa và số cũ không còn khớp số duyệt → chia lại theo tỷ lệ đề nghị.
  const approvedText = deviates && !approvedTouched && Math.abs(sumQty(parseDepartments(form.approvedText)) - qtyOrder) > 0.001
    ? formatDepartments(defaultApproved(requested, qtyOrder))
    : form.approvedText;
  const approved = parseDepartments(approvedText);
  const approvedOff = deviates && Math.abs(sumQty(approved) - qtyOrder) > 0.001;

  return (
    <form
      className="sq-form"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => saveProposalLineAction(proposalId, line?.id ?? null, {
          ...form,
          approvedText: deviates ? approvedText : "",
          qtyProposed: num(form.qtyProposed) || qtyOrder,
          qtyStock: num(form.qtyStock),
          qtyOrder,
          unitPrice: form.unitPrice ?? 0,
          lineNo: num(form.lineNo),
        }), close);
      }}
    >
      <div className="sq-form-grid">
        <label className="span-1"><span>STT</span><input inputMode="numeric" onChange={set("lineNo")} value={form.lineNo} /></label>
        <label className="span-4"><span>Tên hàng *</span><input autoFocus onChange={set("name")} required value={form.name} /></label>
        <label className="span-1"><span>ĐVT</span><input onChange={set("unit")} value={form.unit} /></label>
        <label><span>SL đề xuất</span><input inputMode="decimal" onChange={set("qtyProposed")} value={form.qtyProposed} /></label>
        <label><span>Tồn</span><input inputMode="decimal" onChange={set("qtyStock")} value={form.qtyStock} /></label>
        <label><span>SL duyệt mua *</span><input inputMode="decimal" onChange={set("qtyOrder")} required value={form.qtyOrder} /></label>
        <label><span>Đơn giá (đã thuế)</span><MoneyInput onValueChange={(unitPrice) => setForm((current) => ({ ...current, unitPrice }))} value={form.unitPrice} /></label>
        <label className="span-2"><span>Dự kiến</span><input disabled value={`${money(qtyOrder * (form.unitPrice ?? 0))} VNĐ`} /></label>
        <label className="span-3">
          <span>Bộ phận đề nghị (vd. HCNS 9 · TCKT 15)</span>
          <textarea onChange={set("departmentsText")} rows={4} value={form.departmentsText} />
          <small className="sq-muted">{requested.map((item) => `${item.department} ${item.qty}`).join(" · ") || "Chưa đọc được bộ phận"}{requested.length ? ` · cộng ${sumQty(requested)}` : ""}</small>
        </label>
        {deviates ? (
          <label className="span-3">
            <span>Sau duyệt theo bộ phận (phải cộng {qtyOrder})</span>
            <textarea onChange={(event) => { setApprovedTouched(true); setForm((current) => ({ ...current, approvedText: event.target.value })); }} rows={4} value={approvedText} />
            {approvedOff ? <small className="sq-warn-inline">Đang cộng {sumQty(approved)}, cần bằng {qtyOrder}</small> : <small className="sq-muted">Đủ/thiếu từng bộ phận tính theo số này</small>}
          </label>
        ) : <div className="span-3" />}
        {deviates ? (
          <label className="span-6"><span>Ghi chú lệch (đề nghị {sumQty(requested)} / duyệt {qtyOrder})</span><input onChange={set("deviationNote")} placeholder={`vd. TGĐ duyệt ${qtyOrder}/${sumQty(requested)}`} value={form.deviationNote} /></label>
        ) : null}
        <label className="span-2">
          <span>Tình trạng mua</span>
          <select onChange={set("purchaseStatus")} value={form.purchaseStatus}>
            <option value="buy">Mua trong quý</option>
            <option value="not_buy">Không mua trong quý</option>
            <option value="not_approved">Chưa được duyệt</option>
          </select>
          {form.purchaseStatus !== "buy" ? <small className="sq-muted">Không tính thiếu, không cộng vào dự kiến</small> : null}
        </label>
        {form.purchaseStatus !== "buy" ? (
          <label className="span-4"><span>Lý do</span><input onChange={set("skipReason")} placeholder="vd. Còn tồn kho đủ dùng / TGĐ chưa duyệt" value={form.skipReason} /></label>
        ) : <div className="span-4" />}
        <label className="span-3"><span>Duyệt</span><textarea onChange={set("approval")} rows={2} value={form.approval} /></label>
        <label className="span-3"><span>Ghi chú</span><textarea onChange={set("note")} rows={2} value={form.note} /></label>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="sq-actions">
        <button className="secondary-button" onClick={close} type="button">Huỷ</button>
        <button className="primary-button" disabled={pending || (approvedOff && form.purchaseStatus === "buy")} type="submit">{pending ? "Đang lưu…" : line ? "Lưu thay đổi" : "Thêm dòng"}</button>
      </div>
    </form>
  );
}

export function ProposalLineActions({ proposalId, line, canDelete }: { proposalId: string; line: ProposalLine; canDelete: boolean }) {
  const { error, pending, run } = useSubmit();
  return (
    <span className="sq-row-actions">
      <Dialog title={`Sửa dòng ${line.lineNo}: ${line.name}`} trigger="Sửa" triggerClass="text-button">
        {(close) => <ProposalLineForm close={close} line={line} nextLineNo={line.lineNo} proposalId={proposalId} />}
      </Dialog>
      {canDelete ? (
        <button
          className="text-button text-danger"
          disabled={pending}
          onClick={() => {
            if (!window.confirm(`Xoá dòng “${line.name}” khỏi đề xuất? Hoá đơn đã ghép với dòng này sẽ thành “ngoài đề xuất”.`)) return;
            run(() => deleteProposalLineAction(line.id));
          }}
          type="button"
        >
          Xoá
        </button>
      ) : null}
      {error ? <small className="sq-warn-inline">{error}</small> : null}
    </span>
  );
}

export function AddProposalLine({ proposalId, nextLineNo }: { proposalId: string; nextLineNo: number }) {
  return (
    <Dialog title="Thêm dòng đề xuất" trigger="+ Thêm dòng" triggerClass="secondary-button">
      {(close) => <ProposalLineForm close={close} nextLineNo={nextLineNo} proposalId={proposalId} />}
    </Dialog>
  );
}

// ---------- Dòng hoá đơn ----------

function InvoiceLineForm({ invoiceId, line, options, close }: { invoiceId: string; line?: InvoiceLine; options: Option[]; close: () => void }) {
  const { error, pending, run } = useSubmit();
  const [form, setForm] = useState({
    name: line?.name ?? "",
    unit: line?.unit ?? "",
    quantity: String(line?.quantity ?? ""),
    unitPriceWithVat: line?.unitPriceWithVat ?? null,
    vat: line?.vatRate === null || line?.vatRate === undefined ? (line ? "" : "8") : String(Math.round(line.vatRate * 100)),
    promotional: line?.promotional ?? false,
    proposalLineId: line?.proposalLineId ?? "",
  });
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const total = num(form.quantity) * (form.promotional ? 0 : form.unitPriceWithVat ?? 0);
  return (
    <form
      className="sq-form"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => saveInvoiceLineAction(invoiceId, line?.id ?? null, {
          name: form.name,
          unit: form.unit,
          quantity: num(form.quantity),
          unitPriceWithVat: form.unitPriceWithVat ?? 0,
          vatRate: form.vat === "" ? null : num(form.vat) / 100,
          promotional: form.promotional,
          proposalLineId: form.proposalLineId || null,
        }), close);
      }}
    >
      <div className="sq-form-grid">
        <label className="span-5"><span>Tên hàng trên hoá đơn *</span><input autoFocus onChange={set("name")} required value={form.name} /></label>
        <label className="span-1"><span>ĐVT</span><input onChange={set("unit")} value={form.unit} /></label>
        <label><span>Số lượng *</span><input inputMode="decimal" onChange={set("quantity")} required value={form.quantity} /></label>
        <label className="span-2"><span>Đơn giá gồm thuế</span><MoneyInput disabled={form.promotional} onValueChange={(unitPriceWithVat) => setForm((current) => ({ ...current, unitPriceWithVat }))} value={form.promotional ? 0 : form.unitPriceWithVat} /></label>
        <label><span>Thuế suất %</span><input inputMode="decimal" onChange={set("vat")} placeholder="8" value={form.vat} /></label>
        <label className="span-2"><span>Thành tiền gồm thuế</span><input disabled value={`${money(total)} VNĐ`} /></label>
        <label className="span-4">
          <span>Ghép với mặt hàng đề xuất</span>
          <select disabled={form.promotional} onChange={set("proposalLineId")} value={form.proposalLineId}>
            <option value="">— Ngoài đề xuất —</option>
            {(["VPP", "DCVS"] as const).map((category) => (
              <optgroup key={category} label={category === "VPP" ? "Văn phòng phẩm" : "Dụng cụ vệ sinh"}>
                {options.filter((option) => option.category === category).map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="span-2 sq-check"><input checked={form.promotional} onChange={(event) => setForm((current) => ({ ...current, promotional: event.target.checked }))} type="checkbox" /> Hàng khuyến mãi (0đ, không tính)</label>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="sq-actions">
        <button className="secondary-button" onClick={close} type="button">Huỷ</button>
        <button className="primary-button" disabled={pending} type="submit">{pending ? "Đang lưu…" : line ? "Lưu thay đổi" : "Thêm dòng"}</button>
      </div>
    </form>
  );
}

export function InvoiceLineActions({ invoiceId, line, options, canDelete }: { invoiceId: string; line: InvoiceLine; options: Option[]; canDelete: boolean }) {
  const { error, pending, run } = useSubmit();
  return (
    <span className="sq-row-actions">
      <Dialog title="Sửa dòng hoá đơn" trigger="Sửa" triggerClass="text-button">
        {(close) => <InvoiceLineForm close={close} invoiceId={invoiceId} line={line} options={options} />}
      </Dialog>
      {canDelete ? (
        <button
          className="text-button text-danger"
          disabled={pending}
          onClick={() => {
            if (!window.confirm(`Xoá dòng “${line.name}” (${line.quantity} ${line.unit}) khỏi hoá đơn?`)) return;
            run(() => deleteInvoiceLineAction(line.id));
          }}
          type="button"
        >
          Xoá
        </button>
      ) : null}
      {error ? <small className="sq-warn-inline">{error}</small> : null}
    </span>
  );
}

export function AddInvoiceLine({ invoiceId, options }: { invoiceId: string; options: Option[] }) {
  return (
    <Dialog title="Thêm dòng hàng vào hoá đơn" trigger="+ Thêm dòng hàng" triggerClass="secondary-button sq-btn-sm">
      {(close) => <InvoiceLineForm close={close} invoiceId={invoiceId} options={options} />}
    </Dialog>
  );
}

export function InvoiceHeaderEdit({ invoice }: { invoice: Pick<Invoice, "id" | "sellerName" | "sellerTaxCode" | "invoiceSerial" | "invoiceNo" | "invoiceDate" | "totalAmount"> }) {
  return (
    <Dialog title="Sửa thông tin hoá đơn" trigger="Sửa" triggerClass="text-button">
      {(close) => <InvoiceHeaderForm close={close} invoice={invoice} />}
    </Dialog>
  );
}

function InvoiceHeaderForm({ invoice, close }: { invoice: Parameters<typeof InvoiceHeaderEdit>[0]["invoice"]; close: () => void }) {
  const { error, pending, run } = useSubmit();
  const [form, setForm] = useState({
    sellerName: invoice.sellerName,
    sellerTaxCode: invoice.sellerTaxCode,
    invoiceSerial: invoice.invoiceSerial,
    invoiceNo: invoice.invoiceNo,
    invoiceDate: invoice.invoiceDate ? invoice.invoiceDate.slice(0, 10) : "",
    totalAmount: (invoice.totalAmount ?? null) as number | null,
  });
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));
  return (
    <form
      className="sq-form"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => saveInvoiceHeaderAction(invoice.id, { ...form, invoiceDate: form.invoiceDate || null, totalAmount: form.totalAmount }), close);
      }}
    >
      <div className="sq-form-grid">
        <label className="span-4"><span>Nhà cung cấp</span><input onChange={set("sellerName")} value={form.sellerName} /></label>
        <label className="span-2"><span>MST</span><input onChange={set("sellerTaxCode")} value={form.sellerTaxCode} /></label>
        <label className="span-2"><span>Ký hiệu</span><input onChange={set("invoiceSerial")} value={form.invoiceSerial} /></label>
        <label className="span-2"><span>Số hoá đơn</span><input onChange={set("invoiceNo")} value={form.invoiceNo} /></label>
        <label className="span-2"><span>Ngày hoá đơn</span><input onChange={set("invoiceDate")} type="date" value={form.invoiceDate} /></label>
        <label className="span-2"><span>Tổng tiền thanh toán</span><MoneyInput onValueChange={(totalAmount) => setForm((current) => ({ ...current, totalAmount }))} value={form.totalAmount} /></label>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="sq-actions">
        <button className="secondary-button" onClick={close} type="button">Huỷ</button>
        <button className="primary-button" disabled={pending} type="submit">{pending ? "Đang lưu…" : "Lưu thay đổi"}</button>
      </div>
    </form>
  );
}
