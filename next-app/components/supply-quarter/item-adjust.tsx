"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { assignLineAction, setPurchaseStatusAction, updateLineAction } from "@/app/(protected)/supplies/quarter-actions";
import { MatchSelect } from "@/components/supply-quarter/match-select";
import { MoneyInput } from "@/components/money-input";

export type AdjustLine = {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  price: number;
  invoiceLabel: string;
  currentId: string | null;
  currentName: string;
  /** Mặt hàng đang ghép đang dư bao nhiêu (>0 = dư, lấy bớt không làm nó thiếu). */
  currentSurplus: number;
  suggestQty: number;
  sameFamily: boolean;
};

export type AdjustItem = {
  id: string;
  purchaseStatus: "buy" | "not_buy" | "not_approved";
  skipReason: string;
  name: string;
  unit: string;
  qtyOrder: number;
  bought: number;
  matched: AdjustLine[];
  suggestions: AdjustLine[];
};

type Option = { id: string; name: string; category: string };

const money = (value: number) => Math.round(value).toLocaleString("vi-VN");
const qty = (value: number) => Number(value.toFixed(2)).toLocaleString("vi-VN");

function MatchedLine({ line, options }: { line: AdjustLine; options: Option[] }) {
  const router = useRouter();
  const [quantity, setQuantity] = useState(String(line.quantity));
  const [price, setPrice] = useState<number | null>(line.price);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const changed = Number(quantity) !== line.quantity || Number(price) !== line.price;
  return (
    <tr>
      <td><strong>{line.name}</strong><small className="sq-muted">{line.invoiceLabel}</small></td>
      <td className="num"><input aria-label="Số lượng" className="sq-input-num" min={0} onChange={(event) => setQuantity(event.target.value)} step="any" type="number" value={quantity} /></td>
      <td className="num"><MoneyInput aria-label="Đơn giá gồm thuế" className="sq-input-money" onValueChange={setPrice} value={price} /></td>
      <td className="num">{money(Number(quantity) * Number(price))}</td>
      <td>
        {changed ? (
          <button
            className="primary-button sq-btn-sm"
            disabled={pending || !(Number(quantity) > 0)}
            onClick={() => startTransition(async () => {
              setError("");
              const result = await updateLineAction(line.id, Number(quantity), Number(price));
              if (!result.ok) setError(result.error);
              else router.refresh();
            })}
            type="button"
          >
            Lưu SL/giá
          </button>
        ) : null}
        <MatchSelect lineId={line.id} options={options} quantity={line.quantity} value={line.currentId} />
        {error ? <small className="sq-warn-inline">{error}</small> : null}
      </td>
    </tr>
  );
}

function SuggestionLine({ line, targetId, unit }: { line: AdjustLine; targetId: string; unit: string }) {
  const router = useRouter();
  const [quantity, setQuantity] = useState(String(line.suggestQty));
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <tr>
      <td>
        <strong>{line.name}</strong>
        <small className="sq-muted">{line.invoiceLabel} · {qty(line.quantity)} {line.unit} · {money(line.price)} đ</small>
      </td>
      <td>
        {line.currentId ? <>Đang ghép: <strong>{line.currentName}</strong></> : <span className="sq-muted">Ngoài đề xuất</span>}
        {line.currentId && line.currentSurplus > 0 ? <small className="sq-ok-inline">đang dư {qty(line.currentSurplus)} — lấy bớt không làm thiếu</small> : null}
        {line.currentId && line.currentSurplus <= 0 ? <small className="sq-warn-inline">lấy sang sẽ làm mặt hàng đó thiếu</small> : null}
      </td>
      <td className="num">
        <input aria-label="Số lượng lấy" className="sq-input-num" max={line.quantity} min={0} onChange={(event) => setQuantity(event.target.value)} step="any" type="number" value={quantity} />
        <small className="sq-muted">/ {qty(line.quantity)} {unit}</small>
      </td>
      <td>
        <button
          className="secondary-button sq-btn-sm"
          disabled={pending || !(Number(quantity) > 0 && Number(quantity) <= line.quantity)}
          onClick={() => startTransition(async () => {
            setError("");
            const result = await assignLineAction(line.id, targetId, Number(quantity));
            if (!result.ok) setError(result.error);
            else router.refresh();
          })}
          type="button"
        >
          {pending ? "Đang ghép…" : Number(quantity) < line.quantity ? `Tách ${quantity} & ghép vào đây` : "Ghép vào đây"}
        </button>
        {error ? <small className="sq-warn-inline">{error}</small> : null}
      </td>
    </tr>
  );
}

