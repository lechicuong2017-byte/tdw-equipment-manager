import ExcelJS from "exceljs";
import { NextRequest, NextResponse } from "next/server";
import { can, hasModule, requireAccess } from "@/lib/auth";
import { categoryLabels } from "@/lib/supply-quarter/db";
import { getInvoices, isSkipped, itemSummary, pricePoints, reconcile, statusLabels } from "@/lib/supply-quarter/service";
import { addVehicleReportHeader } from "@/lib/vehicle-report-brand";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BORDER = { style: "thin" as const, color: { argb: "FFBFD8E4" } };
const fmtDate = (value: string | null) => (value ? value.slice(0, 10).split("-").reverse().join("/") : "");

function styleHeader(row: ExcelJS.Row) {
  row.height = 30;
  row.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF08769A" } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
  });
}

function styleBody(row: ExcelJS.Row, index: number, money: number[] = []) {
  row.eachCell((cell, col) => {
    cell.alignment = { vertical: "middle", wrapText: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: index % 2 ? "FFF2F7FA" : "FFFFFFFF" } };
    cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
    if (money.includes(col)) cell.numFmt = "#,##0";
  });
}

async function sheetWithHeader(workbook: ExcelJS.Workbook, name: string, columns: { header: string; width: number }[], title: string, subtitle: string) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 5 }] });
  sheet.columns = columns.map((column) => ({ width: column.width }));
  await addVehicleReportHeader(workbook, sheet, columns.length, title, subtitle);
  sheet.getRow(5).values = columns.map((column) => column.header);
  styleHeader(sheet.getRow(5));
  return sheet;
}

