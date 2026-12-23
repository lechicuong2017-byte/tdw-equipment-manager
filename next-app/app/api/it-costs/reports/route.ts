import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireModuleAccess, can } from "@/lib/auth";
import { parseItFilter } from "@/lib/it-costs";
import { addVehicleReportHeader } from "@/lib/vehicle-report-brand";
import { renderReportPdf, type LocalReport } from "@/lib/local-report-file";
import { formatDate, vietnamToday } from "@/lib/format";
import { buildItServiceRows, renewalAction } from "@/lib/it-service-status";
import { loadItServiceData } from "@/lib/it-service-data";
import { PDFDocument } from "pdf-lib";
export const maxDuration = 60;
type CostRow = {
  line_id: string;
  entry_id: string;
  recognized_on: string;
  provider: string;
  payment_status: string;
  paid_on: string | null;
  category_id: string;
  category_name: string;
  service_id: string | null;
  service_name: string | null;
  document_number?: string | null;
  description: string;
  amount_before_tax: number;
  tax_amount: number;
  amount_after_tax: number;
};
const safe = (s: unknown) =>
  typeof s === "string" && /^[\s\u0000-\u001f]*[=+@-]/.test(s) ? `'${s}` : s;
export async function GET(request: NextRequest) {
  const { access, supabase } = await requireModuleAccess("it_costs");
  if (!can(access, "it_costs.view") || !can(access, "reports.it_costs.export"))
    return NextResponse.json(
      { error: "Không có quyền xuất báo cáo." },
      { status: 403 },
    );
  const input = Object.fromEntries(request.nextUrl.searchParams),
    filter = parseItFilter(input),
    format = input.format || "xlsx";
  const selected = (input.categories || "").split(",").filter(Boolean);
  if (
    !["xlsx", "pdf"].includes(format) ||
    !selected.length ||
    selected.length > 1000 ||
    selected.some((id) => !z.uuid().safeParse(id).success) ||
    (input.month && !input.year)
  )
    return NextResponse.json(
      { error: "Kiểm tra bộ lọc và danh mục xuất." },
      { status: 400 },
    );
  for (const k of ["year", "month", "category", "service", "payment"] as const)
    if (input[k] && input[k] !== filter[k])
      return NextResponse.json(
        { error: "Bộ lọc không hợp lệ." },
        { status: 400 },
      );
  const rows: CostRow[] = [];
  let complete = false;
  for (let offset = 0; offset < 50000; offset += 500) {
    const r = await supabase
      .rpc("it_filtered_costs", { target_filter: filter })
      .in("category_id", selected)
      .order("recognized_on")
      .order("line_id")
      .range(offset, offset + 499);
    if (r.error)
      return NextResponse.json(
        { error: "Không đọc được toàn bộ chi phí." },
        { status: 500 },
      );
    rows.push(...(r.data as CostRow[]));
    if (r.data.length < 500) {
      complete = true;
      break;
    }
  }
  if (!complete)
    return NextResponse.json(
      { error: "Báo cáo quá lớn, hãy lọc theo năm/tháng." },
      { status: 422 },
    );
  const loaded = await loadItServiceData(supabase).catch(() => null);
  if (!loaded)
    return NextResponse.json({ error: "Không đọc đủ các dịch vụ và kỳ hạn." }, { status: 500 });
  const today = vietnamToday();
  const validity = buildItServiceRows(loaded.services, loaded.periods, loaded.extras, today)
    .filter(({ service }) => selected.includes(service.category_id) && (!filter.service || service.id === filter.service))
    .map(({ service, status, extra }) => {
      const shown = status.current ?? status.last;
      return {
        category: loaded.categories.find((c) => c.id === service.category_id)?.name || "",
        service: service.name,
        identifier: service.identifier,
        provider: service.provider,
        contract: extra?.contract || "",
        invoice: extra?.invoice_number || "",
        starts: shown ? formatDate(shown.starts_on) : "",
        expires: status.last ? formatDate(status.last.expires_on) : "",
        days: status.state === "stopped" ? null : status.days,
        status: status.label,
        action: status.state === "expired" || status.state === "soon" ? renewalAction(extra?.contract) : status.state === "nodate" ? "Bổ sung ngày hết hạn" : "",
        last_amount: extra?.last_amount ?? 0,
      };
    });
  const subtitle = `${filter.year ? `Năm ${filter.year}` : "Tất cả năm"}${filter.month ? ` · Tháng ${filter.month}` : ""} · Ngày ghi nhận chi phí · Ngày xuất ${formatDate(today)}`;
  const report: LocalReport = {
    report_name: "BÁO CÁO CHI PHÍ CÔNG NGHỆ THÔNG TIN",
    summary: subtitle,
    columns: [
      { key: "date", label: "Ngày ghi nhận" },
      { key: "category", label: "Danh mục" },
      { key: "provider", label: "Nhà cung cấp" },
      { key: "service", label: "Dịch vụ" },
      { key: "description", label: "Nội dung" },
      { key: "amount_before_tax", label: "Trước thuế" },
      { key: "tax_amount", label: "VAT" },
      { key: "amount_after_tax", label: "Sau thuế" },
      { key: "payment", label: "Thanh toán" },
      { key: "invoice", label: "Số hóa đơn" },
    ],
    rows: rows.map((r) => ({
      date: formatDate(r.recognized_on),
      category: r.category_name,
      provider: r.provider,
      service: r.service_name || "",
      description: r.description,
      amount_before_tax: Number(r.amount_before_tax),
      tax_amount: Number(r.tax_amount),
      amount_after_tax: Number(r.amount_after_tax),
      payment:
        r.payment_status === "paid"
          ? `Đã thanh toán ${formatDate(r.paid_on)}`
          : r.payment_status === "unpaid"
            ? "Chưa thanh toán"
            : "Chưa xác nhận",
      invoice: r.document_number || "",
    })),
  };
  if (format === "pdf") {
    try {
      // Mỗi bảng tối đa 6 cột để in trọn trên một trang ngang.
      const parts = await Promise.all([
        renderReportPdf({
          ...report,
          summary: `${subtitle} · Tổng ${new Intl.NumberFormat("vi-VN").format(rows.reduce((n, r) => n + Number(r.amount_after_tax), 0))} ₫`,
          columns: ["date", "category", "provider", "description", "amount_after_tax", "payment"].map((key) => report.columns.find((c) => c.key === key)!),
        }),
        renderReportPdf({
          report_name: "TÌNH TRẠNG HIỆU LỰC DỊCH VỤ CNTT",
          summary: `Tính đến ngày ${formatDate(today)} · ${validity.length} dịch vụ`,
          columns: [
            { key: "service", label: "Dịch vụ" }, { key: "provider", label: "Nhà cung cấp" }, { key: "contract", label: "Hợp đồng" },
            { key: "expires", label: "Hết hạn" }, { key: "status", label: "Tình trạng" }, { key: "action", label: "Việc cần làm" },
          ],
          rows: validity,
        }),
      ]);
      const merged = await PDFDocument.create();
      merged.setTitle(report.report_name);
      for (const part of parts) {
        const source = await PDFDocument.load(part);
        for (const page of await merged.copyPages(source, source.getPageIndices())) merged.addPage(page);
      }
      const b = await merged.save();
      return new NextResponse(new Uint8Array(b), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="TDW-Chi-phi-CNTT-${filter.year || "all"}.pdf"`,
          "Cache-Control": "private, no-store",
        },
      });
    } catch {
      return NextResponse.json(
        {
          error:
            "Không tạo được PDF. Nếu quá 1.000 dòng, hãy lọc bớt hoặc xuất XLSX.",
        },
        { status: 422 },
      );
    }
  }
  const book = new ExcelJS.Workbook();
  book.creator = "TDW Management";
  async function sheet(
    name: string,
    title: string,
    headers: string[],
    values: unknown[][],
    moneyColumns: number[],
    note = subtitle,
    withTotals = true,
  ) {
    const s = book.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: 5 }],
      pageSetup: {
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });
    await addVehicleReportHeader(book, s, headers.length, title, note);
    s.getRow(5).values = headers;
    for (const v of values) s.addRow(v.map(safe));
    // Bảng hiệu lực không có dòng tổng: lần chi gần nhất của các dịch vụ thuộc nhiều năm khác nhau.
    const totals = withTotals ? s.addRow(["TỔNG CỘNG"]) : null;
    const lastRow = 5 + values.length;
    for (const c of totals ? moneyColumns : []) {
      totals!.getCell(c).value = values.reduce(
        (n, r) => n + (Number(r[c - 1]) || 0),
        0,
      );
      totals!.getCell(c).numFmt = '#,##0 "₫"';
    }
    s.columns.forEach(
      (c, i) =>
        (c.width = i === 0 ? 18 : moneyColumns.includes(i + 1) ? 20 : 28),
    );
    s.eachRow((r, n) => {
      if (n < 5) return;
      r.height = n === 5 ? 36 : 42;
      r.eachCell((c) => {
        c.alignment = { vertical: "middle", wrapText: true };
        c.border = { bottom: { style: "thin", color: { argb: "FFD2E2EA" } } };
        if (n === 5 || n === totals?.number) {
          c.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FF08769A" },
          };
          c.font = { bold: true, color: { argb: "FFFFFFFF" } };
        } else
          c.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: n % 2 ? "FFF2F7FA" : "FFFFFFFF" },
          };
      });
      for (const col of moneyColumns) {
        r.getCell(col).numFmt = '#,##0 "₫"';
        r.getCell(col).alignment = { horizontal: "right", vertical: "middle" };
      }
    });
    s.autoFilter = {
      from: { row: 5, column: 1 },
      to: { row: lastRow, column: headers.length },
    };
    s.pageSetup.printArea = `A1:${s.getColumn(headers.length).letter}${totals?.number ?? lastRow}`;
    return s;
  }
  const groups = new Map<string, { name: string; months: number[] }>();
  for (const r of rows) {
    const g = groups.get(r.category_id) || {
      name: r.category_name,
      months: Array(12).fill(0),
    };
    g.months[Number(r.recognized_on.slice(5, 7)) - 1] += Number(
      r.amount_after_tax,
    );
    groups.set(r.category_id, g);
  }
  await sheet(
    "Tong hop danh muc",
    "TỔNG HỢP CHI PHÍ CNTT THEO DANH MỤC",
    [
      "Danh mục",
      ...Array.from({ length: 12 }, (_, i) => `Tháng ${i + 1}`),
      "Tổng năm",
    ],
    [...groups.values()].map((g) => [
      g.name,
      ...g.months,
      g.months.reduce((s, n) => s + n, 0),
    ]),
    Array.from({ length: 13 }, (_, i) => i + 2),
  );
  await sheet(
    "Chi tiet chi phi",
    report.report_name,
    report.columns.map((c) => c.label),
    report.rows.map((r) => report.columns.map((c) => r[c.key])),
    [6, 7, 8],
  );
  await sheet(
    "Tinh trang hieu luc",
    "TÌNH TRẠNG HIỆU LỰC DỊCH VỤ CNTT",
    ["Danh mục", "Dịch vụ", "Tên miền / mã đường truyền", "Nhà cung cấp", "Hợp đồng", "Hóa đơn gần nhất", "Bắt đầu", "Hết hạn", "Còn lại (ngày)", "Tình trạng", "Việc cần làm", "Lần chi gần nhất"],
    validity.map((v) => [v.category, v.service, v.identifier, v.provider, v.contract, v.invoice, v.starts, v.expires, v.days ?? "", v.status, v.action, v.last_amount]),
    [12],
    `Tính đến ngày ${formatDate(today)} · ${validity.length} dịch vụ`,
    false,
  );
  const bytes = await book.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="TDW-Chi-phi-CNTT-${filter.year || "all"}.xlsx"`,
      "Cache-Control": "private, no-store",
      "X-Report-Row-Count": String(rows.length),
    },
  });
}
