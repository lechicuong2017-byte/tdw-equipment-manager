import { NextRequest, NextResponse } from "next/server";
import { can, hasModule, requireAccess } from "@/lib/auth";
import { parseCostPeriod } from "@/lib/supply-quarter/cost-report";
import { renderCostReportXlsx } from "@/lib/supply-quarter/cost-report-xlsx";
import { getCostReport } from "@/lib/supply-quarter/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { access } = await requireAccess();
  if (!hasModule(access, "supplies") || !(can(access, "supplies.view") || can(access, "reports.supplies.export"))) {
    return NextResponse.json({ error: "Không có quyền xuất báo cáo." }, { status: 403 });
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
  const params = request.nextUrl.searchParams;
  const period = parseCostPeriod({ from: params.get("from"), to: params.get("to"), quarter: params.get("quarter") }, Number(today.slice(0, 4)));
  const bytes = await renderCostReportXlsx(await getCostReport(period), today.split("-").reverse().join("/"));
  const years = period.from === period.to ? period.from : `${period.from}-${period.to}`;
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="TDW_TONG-HOP-CHI-PHI-VPP-DCVS_${period.quarter ? `Q${period.quarter}_` : ""}${years}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
