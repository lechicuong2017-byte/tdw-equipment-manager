"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { startBackup, updateSchedule } from "./actions";

type Result = { error?: string; success?: string };
type Part = "database" | "source" | "files";

const parts: { value: Part; label: string; hint: string }[] = [
  { value: "database", label: "Cơ sở dữ liệu", hint: "Toàn bộ bảng và dữ liệu (.sql.gz)" },
  { value: "source", label: "Mã nguồn", hint: "Ảnh chụp GitHub đúng phiên bản đang chạy" },
  { value: "files", label: "File đính kèm", hint: "Ảnh thiết bị, chứng từ, hồ sơ xe" },
];

function Message({ state }: { state: Result }) {
  if (state.error) return <p className="form-error" role="alert">{state.error}</p>;
  if (state.success) return <p className="bk-ok" role="status">{state.success}</p>;
  return null;
}

function PartChecks({ selected, name = "parts" }: { selected: Part[]; name?: string }) {
  return (
    <div className="bk-parts">
      {parts.map((part) => (
        <label className="bk-part" key={part.value}>
          <input defaultChecked={selected.includes(part.value)} name={name} type="checkbox" value={part.value} />
          <span>
            <strong>{part.label}</strong>
            <small>{part.hint}</small>
          </span>
        </label>
      ))}
    </div>
  );
}

export function StartBackupForm({ running }: { running: boolean }) {
  const [state, action, pending] = useActionState<Result, FormData>(startBackup, {});
  return (
    <form action={action} className="bk-form">
      <PartChecks selected={["database", "source", "files"]} />
      <button className="primary-button" disabled={pending || running} type="submit">
        {running ? "Đang sao lưu…" : pending ? "Đang bắt đầu…" : "Sao lưu ngay"}
      </button>
      <Message state={state} />
    </form>
  );
}

export function ScheduleForm({
  schedule,
}: {
  schedule: { enabled: boolean; frequency: "daily" | "weekly"; hour: number; weekday: number; parts: Part[] };
}) {
  const [state, action, pending] = useActionState<Result, FormData>(updateSchedule, {});
  const [frequency, setFrequency] = useState(schedule.frequency);
  const [enabled, setEnabled] = useState(schedule.enabled);
  const weekdays = ["Chủ nhật", "Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy"];
  return (
    <form action={action} className="bk-form">
      <label className="bk-switch">
        <input checked={enabled} name="enabled" onChange={(event) => setEnabled(event.target.checked)} type="checkbox" />
        <span className="bk-switch-track" aria-hidden="true"><span /></span>
        <strong>{enabled ? "Đang bật sao lưu tự động" : "Sao lưu tự động đang tắt"}</strong>
      </label>
      <div className={`bk-schedule-grid ${enabled ? "" : "is-disabled"}`}>
        <label>
          Tần suất
          <select name="frequency" onChange={(event) => setFrequency(event.target.value as "daily" | "weekly")} value={frequency}>
            <option value="daily">Hằng ngày</option>
            <option value="weekly">Hằng tuần</option>
          </select>
        </label>
        {frequency === "weekly" ? (
          <label>
            Vào ngày
            <select defaultValue={schedule.weekday} name="weekday">
              {weekdays.map((day, index) => <option key={day} value={index}>{day}</option>)}
            </select>
          </label>
        ) : <input name="weekday" type="hidden" value={schedule.weekday} />}
        <label>
          Lúc (giờ Việt Nam)
          <select defaultValue={schedule.hour} name="hour">
            {Array.from({ length: 24 }, (_, hour) => (
              <option key={hour} value={hour}>{String(hour).padStart(2, "0")}:00</option>
            ))}
          </select>
        </label>
      </div>
      <PartChecks selected={schedule.parts} />
      <button className="secondary-button" disabled={pending} type="submit">{pending ? "Đang lưu…" : "Lưu lịch"}</button>
      <Message state={state} />
    </form>
  );
}

/** Tự làm mới trang trong lúc có bản sao lưu đang chạy. */
export function AutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}