export async function GET(request: NextRequest) {
  const { access } = await requireAccess();
  if (!hasModule(access, "supplies") || !(can(access, "supplies.view") || can(access, "reports.supplies.export"))) {
    return NextResponse.json({ error: "Không có quyền xuất báo cáo." }, { status: 403 });
  }
  const year = Number(request.nextUrl.searchParams.get("year")) || new Date().getFullYear();
  const quarterParam = Number(request.nextUrl.searchParams.get("quarter")) || 0;
  const quarters = quarterParam >= 1 && quarterParam <= 4 ? [quarterParam] : [1, 2, 3, 4];
  const scope = quarters.length === 1 ? `QUÝ ${quarters[0]}/${year}` : `NĂM ${year}`;
  const exported = `Ngày xuất ${new Date().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "TDW Management";

  // 0. Tổng hợp số lượng & tiền theo mặt hàng
  const summary = await itemSummary(year, quarters);
  const perQuarter = quarters.length > 1;
  const summaryColumns = [
    { header: "STT", width: 6 }, { header: "Loại", width: 16 }, { header: "Mặt hàng", width: 42 }, { header: "ĐVT", width: 9 },
    { header: "SL đề xuất", width: 11 }, { header: "SL đã mua", width: 11 },
    ...(perQuarter ? quarters.flatMap((q) => [{ header: `Q${q} SL`, width: 9 }, { header: `Q${q} tiền`, width: 14 }]) : []),
    { header: "Đơn giá BQ (gồm thuế)", width: 15 }, { header: "Giá thấp nhất", width: 13 }, { header: "Giá cao nhất", width: 13 },
    { header: "Dự kiến", width: 15 }, { header: "Thực mua", width: 15 }, { header: "Chênh lệch", width: 14 }, { header: "Số HĐ", width: 8 }, { header: "Nhà cung cấp", width: 34 },
  ];
  const summarySheet = await sheetWithHeader(workbook, "Tong hop mat hang", summaryColumns, `TỔNG HỢP SỐ LƯỢNG & TIỀN THEO MẶT HÀNG VPP & DCVS ${scope}`,
    `${exported} · Tiền gồm thuế; số lượng và đơn giá không tính hàng khuyến mãi`);
  const firstMoney = 7 + (perQuarter ? quarters.length * 2 : 0);
  const moneyCols = [
    ...(perQuarter ? quarters.map((_, i) => 8 + i * 2) : []),
    firstMoney, firstMoney + 1, firstMoney + 2, firstMoney + 3, firstMoney + 4, firstMoney + 5,
  ];
  summary.forEach((item, i) => {
    const added = summarySheet.addRow([
      i + 1, item.category ? categoryLabels[item.category] : "Ngoài đề xuất", item.name, item.unit, item.proposedQty || "", item.boughtQty || "",
      ...(perQuarter ? quarters.flatMap((q) => [item.byQuarter[q]?.qty || "", item.byQuarter[q]?.spent || ""]) : []),
      item.avgPrice ?? "", item.minPrice ?? "", item.maxPrice ?? "", item.estimated || "", item.spent || "",
      item.estimated && item.spent ? item.spent - item.estimated : "", item.invoices || "", item.sellers.join(", "),
    ]);
    styleBody(added, i, moneyCols);
  });
  const sumBy = (pick: (item: (typeof summary)[number]) => number) => summary.reduce((total, item) => total + pick(item), 0);
  const estTotal = sumBy((item) => item.estimated);
  const spentTotal = sumBy((item) => item.spent);
  const summaryTotal = summarySheet.addRow([
    "", "", `TỔNG CỘNG (${summary.length} mặt hàng)`, "", "", "",
    ...(perQuarter ? quarters.flatMap((q) => ["", sumBy((item) => item.byQuarter[q]?.spent ?? 0)]) : []),
    "", "", "", estTotal, spentTotal, spentTotal - estTotal, "", "",
  ]);
  summaryTotal.font = { bold: true };
  moneyCols.forEach((col) => { summaryTotal.getCell(col).numFmt = "#,##0"; });

  // 1. Đối chiếu theo mặt hàng
  const recon = await Promise.all(quarters.map(async (quarter) => ({ quarter, data: await reconcile(year, quarter), invoices: await getInvoices(year, quarter) })));
  const items = await sheetWithHeader(workbook, "Doi chieu", [
    { header: "Quý", width: 8 }, { header: "Loại", width: 16 }, { header: "Mặt hàng", width: 42 }, { header: "ĐVT", width: 10 },
    { header: "SL duyệt mua", width: 12 }, { header: "SL đã mua", width: 11 }, { header: "Chênh lệch", width: 11 }, { header: "Tình trạng", width: 13 },
    { header: "Bộ phận (duyệt → được chia)", width: 34 }, { header: "Đơn giá dự kiến", width: 15 }, { header: "Đơn giá thực tế", width: 15 },
    { header: "Dự kiến", width: 15 }, { header: "Thực mua", width: 15 }, { header: "Nhà cung cấp", width: 32 }, { header: "Ghi chú lệch đề nghị / duyệt", width: 34 },
  ], `ĐỐI CHIẾU ĐỀ XUẤT VÀ MUA THỰC TẾ VPP & DCVS ${scope}`, exported);
  let index = 0;
  for (const { quarter, data } of recon) {
    for (const row of data.rows) {
      const added = items.addRow([`Q${quarter}`, categoryLabels[row.line.category], row.line.name, row.line.unit, row.line.qtyOrder, row.bought, row.bought - row.line.qtyOrder,
        statusLabels[row.status], row.departments.map((dept) => `${dept.department} ${dept.target}→${dept.bought}`).join(", "), row.line.unitPrice, row.avgPrice ?? "",
        isSkipped(row.status) ? 0 : row.line.estCost, row.spent, row.sellers.join(", "),
        [row.line.deviationNote, isSkipped(row.status) && row.line.skipReason ? `Lý do: ${row.line.skipReason}` : ""].filter(Boolean).join(" · ")]);
      styleBody(added, index++, [10, 11, 12, 13]);
      if (row.status === "short" || row.status === "none") added.getCell(8).font = { bold: true, color: { argb: "FFB42318" } };
    }
    for (const line of data.extras) {
      const added = items.addRow([`Q${quarter}`, "Ngoài đề xuất", line.name, line.unit, 0, line.quantity, line.quantity, statusLabels.extra, "", "", line.unitPriceWithVat, 0, line.totalWithVat, line.invoice.sellerName]);
      styleBody(added, index++, [10, 11, 12, 13]);
    }
  }
  const totalEst = recon.reduce((sum, item) => sum + item.data.totals.estimated, 0);
  const totalSpent = recon.reduce((sum, item) => sum + item.data.totals.spent, 0);
  const totalRow = items.addRow(["", "", "TỔNG CỘNG", "", "", "", "", "", "", "", "", totalEst, totalSpent, "", ""]);
  totalRow.font = { bold: true };
  [12, 13].forEach((col) => { totalRow.getCell(col).numFmt = "#,##0"; });

  // 2. Theo bộ phận
  const depts = await sheetWithHeader(workbook, "Theo bo phan", [
    { header: "Quý", width: 8 }, { header: "Bộ phận", width: 14 }, { header: "Loại", width: 16 }, { header: "Mặt hàng", width: 42 }, { header: "ĐVT", width: 10 },
    { header: "SL đề nghị", width: 11 }, { header: "SL sau duyệt", width: 12 }, { header: "SL được chia", width: 12 }, { header: "Thiếu", width: 9 }, { header: "Tình trạng", width: 13 }, { header: "Dự kiến", width: 15 },
    { header: "Ghi chú lệch", width: 30 },
  ], `ĐỦ / THIẾU THEO BỘ PHẬN ${scope}`, `${exported} · Đủ/thiếu tính theo số sau duyệt; mua thiếu thì chia theo tỷ lệ số sau duyệt`);
  index = 0;
  for (const { quarter, data } of recon) {
    const rows = data.rows.flatMap((row) => row.departments.map((dept) => ({ row, dept }))).sort((a, b) => a.dept.department.localeCompare(b.dept.department));
    for (const { row, dept } of rows) {
      const added = depts.addRow([`Q${quarter}`, dept.department, categoryLabels[row.line.category], row.line.name, row.line.unit, dept.requested, dept.target, dept.bought, Math.max(0, dept.target - dept.bought), statusLabels[dept.status], isSkipped(dept.status) ? 0 : dept.target * row.line.unitPrice,
        dept.requested !== dept.target ? row.line.deviationNote : ""]);
      styleBody(added, index++, [11]);
    }
  }

  // 3. Hoá đơn
  const invoiceSheet = await sheetWithHeader(workbook, "Hoa don", [
    { header: "Quý", width: 8 }, { header: "Ngày HĐ", width: 12 }, { header: "Nhà cung cấp", width: 34 }, { header: "MST", width: 14 }, { header: "Ký hiệu / số", width: 18 },
    { header: "Hàng hoá", width: 44 }, { header: "ĐVT", width: 9 }, { header: "SL", width: 8 }, { header: "Đơn giá trước thuế", width: 15 }, { header: "Thuế suất", width: 9 },
    { header: "Đơn giá gồm thuế", width: 15 }, { header: "Thành tiền gồm thuế", width: 17 }, { header: "Mặt hàng đề xuất", width: 36 },
  ], `CHI TIẾT HOÁ ĐƠN MUA VPP & DCVS ${scope}`, exported);
  index = 0;
  for (const { quarter, data, invoices } of recon) {
    const nameOf = new Map(data.rows.map((row) => [row.line.id, row.line.name]));
    for (const invoice of invoices.invoices) {
      for (const line of invoice.lines) {
        const added = invoiceSheet.addRow([`Q${quarter}`, fmtDate(invoice.invoiceDate), invoice.sellerName, invoice.sellerTaxCode, `${invoice.invoiceSerial} #${invoice.invoiceNo}`, line.name, line.unit, line.quantity,
          line.unitPrice, line.vatRate === null ? "" : `${Math.round(line.vatRate * 100)}%`, line.unitPriceWithVat, line.totalWithVat, line.promotional ? "(khuyến mãi)" : nameOf.get(line.proposalLineId ?? "") ?? "Ngoài đề xuất"]);
        styleBody(added, index++, [9, 11, 12]);
      }
    }
  }

  // 4. So sánh giá theo tháng trong năm
  const points = (await pricePoints()).filter((point) => point.year === year && quarters.includes(point.quarter));
  const months = [...new Set(points.map((point) => point.date.slice(0, 7)))].sort();
  const prices = await sheetWithHeader(workbook, "So sanh gia", [
    { header: "Mặt hàng", width: 42 },
    ...months.map((month) => ({ header: `T${Number(month.slice(5))}/${month.slice(0, 4)}`, width: 13 })),
    { header: "Thấp nhất", width: 13 }, { header: "Cao nhất", width: 13 }, { header: "Bình quân", width: 13 }, { header: "Nhà cung cấp", width: 34 },
  ], `SO SÁNH ĐƠN GIÁ (GỒM THUẾ) ${scope}`, `${exported} · Đơn giá bình quân theo số lượng trong tháng`);
  index = 0;
  const byItem = new Map<string, typeof points>();
  for (const point of points) byItem.set(point.key, [...(byItem.get(point.key) ?? []), point]);
  for (const list of [...byItem.values()].sort((a, b) => a[0].name.localeCompare(b[0].name, "vi"))) {
    const avg = (subset: typeof points) => {
      const qty = subset.reduce((sum, point) => sum + point.quantity, 0);
      return qty ? Math.round(subset.reduce((sum, point) => sum + point.price * point.quantity, 0) / qty) : "";
    };
    const added = prices.addRow([
      list[0].name,
      ...months.map((month) => avg(list.filter((point) => point.date.startsWith(month)))),
      Math.min(...list.map((point) => point.price)),
      Math.max(...list.map((point) => point.price)),
      avg(list),
      [...new Set(list.map((point) => point.seller))].join(", "),
    ]);
    styleBody(added, index++, Array.from({ length: months.length + 3 }, (_, i) => i + 2));
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const fileName = `VPP-DCVS-${quarters.length === 1 ? `Q${quarters[0]}-` : ""}${year}.xlsx`;
  return new Response(new Uint8Array(buffer as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
