import "server-only";
// Đọc file "Tổng hợp VPP / DCVS" (phiếu yêu cầu cung cấp tổng hợp theo quý). Cột được nhận theo
// tên tiêu đề (không theo vị trí) vì hai mẫu VPP và DCVS lệch nhau một cột.

import ExcelJS from "exceljs";
import { foldText, parseDepartments } from "@/lib/supply-quarter/matching";
import { defaultApproved, formatDepartments, lineWarnings } from "@/lib/supply-quarter/proposal-line";
import type { SupplyCategory } from "@/lib/supply-quarter/db";

export type ProposalLineDraft = {
  lineNo: number;
  name: string;
  unit: string;
  qtyProposed: number;
  qtyStock: number;
  qtyOrder: number;
  departmentsText: string;
  /** Số lượng các bộ phận đề nghị (theo cột BỘ PHẬN). */
  allocations: { department: string; qty: number }[];
  /** Số lượng theo bộ phận sau khi duyệt — bằng đề nghị nếu không lệch. */
  approved: { department: string; qty: number }[];
  approvedText: string;
  /** Lý do tổng bộ phận đề nghị khác số duyệt mua (vd. TGĐ duyệt giảm). */
  deviationNote: string;
  /** Tự nhận từ cột DUYỆT ("không duyệt", "chưa duyệt", "không mua"…); sửa được trước khi lưu. */
  purchaseStatus: "buy" | "not_buy" | "not_approved";
  skipReason: string;
  approval: string;
  unitPrice: number;
  estCost: number;
  note: string;
  warnings: string[];
};

export type ProposalDraft = {
  category: SupplyCategory | null;
  docNo: string;
  proposedOn: string | null;
  requester: string;
  checker: string;
  approver: string;
  yearHint: number | null;
  quarterHint: number | null;
  lines: ProposalLineDraft[];
  totalEstimated: number;
  warnings: string[];
};

function detectPurchaseStatus(approval: string): { purchaseStatus: ProposalLineDraft["purchaseStatus"]; skipReason: string } {
  const text = foldText(approval);
  if (/\b(khong|ko|chua) (duoc )?duyet\b|\btu choi\b/.test(text)) return { purchaseStatus: "not_approved", skipReason: approval.replace(/\s+/g, " ").trim() };
  if (/\b(khong|ko|chua) mua\b|\bhoan\b|\bquy sau\b|\bdung mua\b/.test(text)) return { purchaseStatus: "not_buy", skipReason: approval.replace(/\s+/g, " ").trim() };
  return { purchaseStatus: "buy", skipReason: "" };
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((part) => part.text).join("");
    if ("result" in value) return cellText(value.result as ExcelJS.CellValue);
    if ("text" in value) return String(value.text);
    if (value instanceof Date) return value.toISOString().slice(0, 10);
  }
  return String(value);
}

function cellNumber(value: ExcelJS.CellValue): number {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "result" in value) return cellNumber(value.result as ExcelJS.CellValue);
  const text = cellText(value).replace(/[^\d,.-]/g, "");
  if (!text) return 0;
  const normalized = /,\d{1,2}$/.test(text) ? text.replace(/\./g, "").replace(",", ".") : text.replace(/[.,](?=\d{3}\b)/g, "");
  const number = Number(normalized);
  return Number.isFinite(number) ? number : 0;
}

const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4 };

function afterColon(text: string) {
  return text.includes(":") ? text.slice(text.indexOf(":") + 1).replace(/\s+/g, " ").trim() : "";
}

