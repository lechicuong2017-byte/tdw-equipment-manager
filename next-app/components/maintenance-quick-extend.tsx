"use client";

import { useActionState, useEffect, useState } from "react";
import {
  extendMaintenancePlan,
  type MaintenanceFormState,
} from "@/app/(protected)/maintenance/actions";
import { ActionStateToast } from "@/components/action-toast";
import { AppModal } from "@/components/app-modal";
import { formatDate } from "@/lib/format";
import { addDays, maintenanceAddMonths, nextMaintenanceDueDate } from "@/lib/maintenance-schedule";

const initialState: MaintenanceFormState = {};

export function MaintenanceQuickExtend({
  assetLabel,
  batchPeers,
  frequencyLabel,
  plan,
  today,
}: {
  assetLabel: string;
  /** Số thiết bị cùng đợt đang có cùng hạn (gồm cả kế hoạch này) */
  batchPeers: number;
  frequencyLabel: string;
  plan: { id: string; title: string; frequency: string; next_due_date: string };
  today: string;
}) {
  const currentDue = plan.next_due_date.slice(0, 10);
  const isOverdue = currentDue < today;
  // Quá hạn thì cộng từ hôm nay để hạn mới không rơi vào quá khứ.
  const base = isOverdue ? today : currentDue;
  const from = isOverdue ? "từ hôm nay" : "từ hạn hiện tại";
  const cycleDate = nextMaintenanceDueDate(currentDue, plan.frequency, today);
  const options = [
    ...(cycleDate ? [{ key: "cycle", label: "Sang kỳ kế tiếp", hint: frequencyLabel, date: cycleDate }] : []),
    { key: "week", label: "Thêm 1 tuần", hint: from, date: addDays(base, 7) },
    { key: "month", label: "Thêm 1 tháng", hint: from, date: maintenanceAddMonths(base, 1) },
  ];

  const [state, action, pending] = useActionState(extendMaintenancePlan, initialState);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState(options[0].key);
  const [customDate, setCustomDate] = useState("");
  const nextDue = choice === "custom"
    ? customDate
    : options.find((item) => item.key === choice)?.date ?? "";

  useEffect(() => {
    if (state.success) setOpen(false);
  }, [state]);

  return (
    <>
      <ActionStateToast state={state} />
      <button
        aria-label={`Gia hạn nhanh ${plan.title}`}
        className={`quick-extend-button ${isOverdue ? "is-overdue" : ""}`}
        onClick={() => {
          setChoice(options[0].key);
          setCustomDate("");
          setOpen(true);
        }}
        type="button"
      >
        Gia hạn
      </button>
      <AppModal
        description={`${plan.title} · ${assetLabel}`}
        eyebrow="GIA HẠN NHANH"
        onClose={() => setOpen(false)}
        open={open}
        size="small"
        title="Gia hạn kế hoạch bảo trì"
      >
        <form action={action} className="data-form compact-form">
          <input name="id" type="hidden" value={plan.id} />
          <input name="current_due_date" type="hidden" value={currentDue} />
          <input name="next_due_date" type="hidden" value={nextDue} />
          <p className="quick-extend-current">
            Hạn hiện tại: <strong className={isOverdue ? "text-danger" : ""}>{formatDate(currentDue)}</strong>
          </p>
          <fieldset className="quick-extend-options">
            <legend>Hạn mới</legend>
            {options.map((item) => (
              <label key={item.key}>
                <input
                  checked={choice === item.key}
                  name="extend_choice"
                  onChange={() => setChoice(item.key)}
                  type="radio"
                  value={item.key}
                />
                <span><strong>{item.label}</strong><small>{item.hint}</small></span>
                <b>{formatDate(item.date)}</b>
              </label>
            ))}
            <label>
              <input
                checked={choice === "custom"}
                name="extend_choice"
                onChange={() => setChoice("custom")}
                type="radio"
                value="custom"
              />
              <span><strong>Chọn ngày khác</strong></span>
              <input
                aria-label="Hạn mới tự chọn"
                min={isOverdue ? today : addDays(currentDue, 1)}
                onChange={(event) => {
                  setChoice("custom");
                  setCustomDate(event.target.value);
                }}
                required={choice === "custom"}
                type="date"
                value={customDate}
              />
            </label>
          </fieldset>
          {batchPeers > 1 ? (
            <label className="maintenance-repeat-toggle maintenance-batch-toggle">
              <input name="apply_to_batch" type="checkbox" value="true" />
              <span>
                <strong>Gia hạn cả đợt</strong>
                <small>Áp dụng cho {batchPeers} thiết bị cùng đợt, cùng hạn {formatDate(currentDue)}.</small>
              </span>
            </label>
          ) : null}
          <p className="quick-extend-note">
            Gia hạn chỉ dời ngày đến hạn. Nếu đã bảo trì xong, hãy dùng “+ Nhật ký bảo trì” để lưu lịch sử.
          </p>
          {state.error ? <p className="form-error" role="alert">{state.error}</p> : null}
          <div className="modal-actions">
            <button className="secondary-button" onClick={() => setOpen(false)} type="button">Hủy</button>
            <button className="primary-button" disabled={pending || !nextDue} type="submit">
              {pending ? "Đang lưu…" : nextDue ? `Gia hạn đến ${formatDate(nextDue)}` : "Gia hạn"}
            </button>
          </div>
        </form>
      </AppModal>
    </>
  );
}
