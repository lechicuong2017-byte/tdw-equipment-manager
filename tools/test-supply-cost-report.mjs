// Báo cáo tổng chi phí VPP & DCVS: chạy từ next-app — node --import tsx ../tools/test-supply-cost-report.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(new URL("../next-app/package.json", import.meta.url));
const ExcelJS = require("exceljs");
const { buildCostReport, costReportTitle, parseCostPeriod } = require("./lib/supply-quarter/cost-report.ts");
const { renderCostReportXlsx } = require("./lib/supply-quarter/cost-report-xlsx.ts");

assert.deepEqual(parseCostPeriod({}, 2026), { from: 2025, to: 2026, quarter: 0 });
assert.deepEqual(parseCostPeriod({ from: "2026", to: "2024", quarter: "9" }, 2026), { from: 2024, to: 2026, quarter: 0 });
assert.equal(costReportTitle({ from: 2025, to: 2026, quarter: 0 }), "TỔNG HỢP CHI PHÍ VPP, DCVS NĂM 2025 - 2026");
assert.equal(costReportTitle({ from: 2026, to: 2026, quarter: 4 }), "TỔNG HỢP CHI PHÍ VPP, DCVS QUÝ IV/2026");

const invoices = [
  { year: 2025, quarter: 4, vpp: 500, dcvs: 50, unclassified: 0 },
  { year: 2026, quarter: 1, vpp: 1000, dcvs: 200, unclassified: 30 },
];
const entries = [
  { year: 2025, quarter: 1, vpp: 100, dcvs: 10, note: "Có mua mực in màu HĐQT" },
  { year: 2025, quarter: 4, vpp: 600, dcvs: null, note: "" },
];
const report = buildCostReport({ from: 2025, to: 2026, quarter: 0 }, invoices, entries);
const [y2025, y2026] = report.years;
assert.equal(y2025.rows[0].total, 110);
assert.deepEqual([y2025.rows[3].vpp, y2025.rows[3].dcvs], [600, 50], "nhập tay thắng, ô trống lấy theo hoá đơn");
assert.equal(y2025.rows[1].total, null, "quý không có dữ liệu để trống, không ghi 0");
assert.equal(y2025.rows[1].note, "Chưa có dữ liệu");
assert.equal(y2026.rows[0].vpp, 1030);
assert.match(y2026.rows[0].note, /30 đ mua ngoài đề xuất chưa phân loại/);
assert.deepEqual(report.total, { vpp: 1730, dcvs: 260, total: 1990 }, "mỗi năm chỉ cộng một lần");

const previous = process.cwd();
process.chdir(new URL("../next-app", import.meta.url).pathname); // đọc logo trong public/
const open = async (value) => { const book = new ExcelJS.Workbook(); await book.xlsx.load(await renderCostReportXlsx(value, "23/12/2026")); return book; };
const book = await open(report);
const quarterBook = await open(buildCostReport({ from: 2026, to: 2026, quarter: 1 }, invoices, entries));
process.chdir(previous);

const sheet = book.worksheets[0];
assert.equal(sheet.getImages().length, 1, "có logo công ty");
assert.equal(sheet.getCell("B3").value, "TỔNG HỢP CHI PHÍ VPP, DCVS NĂM 2025 - 2026");
assert.deepEqual([6, 9, 10, 11, 14, 15, 16].map((row) => sheet.getCell(row, 2).value),
  ["QUÝ I/2025", "QUÝ IV/2025", "Q1+Q2+Q3+Q4 (2025)", "QUÝ I/2026", "QUÝ IV/2026", "Q1+Q2+Q3+Q4 (2026)", "Tổng cộng"]);
assert.deepEqual(sheet.getCell("E10").value, { formula: "SUM(E6:E9)", result: 760 });
assert.deepEqual(sheet.getCell("E16").value, { formula: "E10+E15", result: 1990 });
assert.equal(sheet.getCell("C7").value, null);

const quarterSheet = quarterBook.worksheets[0];
assert.equal(quarterSheet.rowCount, 7, "một quý: một dòng số liệu và dòng tổng");
assert.deepEqual(quarterSheet.getCell("E7").value, { formula: "SUM(E6:E6)", result: 1230 });
console.log("supply cost report ok");
