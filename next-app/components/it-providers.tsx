"use client";
// Danh sách nhà cung cấp dùng chung cho các form CNTT và phần quản lý trong Danh mục.
import { createContext, useContext, useState, type ReactNode } from "react";
import Link from "next/link";
import { deleteItProvider, saveItProvider } from "@/app/(protected)/it-costs/actions";
import { ConfirmAction, ModalTrigger } from "@/components/app-modal";
import { ActionSuccessContext, useActionToast } from "@/components/action-toast";
import type { ItProvider } from "@/lib/it-providers";

const ProvidersContext = createContext<ItProvider[]>([]);
export const useItProviders = () => useContext(ProvidersContext);
export function ItProvidersProvider({ providers, children }: { providers: ItProvider[]; children: ReactNode }) {
  return <ProvidersContext.Provider value={providers}>{children}</ProvidersContext.Provider>;
}

const NEW = "__new__";
/** Chọn nhà cung cấp trong danh sách hoặc gõ tên mới; tên mới tự vào danh mục khi lưu. */
export function ItProviderField({ value, onChange, name, required, className, label = "Nhà cung cấp" }: {
  value: string; onChange?: (value: string) => void; name?: string; required?: boolean; className?: string; label?: string;
}) {
  const providers = useItProviders();
  const [text, setText] = useState(value), [typing, setTyping] = useState(false);
  const current = onChange ? value : text;
  const set = (v: string) => { setText(v); onChange?.(v); };
  const known = providers.some((p) => p.name === current);
  const input = <input name={name} required={required} maxLength={200} value={current} onChange={(e) => set(e.target.value)} />;
  if (!providers.length) return <label className={className}>{label}{input}</label>;
  return (
    <label className={className}>
      {label}
      <select name={typing ? undefined : name} required={required && !typing} value={typing ? NEW : current}
        onChange={(e) => { const isNew = e.target.value === NEW; setTyping(isNew); set(isNew ? "" : e.target.value); }}>
        <option value="">Chọn nhà cung cấp</option>
        {current && !known && !typing ? <option value={current}>{current} (mới)</option> : null}
        {providers.filter((p) => p.active || p.name === current).map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
        <option value={NEW}>+ Nhà cung cấp mới…</option>
      </select>
      {typing ? (
        <input name={name} required={required} maxLength={200} value={current} autoFocus aria-label="Tên nhà cung cấp mới" placeholder="Tên nhà cung cấp mới" onChange={(e) => set(e.target.value)} />
      ) : null}
    </label>
  );
}

function ItProviderForm({ initial }: { initial?: ItProvider }) {
  const providers = useItProviders(), success = useContext(ActionSuccessContext), { showToast } = useActionToast();
  const [pending, setPending] = useState(false), [error, setError] = useState(""), [mergeInto, setMergeInto] = useState("");
  async function submit(form: FormData) {
    setPending(true); setError("");
    try {
      const text = (key: string) => String(form.get(key) ?? initial?.[key as "name"] ?? "");
      const r = await saveItProvider({
        id: initial?.id ?? "", version: initial?.version ?? 1, name: text("name"), tax_code: text("tax_code"), contact: text("contact"), note: text("note"),
        active: mergeInto ? true : form.get("active") === "on", merge_into: mergeInto,
      });
      if (r.error) return setError(r.error);
      showToast(r.success || "Đã lưu.");
      success();
    } catch {
      setError("Kết nối gián đoạn. Dữ liệu nhập vẫn được giữ, bạn có thể thử lại.");
    } finally { setPending(false); }
  }
  return (
    <form className="it-form" onSubmit={(e) => { e.preventDefault(); if (!pending) void submit(new FormData(e.currentTarget)); }}>
      <fieldset disabled={pending}>
        <div className="it-fields">
          <label className="it-span-2">Tên nhà cung cấp<input name="name" required maxLength={200} defaultValue={initial?.name} disabled={!!mergeInto} /></label>
          <label>Mã số thuế<input name="tax_code" maxLength={20} defaultValue={initial?.tax_code} disabled={!!mergeInto} /></label>
          <label>Liên hệ<input name="contact" maxLength={300} placeholder="Người phụ trách, điện thoại, email" defaultValue={initial?.contact} disabled={!!mergeInto} /></label>
        </div>
        <label>Ghi chú<textarea name="note" maxLength={2000} defaultValue={initial?.note} disabled={!!mergeInto} /></label>
        {!mergeInto ? <label className="it-checkbox"><input name="active" type="checkbox" defaultChecked={initial?.active ?? true} />Đang sử dụng</label> : null}
        {initial && providers.length > 1 ? (
          <label>
            Bị trùng? Gộp vào nhà cung cấp khác
            <select value={mergeInto} onChange={(e) => setMergeInto(e.target.value)}>
              <option value="">Không gộp</option>
              {providers.filter((p) => p.id !== initial.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        ) : null}
        {mergeInto ? <p className="it-notice">Mọi khoản chi, dịch vụ và chứng từ của “{initial?.name}” sẽ chuyển sang nhà cung cấp đã chọn, rồi tên này bị xóa khỏi danh sách. Không hoàn tác được.</p> : null}
        {initial && !mergeInto ? <p className="muted">Đổi tên sẽ đổi luôn trên các khoản chi, dịch vụ và chứng từ đã lưu.</p> : null}
      </fieldset>
      <p className="form-error" role={error ? "alert" : undefined}>{error}</p>
      <div className="it-form-footer">
        <p>Thông tin được lưu sau khi bạn xác nhận.</p>
        <button className="primary-button" type="submit" disabled={pending}>{pending ? "Đang lưu…" : mergeInto ? "Gộp nhà cung cấp" : "Lưu nhà cung cấp"}</button>
      </div>
    </form>
  );
}

function DeleteProvider({ provider }: { provider: ItProvider }) {
  const { showToast } = useActionToast();
  return (
    <ConfirmAction
      title="Xóa nhà cung cấp này?" triggerAriaLabel={`Xóa ${provider.name}`}
      fields={{ id: provider.id, version: provider.version }}
      description={`Xóa “${provider.name}” khỏi danh sách. Nhà cung cấp này chưa được dùng ở khoản chi, dịch vụ hay chứng từ nào.`}
      action={async (form) => {
        const r = await deleteItProvider(form);
        if (r.success) showToast(r.success);
        return r;
      }}
    />
  );
}

export function ItProviderPanel() {
  const providers = useItProviders();
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>Nhà cung cấp ({providers.length})</h2>
        <ModalTrigger title="Thêm nhà cung cấp" triggerLabel="+ Nhà cung cấp"><ItProviderForm /></ModalTrigger>
      </div>
      <p className="muted">Nhà cung cấp mới trên hóa đơn tự vào danh sách này khi lưu. Hóa đơn có mã số thuế trùng thì dùng đúng tên đã đặt ở đây.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Nhà cung cấp</th><th>Mã số thuế</th><th>Dịch vụ</th><th>Khoản chi</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
          <tbody>
            {providers.map((p) => (
              <tr key={p.id}>
                <td><strong>{p.name}</strong>{p.contact ? <small>{p.contact}</small> : null}</td>
                <td>{p.tax_code || "—"}</td>
                <td>{p.services}</td>
                <td>{p.entries}</td>
                <td>{p.active ? "Đang sử dụng" : "Ngừng sử dụng"}</td>
                <td>
                  <div className="it-row-actions">
                    {p.entries ? <Link className="text-button" href={`/it-costs?tab=costs&year=&provider=${encodeURIComponent(p.name)}`}>Xem chi phí</Link> : null}
                    <ModalTrigger title="Sửa nhà cung cấp" triggerLabel="Sửa" triggerClassName="text-button"><ItProviderForm initial={p} /></ModalTrigger>
                    {!p.entries && !p.services && !p.documents ? <DeleteProvider provider={p} /> : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!providers.length ? <p className="muted">Chưa có nhà cung cấp nào.</p> : null}
    </section>
  );
}
