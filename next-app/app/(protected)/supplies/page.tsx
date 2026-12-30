import Link from "next/link";
import { Fragment } from "react";
import { NavDropdown } from "@/components/nav-dropdown";
import { AppIcon, type AppIconName } from "@/components/app-icon";
import { ConfirmAction } from "@/components/app-modal";
import { ListPagination, parsePage } from "@/components/list-pagination";
import { PageHeader } from "@/components/page-header";
import { activeCategory, CategoryTabs, OtherCategoryHint } from "@/components/supply-quarter/category-tabs";
import { InvoiceImport } from "@/components/supply-quarter/invoice-import";
import { MatchSelect } from "@/components/supply-quarter/match-select";
import { PriceCompare } from "@/components/supply-quarter/price-compare";
import { ItemSummaryTable } from "@/components/supply-quarter/item-summary";
import { CostReportTable } from "@/components/supply-quarter/cost-report";
import { ProposalImport } from "@/components/supply-quarter/proposal-import";
import { can, requireAccess } from "@/lib/auth";
import { categoryLabels, purchaseStatusLabels, type PurchaseStatus, type SupplyCategory } from "@/lib/supply-quarter/db";
import { parseCostPeriod } from "@/lib/supply-quarter/cost-report";
import { family, foldText, rankCandidates, similarity } from "@/lib/supply-quarter/matching";
import { AddInvoiceLine, AddProposalLine, InvoiceHeaderEdit, InvoiceLineActions, ProposalLineActions } from "@/components/supply-quarter/line-editors";
import { ItemAdjust, type AdjustItem, type AdjustLine } from "@/components/supply-quarter/item-adjust";
import {
  estimatedPrices,
  getCostReport,
  itemSummary,
  getInvoices,
  getProposals,
  listPeriods,
  matchCandidates,
  pricePoints,
  reconcile,
  statusLabels,
  isSkipped,
  type ItemStatus,
} from "@/lib/supply-quarter/service";
import { deleteBatchAction, deleteInvoiceAction, deleteProposalAction } from "./quarter-actions";

export const metadata = { title: "VPP & Dụng cụ vệ sinh" };
export const dynamic = "force-dynamic";

type Section = "overview" | "proposals" | "purchases" | "prices" | "costs";
const sections: { key: Section; label: string; icon: AppIconName; hint: string; tone: string }[] = [
  { key: "overview", label: "Tổng quan", icon: "dashboard", hint: "Đề xuất, thực mua và tình trạng đủ/thiếu của quý", tone: "blue" },
  { key: "proposals", label: "Đề xuất theo quý", icon: "assets", hint: "Nhập file tổng hợp VPP / DCVS đã duyệt", tone: "amber" },
  { key: "purchases", label: "Mua thực tế", icon: "archive", hint: "Ghi nhận hoá đơn PDF, đối chiếu đủ/thiếu theo bộ phận", tone: "green" },
  { key: "prices", label: "So sánh giá", icon: "reports", hint: "Giá từng mặt hàng theo tháng / quý / năm, xuất báo cáo", tone: "violet" },
  { key: "costs", label: "Tổng chi phí", icon: "value", hint: "Tổng tiền VPP & DCVS từng quý / năm, xuất báo cáo", tone: "green" },
];

const money = (value: number) => Math.round(value).toLocaleString("vi-VN");
const qty = (value: number) => (Number.isInteger(value) ? value.toLocaleString("vi-VN") : value.toLocaleString("vi-VN", { maximumFractionDigits: 2 }));
const date = (value: string | null) => (value ? value.slice(0, 10).split("-").reverse().join("/") : "—");

function currentQuarter() {
  const now = new Date(Date.now() + 7 * 3600 * 1000);
  return { year: now.getUTCFullYear(), quarter: Math.floor(now.getUTCMonth() / 3) + 1 };
}

function StatusPill({ status }: { status: ItemStatus | "extra" }) {
  return <span className={`sq-status sq-status--${status}`}>{statusLabels[status]}</span>;
}

type Params = {
  section?: string;
  year?: string;
  quarter?: string;
  cat?: string;
  dept?: string;
  status?: string;
  q?: string;
  seller?: string;
  view?: string;
  page?: string;
  scope?: string;
  from?: string;
  to?: string;
};

