"use client";
import { useState } from "react";
import { formatDate, formatNumber } from "@/lib/format";
import type { ItServiceTableRow } from "@/components/it-service-table";
import type { ItCategory, ItFilter } from "@/lib/it-costs";
export function ItReport({
  categories,
  summary,
  filter,
  services,
  canExport,
}: {
  categories: ItCategory[];
  summary: {
    total: number;
    groups: { category_id: string; month: number; amount: number }[];
  };
  filter: ItFilter;
  services: ItServiceTableRow[];
  canExport: boolean;
}) {
  const [selected, setSelected] = useState(
      new Set(categories.map((c) => c.id)),
    ),
    [pending, setPending] = useState(""),
    [error, setError] = useState("");
  const sumOf = (keep: (g: (typeof summary.groups)[number]) => boolean) =>
    summary.groups.filter((g) => selected.has(g.category_id) && keep(g)).reduce((n, g) => n + Number(g.amount), 0);
  const plain = (n: number) => (n ? formatNumber(n) : "–");
  async function download(format: string) {
    setPending(format);
    setError("");
    try {
      const p = new URLSearchParams(
        Object.entries(filter)
          .filter(([k, v]) => k !== "page" && !!v)
          .map(([k, v]) => [k, String(v)]),
      );
      p.set("format", format);
      p.set("categories", [...selected].join(","));
      const r = await fetch(`/api/it-costs/reports?${p}`);
      if (!r.ok)
        throw new Error("Không xuất được báo cáo. Kiểm tra quyền và thử lại.");
      const blob = await r.blob(),
        u = URL.createObjectURL(blob),
        a = document.createElement("a");
      a.href = u;
      a.download = `TDW-Chi-phi-CNTT-${filter.year || "Tat-ca"}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không xuất được file.");
    } finally {
      setPending("");
    }
  }
  return (
    <section className="panel">
      <h2>Báo cáo chi phí theo danh mục · {filter.year || "Tất cả năm"}</h2>
      <p className="muted">
        Năm theo ngày ghi nhận chi phí. Hợp đồng nhiều năm không tự chia tiền.
        Đơn vị: đồng, đã gồm VAT.
      </p>
      <div className="it-report-choices">
        {categories.map((c) => (
          <label className="it-checkbox" key={c.id}>
            <input
              type="checkbox"
              checked={selected.has(c.id)}
              onChange={(e) => {
                const n = new Set(selected);
                if (e.target.checked) n.add(c.id);
                else n.delete(c.id);
                setSelected(n);
              }}
            />
            {c.name}
          </label>
        ))}
      </div>
      <div className="table-wrap">
        <table className="it-month-table">
          <thead>
            <tr>
              <th>Danh mục</th>
              <th className="it-money">Cả năm</th>
              {Array.from({ length: 12 }, (_, i) => (
                <th className="it-money" key={i}>T{i + 1}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {categories
              .filter((c) => selected.has(c.id))
              .map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td className="it-money"><strong>{plain(sumOf((g) => g.category_id === c.id))}</strong></td>
                  {Array.from({ length: 12 }, (_, i) => (
                    <td className="it-money" key={i}>{plain(sumOf((g) => g.category_id === c.id && g.month === i + 1))}</td>
                  ))}
                </tr>
              ))}
          </tbody>
          <tfoot>
            <tr>
              <th>Tổng cộng</th>
              <td className="it-money"><strong>{plain(sumOf(() => true))}</strong></td>
              {Array.from({ length: 12 }, (_, i) => (
                <td className="it-money" key={i}><strong>{plain(sumOf((g) => g.month === i + 1))}</strong></td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <h3>Tình trạng hiệu lực các dịch vụ hôm nay</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Dịch vụ</th><th>Nhà cung cấp</th><th>Hợp đồng</th><th>Hết hạn</th><th>Tình trạng</th></tr>
          </thead>
          <tbody>
            {services.filter((r) => selected.has(r.service.category_id)).map(({ service, status, extra }) => (
              <tr key={service.id}>
                <td>{service.name}</td>
                <td>{service.provider || "—"}</td>
                <td>{extra?.contract || "—"}</td>
                <td>{status.last ? formatDate(status.last.expires_on) : "—"}</td>
                <td><span className={`status-pill ${status.className}`}>{status.label}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {canExport ? (
        <div className="it-form-footer">
          <p>Tệp xuất gồm chi phí theo danh mục đã chọn và tình trạng hiệu lực của từng dịch vụ.</p>
          <div className="it-row-actions">
            <button
              className="primary-button"
              disabled={!!pending || !selected.size}
              onClick={() => void download("xlsx")}
            >
              {pending === "xlsx" ? "Đang xuất…" : "Xuất Excel"}
            </button>
            <button
              className="secondary-button"
              disabled={!!pending || !selected.size}
              onClick={() => void download("pdf")}
            >
              {pending === "pdf" ? "Đang xuất…" : "Xuất PDF"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