function PurchaseStatusPicker({ item }: { item: AdjustItem }) {
  const router = useRouter();
  const [status, setStatus] = useState(item.purchaseStatus);
  const [reason, setReason] = useState(item.skipReason);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const changed = status !== item.purchaseStatus || (status !== "buy" && reason !== item.skipReason);
  return (
    <div className="sq-buy-picker">
      <span className="sq-segment" role="group" aria-label="Tình trạng mua">
        {([["buy", "Mua trong quý"], ["not_buy", "Không mua trong quý"], ["not_approved", "Chưa được duyệt"]] as const).map(([value, label]) => (
          <button className={status === value ? "is-active" : ""} disabled={pending} key={value} onClick={() => setStatus(value)} type="button">{label}</button>
        ))}
      </span>
      {status !== "buy" ? (
        <input aria-label="Lý do" className="sq-buy-reason-input" maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="Lý do (tuỳ chọn), vd. còn tồn đủ dùng" value={reason} />
      ) : null}
      {status !== "buy" ? <small className="sq-muted">Không tính thiếu và không cộng vào chi phí dự kiến của quý (nếu đã có hoá đơn ghép thì vẫn đối chiếu bình thường).</small> : null}
      {changed ? (
        <button
          className="primary-button sq-btn-sm"
          disabled={pending}
          onClick={() => startTransition(async () => {
            setError("");
            const result = await setPurchaseStatusAction(item.id, status, reason);
            if (!result.ok) setError(result.error);
            else router.refresh();
          })}
          type="button"
        >
          {pending ? "Đang lưu…" : "Lưu tình trạng"}
        </button>
      ) : null}
      {error ? <small className="sq-warn-inline">{error}</small> : null}
    </div>
  );
}

/** Nút "Điều chỉnh" trên mỗi mặt hàng: sửa dòng hoá đơn đã ghép, lấy hàng từ dòng cùng loại. */
export function ItemAdjust({ item, options }: { item: AdjustItem; options: Option[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const need = item.qtyOrder - item.bought;
  return (
    <>
      <button className="text-button sq-adjust-btn" onClick={() => dialog.current?.showModal()} type="button">Điều chỉnh{item.suggestions.length && need > 0 ? ` · ${item.suggestions.length} gợi ý` : ""}</button>
      <dialog className="sq-dialog" ref={dialog} onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
        <div className="sq-dialog-body">
          <header>
            <div>
              <p className="eyebrow">ĐIỀU CHỈNH MẶT HÀNG</p>
              <h3>{item.name}</h3>
              <p className="sq-muted">
                Duyệt mua {qty(item.qtyOrder)} {item.unit} · đã ghép {qty(item.bought)} ·{" "}
                {need > 0 ? <span className="sq-text-warn">còn thiếu {qty(need)}</span> : need < 0 ? <span>dư {qty(-need)}</span> : <span>đủ</span>}
              </p>
            </div>
            <button aria-label="Đóng" className="text-button" onClick={() => dialog.current?.close()} type="button">✕</button>
          </header>

          <PurchaseStatusPicker item={item} />

          <h4>Dòng hoá đơn đang ghép ({item.matched.length})</h4>
          {item.matched.length ? (
            <div className="table-wrap">
              <table className="sq-table sq-table--compact">
                <thead><tr><th>Hàng trên hoá đơn</th><th className="num">SL</th><th className="num">Đơn giá gồm thuế</th><th className="num">Thành tiền</th><th>Ghép với / tách</th></tr></thead>
                <tbody>{item.matched.map((line) => <MatchedLine key={`${line.id}-${line.quantity}-${line.price}`} line={line} options={options} />)}</tbody>
              </table>
            </div>
          ) : <p className="sq-muted">Chưa có dòng hoá đơn nào ghép với mặt hàng này.</p>}

          <h4>Gợi ý từ hoá đơn trong quý</h4>
          <p className="sq-muted">Các dòng cùng loại hoặc tên gần giống. Nhập số lượng muốn lấy — lấy một phần thì hệ thống tự tách dòng.</p>
          {item.suggestions.length ? (
            <div className="table-wrap">
              <table className="sq-table sq-table--compact">
                <thead><tr><th>Hàng trên hoá đơn</th><th>Hiện tại</th><th className="num">Lấy</th><th /></tr></thead>
                <tbody>{item.suggestions.map((line) => <SuggestionLine key={`${line.id}-${line.quantity}-${line.currentId}`} line={line} targetId={item.id} unit={line.unit} />)}</tbody>
              </table>
            </div>
          ) : <p className="sq-muted">Không thấy dòng hoá đơn nào cùng loại trong quý này.</p>}
        </div>
      </dialog>
    </>
  );
}