export async function parseProposalWorkbook(bytes: Buffer): Promise<ProposalDraft> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = workbook.worksheets.find((ws) => ws.actualRowCount > 3) ?? workbook.worksheets[0];
  if (!sheet) throw new Error("File không có trang tính nào.");

  const warnings: string[] = [];
  const draft: ProposalDraft = {
    category: null,
    docNo: "",
    proposedOn: null,
    requester: "",
    checker: "",
    approver: "",
    yearHint: null,
    quarterHint: null,
    lines: [],
    totalEstimated: 0,
    warnings,
  };

  // Phần đầu phiếu: hạng mục, số, ngày đề nghị, người đề nghị/kiểm tra/duyệt, tiêu đề quý.
  let headerRow = 0;
  const maxScan = Math.min(sheet.rowCount, 40);
  for (let r = 1; r <= maxScan; r += 1) {
    const row = sheet.getRow(r);
    const texts: string[] = [];
    row.eachCell({ includeEmpty: false }, (cell) => texts.push(cellText(cell.value)));
    for (const text of texts) {
      const f = foldText(text);
      if (/hang muc/.test(f)) {
        const value = foldText(afterColon(text));
        draft.category = /ve sinh|dcvs/.test(value) ? "DCVS" : /vpp|van phong/.test(value) ? "VPP" : draft.category;
      }
      if (/^so\s*:/.test(f.trim())) draft.docNo = afterColon(text);
      if (/ngay de nghi/.test(f)) {
        const m = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (m) draft.proposedOn = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
      }
      if (/nguoi de nghi/.test(f)) draft.requester = afterColon(text);
      if (/nguoi kiem tra/.test(f)) draft.checker = afterColon(text);
      if (/nguoi duyet/.test(f)) draft.approver = afterColon(text);
      const quarter = text.match(/QU[ÝY]\s*([IV]{1,3}|[1-4])\s*\/\s*(\d{4})/i);
      if (quarter) {
        draft.quarterHint = ROMAN[quarter[1].toUpperCase()] ?? Number(quarter[1]);
        draft.yearHint = Number(quarter[2]);
        if (!draft.category) draft.category = /ve sinh/.test(f) ? "DCVS" : /vpp|van phong/.test(f) ? "VPP" : null;
      }
      if (/ten hang/.test(f) && texts.some((other) => /so luong/.test(foldText(other)))) headerRow = r;
    }
    if (headerRow) break;
  }
  if (!headerRow) throw new Error("Không tìm thấy dòng tiêu đề (cần có cột “TÊN HÀNG” và “SỐ LƯỢNG”).");

  // Nhận cột theo tiêu đề
  const columns: Record<string, number> = {};
  sheet.getRow(headerRow).eachCell({ includeEmpty: false }, (cell, col) => {
    const f = foldText(cellText(cell.value)).replace(/\s+/g, " ");
    if (/^stt/.test(f)) columns.stt ??= col;
    else if (/ten hang/.test(f)) columns.name ??= col;
    else if (/^dv|don vi/.test(f)) columns.unit ??= col;
    else if (/so luong de xuat/.test(f)) columns.proposed ??= col;
    else if (/so luong ton|ton den/.test(f)) columns.stock ??= col;
    else if (/so luong dat mua|dat mua/.test(f)) columns.order ??= col;
    else if (/bo phan/.test(f)) columns.departments ??= col;
    else if (/duyet/.test(f)) columns.approval ??= col;
    else if (/don gia/.test(f) && /da thue/.test(f)) columns.priceVat = col;
    else if (/don gia/.test(f)) columns.price ??= col;
    else if (/chi phi|thanh tien/.test(f)) columns.cost ??= col;
    else if (/ghi chu/.test(f)) columns.note ??= col;
  });
  if (!columns.name || !(columns.order || columns.proposed)) throw new Error("Thiếu cột “TÊN HÀNG” hoặc “SỐ LƯỢNG ĐẶT MUA”.");
  if (!columns.priceVat && !columns.price) warnings.push("Không thấy cột đơn giá — đơn giá dự kiến để trống.");

  for (let r = headerRow + 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const get = (key: string) => (columns[key] ? row.getCell(columns[key]).value : null);
    const first = cellText(get("stt") ?? row.getCell(1).value).trim();
    const name = cellText(get("name")).replace(/\s+/g, " ").trim();
    if (/^tong/i.test(foldText(first)) || /^tong chi phi/.test(foldText(name))) {
      const total = row.values as ExcelJS.CellValue[];
      const numbers = total.map((value) => cellNumber(value)).filter((value) => value > 0);
      if (numbers.length) draft.totalEstimated = numbers[numbers.length - 1];
      break;
    }
    if (!/^\d+$/.test(first) || !name) continue; // dòng nhóm ("VĂN PHÒNG PHẨM") hoặc trống
    const departmentsText = cellText(get("departments")).replace(/\r/g, "").trim();
    const allocations = parseDepartments(departmentsText);
    const qtyProposed = cellNumber(get("proposed"));
    const qtyStock = cellNumber(get("stock"));
    const qtyOrder = columns.order ? cellNumber(get("order")) : Math.max(0, qtyProposed - qtyStock);
    const unitPrice = cellNumber(columns.priceVat ? get("priceVat") : get("price"));
    const estCost = cellNumber(get("cost")) || unitPrice * qtyOrder;
    const approved = defaultApproved(allocations, qtyOrder);
    const approvedText = formatDepartments(approved);
    draft.lines.push({
      lineNo: Number(first),
      name,
      unit: cellText(get("unit")).trim(),
      qtyProposed,
      qtyStock,
      qtyOrder,
      departmentsText,
      allocations,
      approved,
      approvedText,
      deviationNote: "",
      ...detectPurchaseStatus(cellText(get("approval"))),
      approval: cellText(get("approval")).replace(/\s+/g, " ").trim(),
      unitPrice,
      estCost,
      note: cellText(get("note")).replace(/\r/g, "").trim(),
      warnings: lineWarnings({ requested: allocations, approved, approvedText, deviationNote: "", qtyOrder, departmentsText }),
    });
  }
  if (!draft.lines.length) warnings.push("Không đọc được dòng mặt hàng nào.");
  if (!draft.totalEstimated) draft.totalEstimated = draft.lines.reduce((sum, line) => sum + line.estCost, 0);
  return draft;
}
