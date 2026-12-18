"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { previewProposal, saveProposalAction } from "@/app/(protected)/supplies/quarter-actions";
import { parseDepartments } from "@/lib/supply-quarter/matching";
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

  const updateLine = (index: number, patch: Partial<ProposalDraft["lines"][number]>) => {
    setDraft((current) => {
      if (!current) return current;
      const lines = current.lines.map((line, i) => {
        if (i !== index) return line;
        const next = { ...line, ...patch };
        if (patch.departmentsText !== undefined) next.allocations = parseDepartments(patch.departmentsText);
        const allocated = next.allocations.reduce((sum, item) => sum + item.qty, 0);
        next.warnings = next.allocations.length && Math.abs(allocated - next.qtyOrder) > 0.001
          ? [`Bộ phận đề nghị cộng ${allocated}, khác số đặt mua ${next.qtyOrder}`]
          : next.allocations.length || !next.departmentsText ? [] : ["Không đọc được bộ phận đề nghị"];
        next.estCost = next.unitPrice * next.qtyOrder;
        return next;
      });
      return { ...current, lines, totalEstimated: lines.reduce((sum, line) => sum + line.estCost, 0) };
    });
  };

  const save = () => {
    if (!draft) return;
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
      router.push(`/supplies?section=proposals&year=${year}&quarter=${quarter}`);
      router.refresh();
    });
  };

  const warningCount = draft?.lines.filter((line) => line.warnings.length).length ?? 0;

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
              <strong>{draft.lines.length} mặt hàng · dự kiến {money(draft.totalEstimated)} đ</strong>
              <small>
                {[draft.docNo && `Số ${draft.docNo}`, draft.proposedOn && `ngày ${draft.proposedOn.split("-").reverse().join("/")}`, draft.requester && `đề nghị: ${draft.requester}`, draft.approver && `duyệt: ${draft.approver}`].filter(Boolean).join(" · ")}
              </small>
            </div>
            {replaces ? <span className="sq-badge sq-badge--warn">Sẽ thay đề xuất {category} đã có của Q{quarter}/{year}</span> : null}
          </div>
          {draft.warnings.map((item) => <p className="sq-warn" key={item}>⚠️ {item}</p>)}
          {warningCount ? <p className="sq-warn">⚠️ {warningCount} dòng có số lượng theo bộ phận chưa khớp — sửa ô “Bộ phận đề nghị” (vd. <code>HCNS 9 TCKT 15</code>) nếu cần.</p> : null}
          <div className="table-wrap">
            <table className="sq-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Tên hàng</th>
                  <th>ĐVT</th>
                  <th className="num">SL đặt mua</th>
                  <th>Bộ phận đề nghị</th>
                  <th className="num">Đơn giá (đã thuế)</th>
                  <th className="num">Dự kiến</th>
                </tr>
              </thead>
              <tbody>
                {draft.lines.map((line, index) => (
                  <tr className={line.warnings.length ? "has-warning" : ""} key={`${line.lineNo}-${index}`}>
                    <td>{line.lineNo}</td>
                    <td>
                      <strong>{line.name}</strong>
                      {line.approval ? <small className="sq-muted">{line.approval}</small> : null}
                      {line.warnings.map((item) => <small className="sq-warn-inline" key={item}>{item}</small>)}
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