export default async function SuppliesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { access } = await requireAccess();
  const params = await searchParams;
  const section: Section = sections.some((item) => item.key === params.section) ? (params.section as Section) : "overview";
  const canImport = can(access, "supplies.import") || can(access, "supplies.manage");
  const canDelete = can(access, "supplies.delete") || can(access, "supplies.manage");

  const periods = await listPeriods();
  const fallback = periods[0] ?? currentQuarter();
  const year = /^\d{4}$/.test(params.year ?? "") ? Number(params.year) : fallback.year;
  const quarter = /^[1-4]$/.test(params.quarter ?? "") ? Number(params.quarter) : (params.year ? 1 : fallback.quarter);
  const periodOptions = [...new Map([...periods, currentQuarter(), { year, quarter }].map((item) => [`${item.year}-${item.quarter}`, item])).values()]
    .sort((a, b) => b.year - a.year || b.quarter - a.quarter);
  const meta = sections.find((item) => item.key === section)!;
  const periodHref = (target: { year: number; quarter: number }, extra = "") => `/supplies?section=${section}&year=${target.year}&quarter=${target.quarter}${extra}`;
  // Hai mục có tab VPP / DCVS: đổi quý vẫn ở đúng tab đang xem.
  const requestedCategory = (section === "proposals" || section === "purchases") && (params.cat === "VPP" || params.cat === "DCVS") ? params.cat : undefined;

  const header = (
    <PageHeader
      eyebrow="HÀNH CHÍNH"
      title="Văn phòng phẩm & Dụng cụ vệ sinh"
      description="Đề xuất theo quý, ghi nhận mua thực tế từ hoá đơn, đối chiếu đủ/thiếu theo bộ phận và so sánh giá."
      actions={canImport ? (
        <div className="header-actions">
          <Link className="primary-button" href={`/supplies?section=proposals&year=${year}&quarter=${quarter}#import`}>+ Nhập đề xuất</Link>
          <Link className="secondary-button" href={`/supplies?section=purchases&year=${year}&quarter=${quarter}#import`}>+ Nhập hoá đơn</Link>
        </div>
      ) : null}
    />
  );

  const nav = (
    <NavDropdown current={meta.label} icon={meta.icon}>
    <nav aria-label="Phân hệ VPP & DCVS" className="vehicle-tabs supply-tabs">
      {sections.map((item) => (
        <Link aria-current={section === item.key ? "page" : undefined} className={section === item.key ? "active" : ""} href={`/supplies?section=${item.key}&year=${year}&quarter=${quarter}`} key={item.key}>
          <span className="vehicle-tab-icon"><AppIcon name={item.icon} size={19} /></span>{item.label}
        </Link>
      ))}
    </nav>
    </NavDropdown>
  );

  const periodBar = section === "prices" ? null : (
    <section className={`supply-command-bar supply-command-bar--${meta.tone}`}>
      <div className="supply-command-copy">
        <span><AppIcon name={meta.icon} size={22} /></span>
        <div><small>KHU VỰC ĐANG LÀM VIỆC</small><strong>{meta.label}</strong><p>{meta.hint}</p></div>
      </div>
      <div className="sq-period">
        <div className="sq-period-links" aria-label="Chọn quý">
          {periodOptions.slice(0, 6).map((item) => (
            <Link aria-current={item.year === year && item.quarter === quarter ? "page" : undefined} className={item.year === year && item.quarter === quarter ? "is-active" : ""} href={periodHref(item, requestedCategory ? `&cat=${requestedCategory}` : "")} key={`${item.year}-${item.quarter}`}>
              Q{item.quarter}/{item.year}
            </Link>
          ))}
        </div>
        <form action="/supplies" className="sq-period-form">
          <input name="section" type="hidden" value={section} />
          {requestedCategory ? <input name="cat" type="hidden" value={requestedCategory} /> : null}
          <select aria-label="Quý" defaultValue={quarter} name="quarter">{[1, 2, 3, 4].map((item) => <option key={item} value={item}>Quý {item}</option>)}</select>
          <select aria-label="Năm" defaultValue={year} name="year">{Array.from({ length: 6 }, (_, index) => currentQuarter().year + 1 - index).map((item) => <option key={item}>{item}</option>)}</select>
          <button className="secondary-button" type="submit">Xem</button>
        </form>
      </div>
    </section>
  );

  // ---------- Tổng chi phí theo quý / năm ----------
  if (section === "costs") {
    const thisYear = currentQuarter().year;
    const period = parseCostPeriod(params, thisYear);
    // Tab khác mang theo ?quarter= của quý đang xem; chỉ lọc quý khi người dùng chọn kỳ trong báo cáo này.
    if (!params.from) period.quarter = 0;
    const report = await getCostReport(period);
    const yearOptions = [...new Set([...Array.from({ length: 8 }, (_, index) => thisYear + 1 - index), period.from, period.to])].sort((a, b) => b - a);
    return (
      <>
        {header}
        {nav}
        <section className="panel sq-panel">
          <div className="panel-heading">
            <div><p className="eyebrow">BÁO CÁO TỔNG CHI PHÍ</p><h2>Chi phí VPP & DCVS theo quý / năm</h2></div>
            <div className="sq-export">
              <a className="primary-button" href={`/api/supplies/cost-report?from=${period.from}&to=${period.to}${period.quarter ? `&quarter=${period.quarter}` : ""}`}>Xuất Excel</a>
            </div>
          </div>
          <form action="/supplies" className="sq-period-form sq-cost-period">
            <input name="section" type="hidden" value="costs" />
            <label>Từ năm <select defaultValue={period.from} name="from">{yearOptions.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>đến năm <select defaultValue={period.to} name="to">{yearOptions.map((item) => <option key={item}>{item}</option>)}</select></label>
            <select aria-label="Quý" defaultValue={period.quarter || ""} name="quarter"><option value="">Cả 4 quý</option>{[1, 2, 3, 4].map((item) => <option key={item} value={item}>Quý {item}</option>)}</select>
            <button className="secondary-button" type="submit">Xem</button>
          </form>
          <CostReportTable canEdit={canImport} key={`${period.from}-${period.to}-${period.quarter}`} report={report} />
        </section>
      </>
    );
  }

  // ---------- So sánh giá ----------
  if (section === "prices") {
    const yearScope = params.scope === "year";
    const summaryQuarters = yearScope ? [1, 2, 3, 4] : [quarter];
    const scopeLabel = yearScope ? `năm ${year}` : `Q${quarter}/${year}`;
    const reportHref = `/api/supplies/quarter-report?year=${year}${yearScope ? "" : `&quarter=${quarter}`}`;
    const scopeHref = (scope: "quarter" | "year") => `/supplies?section=prices&year=${year}&quarter=${quarter}${scope === "year" ? "&scope=year" : ""}#summary`;
    const [points, estimates, summary] = await Promise.all([pricePoints(), estimatedPrices(), itemSummary(year, summaryQuarters)]);
    return (
      <>
        {header}
        {nav}
        <section className="panel sq-panel" id="summary">
          <div className="panel-heading">
            <div><p className="eyebrow">BÁO CÁO THEO MẶT HÀNG</p><h2>Tổng số lượng & tiền {scopeLabel}</h2></div>
            <div className="sq-export">
              <a className="primary-button" href={reportHref}>Xuất Excel {scopeLabel}</a>
            </div>
          </div>
          <div className="sq-report-bar">
            <nav aria-label="Kỳ báo cáo" className="sq-segment">
              <Link className={yearScope ? "" : "is-active"} href={scopeHref("quarter")}>Theo quý</Link>
              <Link className={yearScope ? "is-active" : ""} href={scopeHref("year")}>Cả năm</Link>
            </nav>
            <form action="/supplies#summary" className="sq-period-form">
              <input name="section" type="hidden" value="prices" />
              {yearScope ? <input name="scope" type="hidden" value="year" /> : (
                <select aria-label="Quý" defaultValue={quarter} name="quarter">{[1, 2, 3, 4].map((item) => <option key={item} value={item}>Quý {item}</option>)}</select>
              )}
              {yearScope ? <input name="quarter" type="hidden" value={quarter} /> : null}
              <select aria-label="Năm" defaultValue={year} name="year">{Array.from({ length: 6 }, (_, index) => currentQuarter().year + 1 - index).map((item) => <option key={item}>{item}</option>)}</select>
              <button className="secondary-button" type="submit">Xem</button>
            </form>
          </div>
          <ItemSummaryTable items={summary} quarters={summaryQuarters} scopeLabel={scopeLabel} />
        </section>
        <section className="panel sq-panel">
          <div className="panel-heading">
            <div><p className="eyebrow">SO SÁNH GIÁ</p><h2>Đơn giá thực mua theo thời gian</h2></div>
          </div>
          <PriceCompare estimates={estimates} exportHref={`/api/supplies/quarter-report?year=${year}&prices=1`} points={points} />
        </section>
      </>
    );
  }

  const [proposals, recon] = await Promise.all([getProposals(year, quarter), reconcile(year, quarter)]);
  const existingKeys = proposals.map((proposal) => `${proposal.year}-${proposal.quarter}-${proposal.category}`);
  const allDepartments = [...new Set(recon.rows.flatMap((row) => row.departments.map((dept) => dept.department)))].sort();

  // ---------- Tổng quan ----------
  if (section === "overview") {
    const { totals } = recon;
    const counted = totals.items - totals.skipped;
    const percent = counted ? Math.round((totals.enough + totals.over) / counted * 100) : 0;
    return (
      <>
        {header}
        {nav}
        {periodBar}
        <section className="metric-grid supply-metric-grid">
          <article className="metric-card supply-metric supply-metric--amber"><span><AppIcon name="assets" /></span><small>Đề xuất Q{quarter}/{year}</small><strong>{totals.items}</strong><p>{proposals.map((proposal) => `${proposal.category} ${proposal.lines.length}`).join(" · ") || "Chưa nhập đề xuất"}</p></article>
          <article className="metric-card supply-metric supply-metric--blue"><span><AppIcon name="value" /></span><small>Chi phí dự kiến</small><strong>{money(totals.estimated)} đ</strong><p>{totals.skipped ? `Không tính ${totals.skipped} mặt hàng không mua / chưa duyệt (${money(totals.skippedEstimated)} đ)` : "Theo đơn giá đã thuế trong đề xuất"}</p></article>
          <article className="metric-card supply-metric supply-metric--green"><span><AppIcon name="reports" /></span><small>Thực mua (hoá đơn)</small><strong>{money(totals.spent)} đ</strong><p>{totals.estimated ? `${Math.round(totals.spent / totals.estimated * 100)}% so với dự kiến` : "—"}{totals.extraSpent ? ` · ngoài đề xuất ${money(totals.extraSpent)} đ` : ""}</p></article>
          <article className="metric-card supply-metric supply-metric--violet"><span><AppIcon name="health" /></span><small>Đã đủ</small><strong>{percent}%</strong><p>{totals.enough + totals.over} đủ · {totals.short} thiếu · {totals.none} chưa mua{totals.skipped ? ` · ${totals.skipped} không mua/chưa duyệt` : ""}</p></article>
        </section>
        <section className="sq-overview-grid">
          <article className="panel sq-panel">
            <div className="panel-heading"><div><p className="eyebrow">THEO BỘ PHẬN</p><h2>Bộ phận đề xuất gì trong quý</h2></div></div>
            {recon.departments.length ? (
              <div className="table-wrap">
                <table className="sq-table">
                  <thead><tr><th>Bộ phận</th><th className="num">Mặt hàng</th><th className="num">Đủ</th><th className="num">Thiếu / chưa mua</th><th className="num">Dự kiến</th><th className="num">Thực mua*</th><th /></tr></thead>
                  <tbody>
                    {recon.departments.map((dept) => (
                      <tr key={dept.department}>
                        <td><strong>{dept.department}</strong></td>
                        <td className="num">{dept.items}</td>
                        <td className="num">{dept.enoughItems}</td>
                        <td className="num">{dept.short ? <span className="sq-text-warn">{dept.short}</span> : 0}</td>
                        <td className="num">{money(dept.estCost)}</td>
                        <td className="num">{money(dept.spent)}</td>
                        <td><Link className="text-button" href={`/supplies?section=purchases&year=${year}&quarter=${quarter}&view=dept&dept=${encodeURIComponent(dept.department)}#recon`}>Chi tiết</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="sq-muted">* Thực mua theo bộ phận là ước tính: số đã mua được chia theo tỷ lệ đề xuất, nhân đơn giá thực tế.</p>
              </div>
            ) : <p className="sq-empty">Chưa có đề xuất cho Quý {quarter}/{year}. {canImport ? <Link href={`/supplies?section=proposals&year=${year}&quarter=${quarter}#import`}>Nhập đề xuất</Link> : null}</p>}
          </article>
          <article className="panel sq-panel">
            <div className="panel-heading"><div><p className="eyebrow">CẦN XỬ LÝ</p><h2>Thiếu / chưa mua</h2></div><Link className="text-button" href={`/supplies?section=purchases&year=${year}&quarter=${quarter}&status=short#recon`}>Xem tất cả</Link></div>
            <ul className="sq-todo">
              {recon.rows.filter((row) => row.status === "short" || row.status === "none").slice(0, 10).map((row) => (
                <li key={row.line.id}>
                  <StatusPill status={row.status} />
                  <span><strong>{row.line.name}</strong><small>{categoryLabels[row.line.category]} · cần {qty(row.line.qtyOrder)} {row.line.unit} · đã mua {qty(row.bought)}</small></span>
                </li>
              ))}
              {!recon.rows.some((row) => row.status === "short" || row.status === "none") ? <li className="sq-empty">{recon.rows.length ? "Tất cả mặt hàng đã mua đủ 🎉" : "Chưa có dữ liệu."}</li> : null}
            </ul>
            {recon.extras.length ? <p className="sq-muted">{recon.extras.length} dòng hàng mua ngoài đề xuất · {money(recon.totals.extraSpent)} đ</p> : null}
          </article>
        </section>
      </>
    );
  }

  // ---------- Đề xuất ----------
  if (section === "proposals") {
    const search = String(params.q ?? "").trim().slice(0, 80);
    const needle = foldText(search);
    const deptFilter = String(params.dept ?? "");
    const statusFilter = params.status && params.status in purchaseStatusLabels ? (params.status as PurchaseStatus) : "";
    const hasFilter = Boolean(search || deptFilter || statusFilter);
    const linesOf = (category: SupplyCategory) => proposals.filter((proposal) => proposal.category === category).flatMap((proposal) => proposal.lines);
    const matches = (line: (typeof proposals)[number]["lines"][number]) =>
      (!needle || foldText(line.name).includes(needle))
      && (!deptFilter || line.allocations.some((item) => item.department === deptFilter && (item.qty > 0 || item.requested > 0)))
      && (!statusFilter || line.purchaseStatus === statusFilter);
    const totals = { VPP: linesOf("VPP").length, DCVS: linesOf("DCVS").length };
    const counts = { VPP: linesOf("VPP").filter(matches).length, DCVS: linesOf("DCVS").filter(matches).length };
    const category = activeCategory(params.cat, counts, totals);
    const departments = [...new Set(proposals.flatMap((proposal) => proposal.lines).flatMap((line) => line.allocations.map((item) => item.department)))].sort();
    const categoryHref = (target: SupplyCategory) => {
      const query = new URLSearchParams({ section, year: String(year), quarter: String(quarter), cat: target });
      if (search) query.set("q", search);
      if (deptFilter) query.set("dept", deptFilter);
      if (statusFilter) query.set("status", statusFilter);
      return `/supplies?${query.toString()}`;
    };
    const shown = proposals.filter((proposal) => proposal.category === category);
    return (
      <>
        {header}
        {nav}
        {periodBar}
        {canImport ? (
          <section className="panel sq-panel" id="import">
            <div className="panel-heading"><div><p className="eyebrow">NHẬP ĐỀ XUẤT</p><h2>Phiếu tổng hợp VPP / DCVS (.xlsx)</h2></div></div>
            <ProposalImport defaultQuarter={quarter} defaultYear={year} existing={existingKeys} />
          </section>
        ) : null}
        <div id="proposals">
          <CategoryTabs active={category} counts={counts} href={categoryHref} />
        </div>
        {shown.length ? shown.map((proposal) => {
          const lines = proposal.lines.filter(matches);
          const deptTotals = new Map<string, { items: number; cost: number }>();
          for (const line of proposal.lines) for (const allocation of line.allocations) {
            const entry = deptTotals.get(allocation.department) ?? { items: 0, cost: 0 };
            if (allocation.qty <= 0) continue;
            entry.items += 1;
            entry.cost += allocation.qty * line.unitPrice;
            deptTotals.set(allocation.department, entry);
          }
          return (
            <section className="panel sq-panel" key={proposal.id}>
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">{categoryLabels[proposal.category].toUpperCase()} · QUÝ {proposal.quarter}/{proposal.year}</p>
                  <h2>{proposal.lines.length} mặt hàng · {money(proposal.totalEstimated)} đ</h2>
                  <small className="sq-muted">
                    {[proposal.docNo && `Số ${proposal.docNo}`, proposal.proposedOn && `ngày ${date(proposal.proposedOn)}`, proposal.requester && `Đề nghị: ${proposal.requester}`, proposal.checker && `Kiểm tra: ${proposal.checker}`, proposal.approver && `Duyệt: ${proposal.approver}`, proposal.sourceFile].filter(Boolean).join(" · ")}
                  </small>
                </div>
                <div className="sq-export">
                {canImport ? <AddProposalLine nextLineNo={Math.max(0, ...proposal.lines.map((line) => line.lineNo)) + 1} proposalId={proposal.id} /> : null}
                {canDelete ? (
                  <ConfirmAction action={deleteProposalAction} confirmLabel="Xoá đề xuất" description={`Xoá đề xuất ${proposal.category} Quý ${proposal.quarter}/${proposal.year}? Hoá đơn đã ghi nhận vẫn giữ nguyên nhưng sẽ thành “ngoài đề xuất”.`} fields={{ id: proposal.id }} title="Xoá đề xuất?" triggerClassName="text-button text-danger" triggerLabel="Xoá phiếu" />
                ) : null}
                </div>
              </div>
              <div className="sq-dept-chips">
                {[...deptTotals.entries()].sort((a, b) => b[1].cost - a[1].cost).map(([department, value]) => (
                  <span className="sq-chip sq-chip--lg" key={department}><strong>{department}</strong> {value.items} mặt hàng · {money(value.cost)} đ</span>
                ))}
              </div>
              <form action="/supplies#proposals" className="sq-filters sq-filters--proposals" key={`${category}|${search}|${deptFilter}|${statusFilter}`}>
                <input name="section" type="hidden" value="proposals" />
                <input name="year" type="hidden" value={year} />
                <input name="quarter" type="hidden" value={quarter} />
                <input name="cat" type="hidden" value={category} />
                <label><span>Tìm mặt hàng</span><input defaultValue={search} name="q" placeholder="Tên hàng…" type="search" /></label>
                <label><span>Bộ phận</span>
                  <select defaultValue={deptFilter} name="dept"><option value="">Tất cả bộ phận</option>{departments.map((item) => <option key={item}>{item}</option>)}</select>
                </label>
                <label><span>Tình trạng</span>
                  <select defaultValue={statusFilter} name="status"><option value="">Tất cả</option>{Object.entries(purchaseStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                </label>
                <button className="secondary-button" type="submit">Lọc</button>
                {hasFilter ? <Link className="text-button" href={periodHref({ year, quarter }, `&cat=${category}`)} scroll={false}>Xoá lọc</Link> : null}
              </form>
              {hasFilter ? <p className="sq-muted">{lines.length} / {proposal.lines.length} mặt hàng · dự kiến {money(lines.reduce((sum, line) => sum + line.estCost, 0))} đ</p> : null}
              <div className="table-wrap">
                <table className="sq-table">
                  <thead><tr><th>#</th><th>Tên hàng</th><th>ĐVT</th><th className="num">Đề xuất</th><th className="num">Tồn</th><th className="num">Đặt mua</th><th>Bộ phận</th><th className="num">Đơn giá</th><th className="num">Dự kiến</th><th>Ghi chú</th>{canImport ? <th /> : null}</tr></thead>
                  <tbody>
                    {lines.map((line) => (
                      <tr className={line.purchaseStatus !== "buy" ? "is-skipped" : ""} key={line.id}>
                        <td>{line.lineNo}</td>
                        <td>
                          <strong>{line.name}</strong>
                          {line.approval ? <small className="sq-muted">{line.approval}</small> : null}
                          {line.deviationNote ? <small className="sq-dev-note">Ghi chú lệch: {line.deviationNote}</small> : null}
                          {line.purchaseStatus !== "buy" ? <small><span className={`sq-status sq-status--${line.purchaseStatus}`}>{purchaseStatusLabels[line.purchaseStatus]}</span>{line.skipReason ? <span className="sq-muted"> · {line.skipReason}</span> : null}</small> : null}
                        </td>
                        <td>{line.unit}</td>
                        <td className="num">{qty(line.qtyProposed)}</td>
                        <td className="num">{qty(line.qtyStock)}</td>
                        <td className="num"><strong>{qty(line.qtyOrder)}</strong></td>
                        <td>
                          <span className="sq-chips">
                            {line.allocations.map((item) => item.requested !== item.qty ? (
                              <span className="sq-chip sq-chip--cut" key={item.department} title={`Đề nghị ${qty(item.requested)}, sau duyệt ${qty(item.qty)}`}>
                                {item.department} <s>{qty(item.requested)}</s>{qty(item.qty)}
                              </span>
                            ) : <span className="sq-chip" key={item.department}>{item.department} {qty(item.qty)}</span>)}
                          </span>
                        </td>
                        <td className="num">{money(line.unitPrice)}</td>
                        <td className="num">{money(line.estCost)}</td>
                        <td className="sq-note">{line.note}</td>
                        {canImport ? <td><ProposalLineActions canDelete={canDelete} line={line} proposalId={proposal.id} /></td> : null}
                      </tr>
                    ))}
                    {!lines.length ? <tr><td className="sq-empty" colSpan={canImport ? 11 : 10}>{hasFilter ? "Không có mặt hàng khớp bộ lọc." : "Phiếu chưa có mặt hàng."}<OtherCategoryHint active={category} counts={counts} href={categoryHref} /></td></tr> : null}
                  </tbody>
                </table>
              </div>
            </section>
          );
        }) : <section className="panel sq-panel"><p className="sq-empty">Quý {quarter}/{year} chưa có đề xuất {categoryLabels[category].toLowerCase()}.<OtherCategoryHint active={category} counts={counts} href={categoryHref} /></p></section>}
      </>
    );
  }

  // ---------- Mua thực tế ----------
  const [{ batches, invoices }, context] = await Promise.all([getInvoices(year, quarter), matchCandidates(year, quarter)]);
  const options = context.candidates.map((item) => ({ id: item.id, name: item.name, category: item.category ?? "VPP" }));
  const view = params.view === "dept" ? "dept" : params.view === "invoices" ? "invoices" : "items";
  const deptFilter = String(params.dept ?? "");
  const statusFilter = String(params.status ?? "");
  const search = String(params.q ?? "").trim().slice(0, 80);
  const sellerFilter = String(params.seller ?? "");
  const sellers = [...new Set(invoices.map((invoice) => invoice.sellerName).filter(Boolean))].sort();
  const needle = foldText(search);

  const matchedRows = recon.rows.filter((row) =>
    (!deptFilter || row.departments.some((dept) => dept.department === deptFilter))
    && (!statusFilter || (statusFilter === "short" ? row.status === "short" || row.status === "none" : statusFilter === "skip" ? isSkipped(row.status) : row.status === statusFilter))
    && (!needle || foldText(row.line.name).includes(needle))
    && (!sellerFilter || row.sellers.includes(sellerFilter)));
  const extras = recon.extras.filter((line) => (!needle || foldText(line.name).includes(needle)) && (!sellerFilter || line.invoice.sellerName === sellerFilter) && (!statusFilter || statusFilter === "extra") && !deptFilter);
  const matchedDeptRows = recon.rows.flatMap((row) => row.departments.map((dept) => ({ row, dept })))
    .filter(({ row, dept }) => (!deptFilter || dept.department === deptFilter)
      && (!statusFilter || (statusFilter === "short" ? dept.status === "short" || dept.status === "none" : statusFilter === "skip" ? isSkipped(dept.status) : dept.status === statusFilter))
      && (!needle || foldText(row.line.name).includes(needle)))
    .sort((a, b) => a.dept.department.localeCompare(b.dept.department) || a.row.line.lineNo - b.row.line.lineNo);
  const countIn = (category: SupplyCategory, items: { line: { category: SupplyCategory } }[]) => items.filter((item) => item.line.category === category).length;
  const categoryTotals = { VPP: countIn("VPP", recon.rows), DCVS: countIn("DCVS", recon.rows) };
  // Hàng ngoài đề xuất chưa thuộc loại nào nên hiện ở cả hai tab; khi chỉ lọc nhóm này, tab đếm tổng mặt hàng.
  const matchedForTabs = view === "dept" ? matchedDeptRows.map(({ row }) => row) : matchedRows;
  const categoryCounts = statusFilter === "extra" ? categoryTotals : { VPP: countIn("VPP", matchedForTabs), DCVS: countIn("DCVS", matchedForTabs) };
  const catFilter = activeCategory(params.cat, categoryCounts, categoryTotals);
  const rows = matchedRows.filter((row) => row.line.category === catFilter);
  const deptRows = matchedDeptRows.filter(({ row }) => row.line.category === catFilter);
  // Hoá đơn có thể gồm cả hai loại nên phần Hoá đơn vẫn xem chung cả quý.
  const byInvoice = view === "invoices";
  const summaryRows = byInvoice ? recon.rows : recon.rows.filter((row) => row.line.category === catFilter);
  const summary = {
    items: summaryRows.length,
    enough: summaryRows.filter((row) => row.status === "enough").length,
    short: summaryRows.filter((row) => row.status === "short" || row.status === "none").length,
    over: summaryRows.filter((row) => row.status === "over").length,
    skipped: summaryRows.filter((row) => isSkipped(row.status)).length,
    spent: byInvoice ? recon.totals.spent : summaryRows.reduce((sum, row) => sum + row.spent, 0),
    estimated: summaryRows.filter((row) => !isSkipped(row.status)).reduce((sum, row) => sum + row.line.estCost, 0),
  };
  const PAGE_SIZE = 25;
  const page = parsePage(params.page);
  const pageParams: Record<string, string | undefined> = { section, year: String(year), quarter: String(quarter), view, cat: catFilter, dept: deptFilter || undefined, status: statusFilter || undefined, q: search || undefined, seller: sellerFilter || undefined, page: page > 1 ? String(page) : undefined };
  const filterHref = (patch: Record<string, string | undefined>) => {
    const merged: Record<string, string | undefined> = { ...pageParams, page: undefined, ...patch };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(merged)) if (value) query.set(key, value);
    return `/supplies?${query.toString()}#recon`;
  };
  const hasFilter = Boolean(deptFilter || statusFilter || search || sellerFilter);
  const list = view === "dept" ? deptRows : rows;
  const paged = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // ---- Dữ liệu cho nút "Điều chỉnh" và gợi ý ghép ----
  const allLines = invoices.flatMap((invoice) => invoice.lines.filter((line) => !line.promotional).map((line) => ({ line, invoice })));
  const reconById = new Map(recon.rows.map((row) => [row.line.id, row]));
  const aliasMap = new Map(Object.entries(context.aliases));
  const suggestedFor = (name: string) => rankCandidates(name, context.candidates, aliasMap, 4).map((item) => item.candidate.id);
  const toAdjustLine = ({ line, invoice }: (typeof allLines)[number], need: number): AdjustLine => {
    const current = line.proposalLineId ? reconById.get(line.proposalLineId) : undefined;
    const surplus = current ? current.bought - current.line.qtyOrder : 0;
    const takeable = current && surplus > 0 ? Math.min(surplus, line.quantity) : line.quantity;
    return {
      id: line.id,
      name: line.name,
      unit: line.unit,
      quantity: line.quantity,
      price: line.unitPriceWithVat,
      invoiceLabel: `${invoice.sellerName} · ${invoice.invoiceSerial} #${invoice.invoiceNo} · ${date(invoice.invoiceDate)}`,
      currentId: line.proposalLineId,
      currentName: current?.line.name ?? "",
      currentSurplus: surplus,
      suggestQty: Math.max(0, Math.min(need > 0 ? need : line.quantity, takeable)) || line.quantity,
      sameFamily: false,
    };
  };
  const adjustFor = (row: (typeof recon.rows)[number]): AdjustItem => {
    const need = row.line.qtyOrder - row.bought;
    const fam = family(row.line.name);
    const suggestions = allLines
      .filter(({ line }) => line.proposalLineId !== row.line.id)
      .map((entry) => ({ entry, sameFamily: Boolean(fam) && family(entry.line.name) === fam, score: similarity(entry.line.name, row.line.name) }))
      .filter((item) => item.sameFamily || item.score >= 0.45)
      .map((item) => ({ ...item, adjust: { ...toAdjustLine(item.entry, need), sameFamily: item.sameFamily } }))
      // Ưu tiên: dòng đang dư hoặc ngoài đề xuất, cùng loại, giống tên.
      .sort((a, b) => Number(b.adjust.currentSurplus > 0 || !b.adjust.currentId) - Number(a.adjust.currentSurplus > 0 || !a.adjust.currentId)
        || Number(b.sameFamily) - Number(a.sameFamily) || b.score - a.score)
      .slice(0, 8)
      .map((item) => item.adjust);
    return {
      id: row.line.id,
      purchaseStatus: row.line.purchaseStatus,
      skipReason: row.line.skipReason,
      name: row.line.name,
      unit: row.line.unit,
      qtyOrder: row.line.qtyOrder,
      bought: row.bought,
      matched: allLines.filter(({ line }) => line.proposalLineId === row.line.id).map((entry) => toAdjustLine(entry, need)),
      suggestions,
    };
  };
  const boughtByLine = Object.fromEntries(recon.rows.map((row) => [row.line.id, row.bought]));

  return (
    <>
      {header}
      {nav}
      {periodBar}
      {canImport ? (
        <section className="panel sq-panel" id="import">
          <div className="panel-heading"><div><p className="eyebrow">GHI NHẬN MUA THỰC TẾ</p><h2>Hoá đơn PDF của Quý {quarter}/{year}</h2></div><small className="sq-muted">Đổi quý ở thanh “Kỳ” phía trên trước khi nhập.</small></div>
          <InvoiceImport aliases={context.aliases} bought={boughtByLine} candidates={context.candidates} quarter={quarter} year={year} />
        </section>
      ) : null}

      <section className="panel sq-panel" id="recon">
        <div className="panel-heading">
          <div><p className="eyebrow">ĐỐI CHIẾU Q{quarter}/{year}</p><h2>Đề xuất ↔ thực mua</h2></div>
          <div className="sq-export">
            <a className="secondary-button" href={`/api/supplies/quarter-report?year=${year}&quarter=${quarter}`}>Xuất Excel quý</a>
          </div>
        </div>
        {byInvoice ? null : <CategoryTabs active={catFilter} counts={categoryCounts} href={(category) => filterHref({ cat: category }).replace("#recon", "")} />}
        <div className="sq-summary">
          <Link className={`sq-summary-item ${!statusFilter ? "is-active" : ""}`} href={filterHref({ status: undefined })}><strong>{summary.items}</strong><small>Mặt hàng</small></Link>
          <Link className={`sq-summary-item sq-summary-item--enough ${statusFilter === "enough" ? "is-active" : ""}`} href={filterHref({ status: "enough" })}><strong>{summary.enough}</strong><small>Đủ</small></Link>
          <Link className={`sq-summary-item sq-summary-item--short ${statusFilter === "short" ? "is-active" : ""}`} href={filterHref({ status: "short" })}><strong>{summary.short}</strong><small>Thiếu / chưa mua</small></Link>
          <Link className={`sq-summary-item sq-summary-item--over ${statusFilter === "over" ? "is-active" : ""}`} href={filterHref({ status: "over" })}><strong>{summary.over}</strong><small>Vượt</small></Link>
          {summary.skipped ? <Link className={`sq-summary-item sq-summary-item--skip ${statusFilter === "skip" ? "is-active" : ""}`} href={filterHref({ status: "skip" })}><strong>{summary.skipped}</strong><small>Không mua / chưa duyệt</small></Link> : null}
          <Link className={`sq-summary-item sq-summary-item--extra ${statusFilter === "extra" ? "is-active" : ""}`} href={filterHref({ status: "extra", view: "items" })}><strong>{recon.extras.length}</strong><small>Ngoài đề xuất</small></Link>
          <div className="sq-summary-item"><strong>{money(summary.spent)}</strong><small>Thực mua / {money(summary.estimated)} dự kiến</small></div>
        </div>

        <form action="/supplies#recon" className="sq-filters sq-filters--purchases" key={`${view}|${catFilter}|${search}|${deptFilter}|${statusFilter}|${sellerFilter}`}>
          <input name="section" type="hidden" value="purchases" />
          <input name="cat" type="hidden" value={catFilter} />
          <input name="year" type="hidden" value={year} />
          <input name="quarter" type="hidden" value={quarter} />
          <input name="view" type="hidden" value={view} />
          <label><span>Tìm mặt hàng</span><input defaultValue={search} name="q" placeholder="Tên hàng…" type="search" /></label>
          <label><span>Bộ phận</span>
            <select defaultValue={deptFilter} name="dept"><option value="">Tất cả bộ phận</option>{allDepartments.map((item) => <option key={item}>{item}</option>)}</select>
          </label>
          <label><span>Tình trạng</span>
            <select defaultValue={statusFilter} name="status"><option value="">Tất cả</option><option value="enough">Đủ</option><option value="short">Thiếu / chưa mua</option><option value="over">Vượt</option><option value="skip">Không mua / chưa duyệt</option><option value="extra">Ngoài đề xuất</option></select>
          </label>
          <label><span>Nhà cung cấp</span>
            <select defaultValue={sellerFilter} name="seller"><option value="">Tất cả</option>{sellers.map((item) => <option key={item}>{item}</option>)}</select>
          </label>
          <button className="secondary-button" type="submit">Lọc</button>
          {hasFilter ? <Link className="text-button" href={`/supplies?section=purchases&year=${year}&quarter=${quarter}&view=${view}&cat=${catFilter}#recon`}>Xoá lọc</Link> : null}
        </form>

        <div className="sq-segment sq-segment--views" role="tablist">
          <Link aria-selected={view === "items"} className={view === "items" ? "is-active" : ""} href={filterHref({ view: "items" })}>Theo mặt hàng</Link>
          <Link aria-selected={view === "dept"} className={view === "dept" ? "is-active" : ""} href={filterHref({ view: "dept" })}>Theo bộ phận</Link>
          <Link aria-selected={view === "invoices"} className={view === "invoices" ? "is-active" : ""} href={filterHref({ view: "invoices" })}>Hoá đơn ({invoices.length})</Link>
        </div>

        {view === "items" && statusFilter !== "extra" ? (
          <div className="table-wrap">
            <table className="sq-table">
              <thead><tr><th>Mặt hàng</th><th className="num">Duyệt mua</th><th className="num">Đã mua</th><th>Tình trạng</th><th>Bộ phận (duyệt → được chia)</th><th className="num">Giá dự kiến</th><th className="num">Giá thực tế</th><th className="num">Thành tiền</th><th>Nhà cung cấp</th></tr></thead>
              <tbody>
                {(paged as typeof rows).map((row) => {
                  const diff = row.avgPrice !== null && row.line.unitPrice ? (row.avgPrice - row.line.unitPrice) / row.line.unitPrice * 100 : null;
                  return (
                    <tr className={isSkipped(row.status) ? "is-skipped" : ""} key={row.line.id}>
                      <td>
                        <strong>{row.line.name}</strong><small className="sq-muted">{categoryLabels[row.line.category]} · {row.line.unit}</small>
                        {isSkipped(row.status) && row.line.skipReason ? <small className="sq-muted">Lý do: {row.line.skipReason}</small> : null}
                        {row.line.deviationNote ? <small className="sq-dev-note">Ghi chú lệch: {row.line.deviationNote}</small> : null}
                      </td>
                      <td className="num">{qty(row.line.qtyOrder)}</td>
                      <td className="num"><strong>{qty(row.bought)}</strong>{row.bought !== row.line.qtyOrder && row.bought > 0 ? <small className={row.bought < row.line.qtyOrder ? "sq-text-warn" : "sq-muted"}>{row.bought > row.line.qtyOrder ? "+" : ""}{qty(row.bought - row.line.qtyOrder)}</small> : null}</td>
                      <td>
                        <StatusPill status={row.status} />
                        {canImport ? <ItemAdjust item={adjustFor(row)} options={options} /> : null}
                      </td>
                      <td><span className="sq-chips">{row.departments.map((dept) => <span className={`sq-chip sq-chip--${dept.status}`} key={dept.department} title={statusLabels[dept.status]}>{dept.department} {qty(dept.target)}→{qty(dept.bought)}</span>)}</span></td>
                      <td className="num">{money(row.line.unitPrice)}</td>
                      <td className="num">{row.avgPrice !== null ? money(row.avgPrice) : "—"}{diff !== null && Math.abs(diff) >= 0.5 ? <small className={diff > 0 ? "sq-up" : "sq-down"}>{diff > 0 ? "▲" : "▼"} {Math.abs(diff).toFixed(1)}%</small> : null}</td>
                      <td className="num">{money(row.spent)}</td>
                      <td className="sq-note">{row.sellers.join(", ")}</td>
                    </tr>
                  );
                })}
                {!paged.length ? <tr><td className="sq-empty" colSpan={9}>{recon.rows.length ? "Không có mặt hàng khớp bộ lọc." : "Chưa có đề xuất để đối chiếu."}<OtherCategoryHint active={catFilter} counts={categoryCounts} href={(category) => filterHref({ cat: category })} /></td></tr> : null}
              </tbody>
            </table>
          </div>
        ) : null}

        {view === "dept" ? (
          <div className="table-wrap">
            <table className="sq-table">
              <thead><tr><th>Bộ phận</th><th>Mặt hàng</th><th className="num">Đề nghị</th><th className="num">Sau duyệt</th><th className="num">Được chia</th><th>Tình trạng</th><th className="num">Thiếu</th></tr></thead>
              <tbody>
                {(paged as typeof deptRows).map(({ row, dept }) => (
                  <tr key={`${row.line.id}-${dept.department}`}>
                    <td><strong>{dept.department}</strong></td>
                    <td>
                      {row.line.name}<small className="sq-muted">{categoryLabels[row.line.category]} · {row.line.unit}</small>
                      {dept.requested !== dept.target && row.line.deviationNote ? <small className="sq-dev-note">{row.line.deviationNote}</small> : null}
                    </td>
                    <td className="num">{dept.requested !== dept.target ? <s className="sq-muted">{qty(dept.requested)}</s> : qty(dept.requested)}</td>
                    <td className="num">{qty(dept.target)}</td>
                    <td className="num"><strong>{qty(dept.bought)}</strong></td>
                    <td><StatusPill status={dept.status} /></td>
                    <td className="num">{dept.bought < dept.target ? <span className="sq-text-warn">{qty(dept.target - dept.bought)}</span> : "—"}</td>
                  </tr>
                ))}
                {!paged.length ? <tr><td className="sq-empty" colSpan={7}>Không có dữ liệu khớp bộ lọc.<OtherCategoryHint active={catFilter} counts={categoryCounts} href={(category) => filterHref({ cat: category })} /></td></tr> : null}
              </tbody>
            </table>
            <p className="sq-muted">Đủ/thiếu tính theo số sau duyệt. Khi mua thiếu, số đã mua được chia cho các bộ phận theo tỷ lệ số sau duyệt.</p>
          </div>
        ) : null}

        {view !== "invoices" && list.length > PAGE_SIZE ? (
          <ListPagination anchor="recon" basePath="/supplies" label={view === "dept" ? "dòng" : "mặt hàng"} page={page} pageParam="page" pageSize={PAGE_SIZE} params={pageParams} total={list.length} />
        ) : null}

        {view === "items" && (statusFilter === "extra" || (!statusFilter && extras.length)) ? (
          <>
            <h3 className="sq-subhead">Mua ngoài đề xuất ({extras.length})</h3>
            <p className="sq-muted">Chưa rõ loại nên hiện ở cả hai tab. Ghép với mặt hàng đề xuất nếu đây là cùng một hàng — hệ thống nhớ cho các lần sau.</p>
            <div className="table-wrap">
              <table className="sq-table sq-table--compact">
                <thead><tr><th>Hàng trên hoá đơn</th><th className="num">SL</th><th className="num">Đơn giá gồm thuế</th><th className="num">Thành tiền</th><th>Hoá đơn</th><th>Ghép với</th></tr></thead>
                <tbody>
                  {extras.map((line) => (
                    <tr key={line.id}>
                      <td><strong>{line.name}</strong><small className="sq-muted">{line.unit}</small></td>
                      <td className="num">{qty(line.quantity)}</td>
                      <td className="num">{money(line.unitPriceWithVat)}</td>
                      <td className="num">{money(line.totalWithVat)}</td>
                      <td className="sq-note">{line.invoice.sellerName}<br />{line.invoice.invoiceSerial} #{line.invoice.invoiceNo} · {date(line.invoice.invoiceDate)}</td>
                      <td><MatchSelect disabled={!canImport} lineId={line.id} options={options} quantity={line.quantity} suggested={suggestedFor(line.name)} value={line.proposalLineId} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        {view === "invoices" ? (
          <>
            {batches.length ? (
              <div className="sq-batches">
                {batches.map((batch) => (
                  <div className="sq-batch" key={batch.id}>
                    <span><strong>Lượt nhập {date(batch.createdAt)}</strong><small>{batch.fileCount} file · {(batch.archiveBytes / 1024).toFixed(0)} KB{batch.createdByName ? ` · ${batch.createdByName}` : ""}</small></span>
                    {batch.hasArchive ? <a className="secondary-button" href={`/api/supplies/quarter-archive/${batch.id}`}>Tải file nén (.zip)</a> : null}
                    {canDelete ? <ConfirmAction action={deleteBatchAction} confirmLabel="Xoá lượt nhập" description="Xoá toàn bộ hoá đơn của lượt nhập này cùng file nén? Không thể hoàn tác." fields={{ id: batch.id }} title="Xoá lượt nhập hoá đơn?" triggerClassName="text-button text-danger" triggerLabel="Xoá" /> : null}
                  </div>
                ))}
              </div>
            ) : null}
            <div className="table-wrap">
              <table className="sq-table">
                <thead><tr><th>Ngày</th><th>Nhà cung cấp</th><th>Ký hiệu / số</th><th className="num">Dòng hàng</th><th className="num">Tổng tiền</th><th>File</th><th /></tr></thead>
                <tbody>
                  {invoices.filter((invoice) => !sellerFilter || invoice.sellerName === sellerFilter).map((invoice) => (
                    <Fragment key={invoice.id}>
                    <tr>
                      <td>{date(invoice.invoiceDate)}</td>
                      <td><strong>{invoice.sellerName}</strong><small className="sq-muted">{invoice.sellerTaxCode ? `MST ${invoice.sellerTaxCode}` : ""}</small></td>
                      <td>{invoice.invoiceSerial} #{invoice.invoiceNo}</td>
                      <td className="num">{invoice.lines.length}</td>
                      <td className="num">
                        <strong>{money(invoice.totalAmount)}</strong>
                        {(() => {
                          const lineSum = invoice.lines.reduce((sum, line) => sum + line.totalWithVat, 0);
                          return Math.abs(lineSum - invoice.totalAmount) > 5 ? <small className="sq-warn-inline">Tổng các dòng {money(lineSum)}</small> : null;
                        })()}
                      </td>
                      <td className="sq-note">{invoice.fileName}</td>
                      <td className="sq-line-tools">{canImport ? <InvoiceHeaderEdit invoice={invoice} /> : null}{canDelete ? <ConfirmAction action={deleteInvoiceAction} confirmLabel="Xoá hoá đơn" description={`Xoá hoá đơn ${invoice.invoiceSerial} #${invoice.invoiceNo}?`} fields={{ id: invoice.id }} title="Xoá hoá đơn?" triggerClassName="text-button text-danger" triggerLabel="Xoá" /> : null}</td>
                    </tr>
                    <tr className="sq-invoice-lines">
                      <td colSpan={7}>
                        <details>
                          <summary>Xem {invoice.lines.length} dòng hàng · sửa / ghép lại mặt hàng</summary>
                          <table className="sq-table sq-table--compact">
                            <tbody>
                              {invoice.lines.map((line) => (
                                <tr key={line.id}>
                                  <td>{line.name}{line.promotional ? <small className="sq-muted">Khuyến mãi · không tính</small> : null}</td>
                                  <td className="num">{qty(line.quantity)} {line.unit}</td>
                                  <td className="num">{money(line.unitPriceWithVat)}</td>
                                  <td className="num">{money(line.totalWithVat)}</td>
                                  <td>{line.promotional ? "—" : <MatchSelect disabled={!canImport} lineId={line.id} options={options} quantity={line.quantity} suggested={suggestedFor(line.name)} value={line.proposalLineId} />}</td>
                                  {canImport ? <td className="sq-line-tools"><InvoiceLineActions canDelete={canDelete} invoiceId={invoice.id} line={line} options={options} /></td> : null}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {canImport ? <AddInvoiceLine invoiceId={invoice.id} options={options} /> : null}
                        </details>
                      </td>
                    </tr>
                    </Fragment>
                  ))}
                  {!invoices.length ? <tr><td className="sq-empty" colSpan={7}>Chưa ghi nhận hoá đơn nào cho Quý {quarter}/{year}.</td></tr> : null}
                </tbody>
                {invoices.length ? <tfoot><tr><td colSpan={4}>Tổng {invoices.length} hoá đơn</td><td className="num"><strong>{money(invoices.reduce((sum, invoice) => sum + invoice.totalAmount, 0))}</strong></td><td colSpan={2} /></tr></tfoot> : null}
              </table>
            </div>
          </>
        ) : null}
      </section>
    </>
  );
}
