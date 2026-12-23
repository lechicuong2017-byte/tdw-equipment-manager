"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveCostEntriesAction } from "@/app/(protected)/supplies/quarter-actions";
import { quarterLabel, yearLabel, type CostReport, type CostRow } from "@/lib/supply-quarter/cost-report";

type Draft = { vpp: string; dcvs: string; note: string };
const money = (value: number) => Math.round(value).toLocaleString("vi-VN");
const cell = (value: number | null) => (value === null ? "—" : money(value));
const keyOf = (row: CostRow) => `${row.year}-${row.quarter}`;
const formatInput = (value: string) => {
  const digits = value.replace(/\D/g, "").slice(0, 12);
  return digits ? Number(digits).toLocaleString("vi-VN") : "";
};
const parseInput = (value: string) => (value ? Number(value.replace(/\D/g, "")) : null);
const toDraft = (row: CostRow): Draft => ({
  vpp: row.entry.vpp === null ? "" : money(row.entry.vpp),
  dcvs: row.entry.dcvs === null ? "" : money(row.entry.dcvs),
  note: row.entry.note,
});
const NOTES = ["Có mua mực in màu HĐQT", "Có mua mực in màu HĐQT và ĐHĐCĐ", "Không mua mực in màu HĐQT"];

export function CostReportTable({ report, canEdit }: { report: CostReport; canEdit: boolean }) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Record<string, Draft> | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const rows = report.years.flatMap((item) => item.rows);
  const unclassified = rows.reduce((total, row) => total + row.unclassified, 0);

  const change = (key: string, patch: Partial<Draft>) => setDrafts((current) => (current ? { ...current, [key]: { ...current[key], ...patch } } : current));
  const save = () => startTransition(async () => {
    if (!drafts) return;
    setError("");
    const changed = rows.flatMap((row) => {
      const draft = drafts[keyOf(row)];
      const next = { vpp: parseInput(draft.vpp), dcvs: parseInput(draft.dcvs), note: draft.note.trim() };
      const same = next.vpp === row.entry.vpp && next.dcvs === row.entry.dcvs && next.note === row.entry.note;
      return same ? [] : [{ year: row.year, quarter: row.quarter, ...next }];
    });
    if (changed.length) {
      const result = await saveCostEntriesAction(changed);
      if (!result.ok) { setError(result.error); return; }
      router.refresh();
    }
    setDrafts(null);
  });

  const amount = (row: CostRow, field: "vpp" | "dcvs", label: string) => {
    if (drafts) {
      return (
        <input
          aria-label={`${label} ${quarterLabel(row.year, row.quarter)}`}
          className="sq-input-money"
          inputMode="numeric"
          onChange={(event) => change(keyOf(row), { [field]: formatInput(event.target.value) })}
          placeholder={row.invoice ? money(row.invoice[field]) : ""}
          value={drafts[keyOf(row)][field]}
        />
      );
    }
    return <>{cell(row[field])}{row.entry[field] !== null ? <small className="sq-muted">Nhập tay</small> : null}</>;
  };

  let index = 0;
  return (
    <div className="sq-cost">
      {unclassified ? <p className="sq-warn">Có {money(unclassified)} đ mua ngoài đề xuất chưa biết là VPP hay DCVS, đang cộng tạm vào cột VPP. Ghép dòng hàng ở tab “Mua thực tế”, hoặc sửa số liệu của quý đó.</p> : null}
      <div className="table-wrap">
        <table className="sq-table">
          <thead><tr><th>STT</th><th>Thời gian</th><th className="num">Chi phí văn phòng phẩm<br />(bao gồm mực in)</th><th className="num">Chi phí dụng cụ vệ sinh</th><th className="num">Tổng chi phí (VNĐ)</th><th>Ghi chú</th></tr></thead>
          {report.years.map(({ year, rows: yearRows, sum }) => (
            <tbody key={year}>
              {yearRows.map((row) => (
                <tr key={keyOf(row)}>
                  <td>{++index}</td>
                  <td><strong>{quarterLabel(row.year, row.quarter)}</strong></td>
                  <td className="num">{amount(row, "vpp", "Chi phí văn phòng phẩm")}</td>
                  <td className="num">{amount(row, "dcvs", "Chi phí dụng cụ vệ sinh")}</td>
                  <td className="num"><strong>{cell(row.total)}</strong></td>
                  <td>{drafts ? <input aria-label={`Ghi chú ${quarterLabel(row.year, row.quarter)}`} className="sq-cost-note" list="sq-cost-notes" maxLength={500} onChange={(event) => change(keyOf(row), { note: event.target.value })} value={drafts[keyOf(row)].note} /> : row.note}</td>
                </tr>
              ))}
              {report.period.quarter ? null : (
                <tr className="sq-cost-year"><td /><td>{yearLabel(year)}</td><td className="num">{money(sum.vpp)}</td><td className="num">{money(sum.dcvs)}</td><td className="num">{money(sum.total)}</td><td /></tr>
              )}
            </tbody>
          ))}
          <tfoot><tr><td /><td>Tổng cộng</td><td className="num">{money(report.total.vpp)}</td><td className="num">{money(report.total.dcvs)}</td><td className="num">{money(report.total.total)}</td><td /></tr></tfoot>
        </table>
      </div>
      <datalist id="sq-cost-notes">{NOTES.map((note) => <option key={note} value={note} />)}</datalist>
      {error ? <p className="sq-warn" role="alert">{error}</p> : null}
      <div className="sq-cost-actions">
        <p className="sq-muted">Số tiền gồm thuế, lấy từ hoá đơn đã nhập. Quý chưa có hoá đơn trong phần mềm thì nhập tay; xoá trống ô nhập tay để quay về số theo hoá đơn.</p>
        {canEdit ? (drafts ? (
          <>
            <button className="secondary-button" disabled={pending} onClick={() => { setDrafts(null); setError(""); }} type="button">Huỷ</button>
            <button className="primary-button" disabled={pending} onClick={save} type="button">{pending ? "Đang lưu…" : "Lưu số liệu"}</button>
          </>
        ) : <button className="secondary-button" onClick={() => setDrafts(Object.fromEntries(rows.map((row) => [keyOf(row), toDraft(row)])))} type="button">Sửa số liệu / ghi chú</button>) : null}
      </div>
    </div>
  );
}
