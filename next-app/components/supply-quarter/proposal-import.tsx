"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { previewProposal, saveProposalAction } from "@/app/(protected)/supplies/quarter-actions";
import { parseDepartments } from "@/lib/supply-quarter/matching";
import { defaultApproved, formatDepartments, lineWarnings, sumQty } from "@/lib/supply-quarter/proposal-line";
import type { ProposalDraft } from "@/lib/supply-quarter/proposal-xlsx";

const money = (value: number) => Math.round(value).toLocaleString("vi-VN");

export function ProposalImport({
  defaultYear,
  defaultQuarter,
  existing,
}: {
  defaultYear: number;
  defaultQuarter: number;
  existing: string[]; // "2026-4-VPP"
}) {
  const router = useRouter();
  const [year, setYear] = useState(defaultYear);
  const [quarter, setQuarter] = useState(defaultQuarter);
  const [category, setCategory] = useState<"VPP" | "DCVS">("VPP");
  const [draft, setDraft] = useState<ProposalDraft | null>(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  const years = useMemo(() => {
    const now = new Date().getFullYear();
    return Array.from({ length: 5 }, (_, index) => now + 1 - index);
  }, []);
  const replaces = existing.includes(`${year}-${quarter}-${category}`);

  const onFile = (file: File | undefined) => {
    setError("");
    setMessage("");
    setDraft(null);
    if (!file) return;
    setFileName(file.name);
    const data = new FormData();
    data.set("file", file);
    startTransition(async () => {
      const result = await previewProposal(data);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const parsed = result.data!;
      setDraft(parsed);
      if (parsed.category) setCategory(parsed.category);
      if (parsed.yearHint) setYear(parsed.yearHint);
      if (parsed.quarterHint) setQuarter(parsed.quarterHint);
    });
  };

  // Dòng nào người dùng đã tự sửa phân bổ theo số duyệt thì không chia lại tự động nữa.
  const [manualSplit, setManualSplit] = useState<Set<number>>(new Set());

  const updateLine = (index: number, patch: Partial<ProposalDraft["lines"][number]>) => {
    const manual = patch.approvedText !== undefined ? true : manualSplit.has(index);
    if (patch.approvedText !== undefined && !manualSplit.has(index)) setManualSplit((current) => new Set(current).add(index));
    setDraft((current) => {
      if (!current) return current;
      const lines = current.lines.map((line, i) => {
        if (i !== index) return line;
        const next = { ...line, ...patch };
        if (patch.departmentsText !== undefined) next.allocations = parseDepartments(patch.departmentsText);
        if (patch.approvedText !== undefined) next.approved = parseDepartments(patch.approvedText);
        else if (!manual && (patch.departmentsText !== undefined || patch.qtyOrder !== undefined)) {
          next.approved = defaultApproved(next.allocations, next.qtyOrder);
          next.approvedText = formatDepartments(next.approved);
        }
        next.warnings = lineWarnings({ ...next, requested: next.allocations });
        next.estCost = next.unitPrice * next.qtyOrder;
        return next;
      });
      return { ...current, lines, totalEstimated: lines.reduce((sum, line) => sum + line.estCost, 0) };
    });
  };

  const resetSplit = (index: number) => {
    setManualSplit((current) => {
      const next = new Set(current);
      next.delete(index);
      return next;
    });
    setDraft((current) => {
      if (!current) return current;
      const lines = current.lines.map((line, i) => {
        if (i !== index) return line;
        const approved = defaultApproved(line.allocations, line.qtyOrder);
        const next = { ...line, approved, approvedText: formatDepartments(approved) };
        return { ...next, warnings: lineWarnings({ ...next, requested: next.allocations }) };
      });
      return { ...current, lines };
    });
  };

  const deviates = (line: ProposalDraft["lines"][number]) =>
    line.allocations.length > 0 && Math.abs(sumQty(line.allocations) - line.qtyOrder) > 0.001;

  const save = () => {
    if (!draft) return;
    const missingNotes = draft.lines.filter((line) => line.purchaseStatus === "buy" && deviates(line) && !line.deviationNote.trim()).length;
    if (missingNotes && !window.confirm(`${missingNotes} dòng lệch số lượng chưa có ghi chú lý do. Vẫn lưu?`)) return;
    if (replaces && !window.confirm(`Quý ${quarter}/${year} đã có đề xuất ${category}. Thay bằng file này?`)) return;
    setError("");
    startTransition(async () => {
      const result = await saveProposalAction({ year, quarter, category, fileName, draft });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(result.message ?? "Đã lưu.");
      setDraft(null);
      router.push(`/supplies?section=proposals&year=${year}&quarter=${quarter}&cat=${category}`);
      router.refresh();
    });
  };

  const warningCount = draft?.lines.filter((line) => line.purchaseStatus === "buy" && line.warnings.length).length ?? 0;
  const skippedLines = draft?.lines.filter((line) => line.purchaseStatus !== "buy") ?? [];
  const skippedCost = skippedLines.reduce((sum, line) => sum + line.estCost, 0);
  const deviationCount = draft?.lines.filter((line) => line.purchaseStatus === "buy" && deviates(line)).length ?? 0;

  return (
    <div className="sq-import">
      <div className="sq-import-controls">
        <label>
          <span>Năm</span>
          <select onChange={(event) => setYear(Number(event.target.value))} value={year}>
            {years.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <label>
          <span>Quý</span>
          <select onChange={(event) => setQuarter(Number(event.target.value))} value={quarter}>
            {[1, 2, 3, 4].map((item) => <option key={item} value={item}>Quý {item}</option>)}
          </select>
        </label>
        <label>
          <span>Loại</span>
          <select onChange={(event) => setCategory(event.target.value as "VPP" | "DCVS")} value={category}>
            <option value="VPP">Văn phòng phẩm (VPP)</option>
            <option value="DCVS">Dụng cụ vệ sinh (DCVS)</option>
          </select>
        </label>
        <label className="sq-file">
          <span>File tổng hợp (.xlsx)</span>
          <input accept=".xlsx" disabled={pending} onChange={(event) => onFile(event.target.files?.[0])} type="file" />
        </label>
      </div>
      {pending && !draft ? <p className="sq-hint">Đang đọc file…</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {message ? <p className="sq-ok" role="status">{message}</p> : null}

      {draft ? (
        <div className="sq-preview">
          <div className="sq-preview-head">
            <div>
              <strong>{draft.lines.length} mặt hàng · dự kiến {money(draft.totalEstimated - skippedCost)} đ</strong>
              {skippedLines.length ? <small className="sq-muted">Không tính {skippedLines.length} dòng không mua / chưa duyệt ({money(skippedCost)} đ)</small> : null}
              <small>
                {[draft.docNo && `Số ${draft.docNo}`, draft.proposedOn && `ngày ${draft.proposedOn.split("-").reverse().join("/")}`, draft.requester && `đề nghị: ${draft.requester}`, draft.approver && `duyệt: ${draft.approver}`].filter(Boolean).join(" · ")}
              </small>
            </div>
            {replaces ? <span className="sq-badge sq-badge--warn">Sẽ thay đề xuất {category} đã có của Q{quarter}/{year}</span> : null}
          </div>
          {draft.warnings.map((item) => <p className="sq-warn" key={item}>⚠️ {item}</p>)}
          {deviationCount ? (
            <p className={warningCount ? "sq-warn" : "sq-info"}>
              {warningCount ? "⚠️" : "ℹ️"} {deviationCount} dòng có tổng bộ phận đề nghị khác số duyệt mua. Hệ thống đã chia số duyệt cho các bộ phận theo tỷ lệ đề nghị — sửa ô
              “Sau duyệt” nếu TGĐ duyệt cụ thể cho bộ phận nào, và ghi lý do vào ô “Ghi chú lệch”. Đủ/thiếu sẽ tính theo số sau duyệt.
            </p>
          ) : null}
          {warningCount > deviationCount ? <p className="sq-warn">⚠️ Có dòng chưa đọc được bộ phận — sửa ô “Bộ phận đề nghị” (vd. <code>HCNS 9 TCKT 15</code>).</p> : null}
          <div className="table-wrap">
            <table className="sq-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Tên hàng</th>
                  <th>ĐVT</th>
                  <th className="num">SL duyệt mua</th>
                  <th>Bộ phận đề nghị</th>
                  <th className="num">Đơn giá (đã thuế)</th>
                  <th className="num">Dự kiến</th>
                </tr>
              </thead>
              <tbody>
                {draft.lines.map((line, index) => (
                  <tr className={line.purchaseStatus !== "buy" ? "is-skipped" : line.warnings.length ? "has-warning" : deviates(line) ? "has-deviation" : ""} key={`${line.lineNo}-${index}`}>
                    <td>{line.lineNo}</td>
                    <td>
                      <strong>{line.name}</strong>
                      {line.approval ? <small className="sq-muted">{line.approval}</small> : null}
                      {line.purchaseStatus === "buy" ? line.warnings.map((item) => <small className="sq-warn-inline" key={item}>{item}</small>) : null}
                      <span className="sq-buy-status">
                        <select
                          aria-label={`Tình trạng mua ${line.name}`}
                          className={`sq-buy-select is-${line.purchaseStatus}`}
                          onChange={(event) => updateLine(index, { purchaseStatus: event.target.value as "buy" | "not_buy" | "not_approved" })}
                          value={line.purchaseStatus}
                        >
                          <option value="buy">Mua trong quý</option>
                          <option value="not_buy">Không mua trong quý</option>
                          <option value="not_approved">Chưa được duyệt</option>
                        </select>
                        {line.purchaseStatus !== "buy" ? (
                          <input
                            aria-label={`Lý do ${line.name}`}
                            maxLength={500}
                            onChange={(event) => updateLine(index, { skipReason: event.target.value })}
                            placeholder="Lý do (tuỳ chọn)"
                            type="text"
                            value={line.skipReason}
                          />
                        ) : null}
                      </span>
                    </td>
                    <td>{line.unit}</td>
                    <td className="num">
                      <input
                        aria-label={`Số lượng đặt mua ${line.name}`}
                        className="sq-input-num"
                        min={0}
                        onChange={(event) => updateLine(index, { qtyOrder: Number(event.target.value) || 0 })}
                        type="number"
                        value={line.qtyOrder}
                      />
                    </td>
                    <td>
                      <textarea
                        aria-label={`Bộ phận đề nghị ${line.name}`}
                        className="sq-input-dept"
                        onChange={(event) => updateLine(index, { departmentsText: event.target.value })}
                        rows={Math.min(4, Math.max(1, line.departmentsText.split("\n").length))}
                        value={line.departmentsText}
                      />
                      <span className="sq-chips">
                        {line.allocations.map((item) => <span className="sq-chip" key={item.department}>{item.department} {item.qty}</span>)}
                      </span>
                      {deviates(line) && line.purchaseStatus === "buy" ? (
                        <div className="sq-deviation">
                          <label>
                            <span>Sau duyệt ({line.qtyOrder}){manualSplit.has(index) ? <button className="text-button" onClick={() => resetSplit(index)} type="button">chia lại theo tỷ lệ</button> : null}</span>
                            <textarea
                              aria-label={`Số sau duyệt theo bộ phận ${line.name}`}
                              className="sq-input-dept"
                              onChange={(event) => updateLine(index, { approvedText: event.target.value })}
                              rows={Math.min(4, Math.max(1, line.approvedText.split("\n").length))}
                              value={line.approvedText}
                            />
                          </label>
                          <label>
                            <span>Ghi chú lệch</span>
                            <input
                              aria-label={`Ghi chú lệch ${line.name}`}
                              maxLength={2000}
                              onChange={(event) => updateLine(index, { deviationNote: event.target.value })}
                              placeholder={`vd. TGĐ duyệt ${line.qtyOrder}/${sumQty(line.allocations)}`}
                              type="text"
                              value={line.deviationNote}
                            />
                          </label>
                        </div>
                      ) : null}
                    </td>
                    <td className="num">{money(line.unitPrice)}</td>
                    <td className="num">{money(line.estCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="sq-actions">
            <button className="secondary-button" disabled={pending} onClick={() => setDraft(null)} type="button">Huỷ</button>
            <button className="primary-button" disabled={pending} onClick={save} type="button">
              {pending ? "Đang lưu…" : `Lưu đề xuất ${category} · Quý ${quarter}/${year}`}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
