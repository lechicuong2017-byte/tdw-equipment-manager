// Dùng chung cho trình đọc xlsx (server) và màn hình xem trước (client): khi tổng số bộ phận đề nghị
// khác số TGĐ duyệt (cột ĐẶT MUA), số duyệt được chia lại cho từng bộ phận và cần ghi chú lý do lệch.

import { allocate, parseDepartments } from "@/lib/supply-quarter/matching";

export type DeptQty = { department: string; qty: number };

export const sumQty = (list: DeptQty[]) => list.reduce((sum, item) => sum + item.qty, 0);

export function formatDepartments(list: DeptQty[]) {
  return list.map((item) => `${item.department} ${Number(item.qty.toFixed(2))}`).join("\n");
}

/** Chia số duyệt cho các bộ phận theo tỷ lệ đề nghị (chỉ chia khi duyệt ít hơn đề nghị). */
export function defaultApproved(requested: DeptQty[], qtyOrder: number): DeptQty[] {
  if (!requested.length) return [];
  if (Math.abs(sumQty(requested) - qtyOrder) < 0.001) return requested.map((item) => ({ ...item }));
  return allocate(qtyOrder, requested);
}

export type LineDeviation = {
  requested: DeptQty[];
  approved: DeptQty[];
  approvedText: string;
  deviationNote: string;
  qtyOrder: number;
  departmentsText: string;
};

/** Cảnh báo cho một dòng đề xuất. */
export function lineWarnings(line: LineDeviation): string[] {
  const out: string[] = [];
  if (!line.requested.length) {
    if (line.departmentsText.trim()) out.push("Không đọc được bộ phận đề nghị");
    return out;
  }
  const requested = sumQty(line.requested);
  const deviates = Math.abs(requested - line.qtyOrder) > 0.001;
  if (deviates && !line.deviationNote.trim()) {
    out.push(`Bộ phận đề nghị cộng ${requested}, số duyệt mua ${line.qtyOrder} — ghi chú lý do lệch`);
  }
  if (deviates) {
    const approved = sumQty(line.approved);
    if (Math.abs(approved - line.qtyOrder) > 0.001) out.push(`Phân bổ theo số duyệt đang cộng ${approved}, cần bằng ${line.qtyOrder}`);
    for (const item of line.approved) {
      if (!line.requested.some((req) => req.department === item.department)) out.push(`Bộ phận ${item.department} không có trong đề nghị`);
    }
  }
  return out;
}

export const parseApproved = (text: string) => parseDepartments(text);
