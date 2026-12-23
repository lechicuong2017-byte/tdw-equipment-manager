import ExcelJS from "exceljs";
import { costReportTitle, quarterLabel, yearLabel, type CostReport, type CostSum } from "./cost-report";
import { addVehicleReportHeader } from "../vehicle-report-brand";

const LINE = { style: "thin" as const, color: { argb: "FFBFD8E4" } };
const BORDER = { top: LINE, bottom: LINE, left: LINE, right: LINE };
const MONEY = "#,##0";
const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });

/** Xuất báo cáo theo file mẫu của Hành chánh nhân sự, dùng đầu trang có logo chung của công ty. */
export async function renderCostReportXlsx(report: CostReport, exportedOn: string) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "TDW Management";
  const { from, to, quarter } = report.period;
  const sheet = workbook.addWorksheet(`VPP DCVS ${quarter ? `Q${quarter} ` : ""}${from === to ? from : `${from}-${to}`}`, {
    views: [{ state: "frozen", ySplit: 5 }],
  });
  sheet.columns = [20, 24, 28, 28, 24, 42].map((width) => ({ width }));
  await addVehicleReportHeader(workbook, sheet, 6, costReportTitle(report.period), `Bộ phận phát hành: HÀNH CHÁNH NHÂN SỰ · Ngày xuất ${exportedOn}`);

  const header = sheet.getRow(5);
  header.values = ["STT", "THỜI GIAN", "CHI PHÍ VĂN PHÒNG PHẨM\n(bao gồm mực in)", "CHI PHÍ DỤNG CỤ VỆ SINH", "TỔNG CHI PHÍ\nVNĐ", "GHI CHÚ"];
  header.height = 42;
  header.eachCell((cell) => {
    cell.fill = fill("FF08769A");
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = BORDER;
  });

  const addSumRow = (label: string, sum: CostSum, formula: (column: string) => string, style: { fill: string; font: string }) => {
    const row = sheet.addRow(["", label]);
    (["vpp", "dcvs", "total"] as const).forEach((key, index) => {
      row.getCell(index + 3).value = { formula: formula("CDE"[index]), result: sum[key] };
    });
    row.height = 32;
    for (let column = 1; column <= 6; column += 1) {
      const cell = row.getCell(column);
      cell.fill = fill(style.fill);
      cell.font = { bold: true, color: { argb: style.font } };
      cell.border = BORDER;
      cell.alignment = { horizontal: column >= 3 && column <= 5 ? "right" : "center", vertical: "middle", wrapText: true };
      if (column >= 3 && column <= 5) cell.numFmt = MONEY;
    }
    return row.number;
  };

  let index = 0;
  const firstRow = 6;
  const yearRows: number[] = [];
  for (const { year, rows, sum } of report.years) {
    const start = sheet.rowCount + 1;
    for (const item of rows) {
      const row = sheet.addRow([index + 1, quarterLabel(item.year, item.quarter), item.vpp, item.dcvs, null, item.note]);
      if (item.total !== null) row.getCell(5).value = { formula: `C${row.number}+D${row.number}`, result: item.total };
      row.height = Math.max(34, Math.ceil(item.note.length / 38) * 16 + 6);
      for (let column = 1; column <= 6; column += 1) {
        const cell = row.getCell(column);
        cell.fill = fill(index % 2 ? "FFF2F7FA" : "FFFFFFFF");
        cell.border = BORDER;
        cell.alignment = { horizontal: column <= 2 ? "center" : column <= 5 ? "right" : "left", vertical: "middle", wrapText: true };
        if (column >= 3 && column <= 5) cell.numFmt = MONEY;
      }
      index += 1;
    }
    // Lọc một quý thì mỗi năm chỉ có một dòng, không cần dòng cộng năm.
    if (!quarter) {
      yearRows.push(addSumRow(yearLabel(year), sum, (column) => `SUM(${column}${start}:${column}${start + rows.length - 1})`, { fill: "FFFFFF00", font: "FFFF0000" }));
    }
  }
  // Tổng cộng chỉ cộng các dòng năm, không cộng lại từng quý (file mẫu bị cộng trùng năm đầu).
  const lastRow = sheet.rowCount;
  addSumRow("Tổng cộng", report.total, (column) => (yearRows.length ? yearRows.map((row) => `${column}${row}`).join("+") : `SUM(${column}${firstRow}:${column}${lastRow})`), { fill: "FF075D80", font: "FFFFFFFF" });

  sheet.pageSetup = {
    orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
  };
  sheet.pageSetup.printTitlesRow = "1:5";
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
