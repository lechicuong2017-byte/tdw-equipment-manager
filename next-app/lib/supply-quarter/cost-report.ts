// Báo cáo tổng chi phí VPP & DCVS theo quý / năm (theo mẫu "Tổng hợp chi phí VPP, DCVS").
// Chỉ tính toán, không đọc cơ sở dữ liệu — dùng chung cho màn hình và file Excel.

export type CostPeriod = { from: number; to: number; quarter: number };

/** Tiền gồm thuế cộng từ hoá đơn đã nhập của một quý. */
export type InvoiceCost = { year: number; quarter: number; vpp: number; dcvs: number; unclassified: number };

/** Số liệu nhập tay của một quý; null = lấy theo hoá đơn. */
export type CostEntry = { year: number; quarter: number; vpp: number | null; dcvs: number | null; note: string };

export type CostRow = {
  year: number;
  quarter: number;
  vpp: number | null;
  dcvs: number | null;
  total: number | null;
  /** Ghi chú in ra báo cáo (ghi chú đã lưu + phần hệ thống tự ghi). */
  note: string;
  entry: { vpp: number | null; dcvs: number | null; note: string };
  invoice: { vpp: number; dcvs: number } | null;
  /** Tiền mua ngoài đề xuất chưa biết loại, đang cộng tạm vào cột VPP. */
  unclassified: number;
};

export type CostSum = { vpp: number; dcvs: number; total: number };
export type CostReport = {
  period: CostPeriod;
  years: { year: number; rows: CostRow[]; sum: CostSum }[];
  total: CostSum;
};

export const MAX_REPORT_YEARS = 10;
const ROMAN = ["I", "II", "III", "IV"];
export const quarterLabel = (year: number, quarter: number) => `QUÝ ${ROMAN[quarter - 1]}/${year}`;
export const yearLabel = (year: number) => `Q1+Q2+Q3+Q4 (${year})`;

/** Đọc kỳ báo cáo từ URL. Mặc định: năm trước và năm nay, đủ 4 quý — giống file mẫu. */
export function parseCostPeriod(params: { from?: string | null; to?: string | null; quarter?: string | null }, currentYear: number): CostPeriod {
  const year = (value: string | null | undefined, fallback: number) => {
    const number = /^\d{4}$/.test(value ?? "") ? Number(value) : fallback;
    return number >= 2020 && number <= 2100 ? number : fallback;
  };
  const first = year(params.from, currentYear - 1);
  const last = year(params.to, Math.max(first, currentYear));
  const from = Math.min(first, last);
  return {
    from,
    to: Math.min(Math.max(first, last), from + MAX_REPORT_YEARS - 1),
    quarter: /^[1-4]$/.test(params.quarter ?? "") ? Number(params.quarter) : 0,
  };
}

export function costReportTitle({ from, to, quarter }: CostPeriod) {
  const years = from === to ? `${from}` : `${from} - ${to}`;
  if (!quarter) return `TỔNG HỢP CHI PHÍ VPP, DCVS NĂM ${years}`;
  return `TỔNG HỢP CHI PHÍ VPP, DCVS QUÝ ${ROMAN[quarter - 1]}${from === to ? "/" : " NĂM "}${years}`;
}

const sum = (rows: { vpp: number | null; dcvs: number | null }[]): CostSum => {
  const vpp = rows.reduce((total, row) => total + (row.vpp ?? 0), 0);
  const dcvs = rows.reduce((total, row) => total + (row.dcvs ?? 0), 0);
  return { vpp, dcvs, total: vpp + dcvs };
};

export function buildCostReport(period: CostPeriod, invoices: InvoiceCost[], entries: CostEntry[]): CostReport {
  const quarters = period.quarter ? [period.quarter] : [1, 2, 3, 4];
  const years = Array.from({ length: period.to - period.from + 1 }, (_, index) => period.from + index).map((year) => {
    const rows = quarters.map((quarter): CostRow => {
      const same = (item: { year: number; quarter: number }) => item.year === year && item.quarter === quarter;
      const cost = invoices.find(same);
      const saved = entries.find(same);
      const entry = { vpp: saved?.vpp ?? null, dcvs: saved?.dcvs ?? null, note: saved?.note ?? "" };
      const invoice = cost ? { vpp: Math.round(cost.vpp + cost.unclassified), dcvs: Math.round(cost.dcvs) } : null;
      const vpp = entry.vpp ?? invoice?.vpp ?? null;
      const dcvs = entry.dcvs ?? invoice?.dcvs ?? null;
      const unclassified = entry.vpp === null ? Math.round(cost?.unclassified ?? 0) : 0;
      const missing = vpp === null && dcvs === null;
      const note = [
        entry.note,
        unclassified ? `Cột VPP gồm ${unclassified.toLocaleString("vi-VN")} đ mua ngoài đề xuất chưa phân loại` : "",
        missing && !entry.note ? "Chưa có dữ liệu" : "",
      ].filter(Boolean).join(". ");
      return { year, quarter, vpp, dcvs, total: missing ? null : (vpp ?? 0) + (dcvs ?? 0), note, entry, invoice, unclassified };
    });
    return { year, rows, sum: sum(rows) };
  });
  return { period, years, total: sum(years.flatMap((item) => item.rows)) };
}
