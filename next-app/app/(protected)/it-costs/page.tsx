import Link from "next/link";
import { can, requireModuleAccess } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";
import { NavDropdown } from "@/components/nav-dropdown";
import { AppIcon } from "@/components/app-icon";
import { ModalTrigger } from "@/components/app-modal";
import {
  ItServiceForm,
  ItCategoryForm,
  ItManualEntry,
  ItEntryEdit,
} from "@/components/it-cost-forms";
import { ItCostImport } from "@/components/it-cost-import";
import { ItDocumentImport } from "@/components/it-document-import";
import { ItServiceTable } from "@/components/it-service-table";
import { ItProviderPanel, ItProvidersProvider } from "@/components/it-providers";
import type { ItProvider } from "@/lib/it-providers";
import { ItReport } from "@/components/it-cost-report";
import { parseItFilter } from "@/lib/it-costs";
import { buildItServiceRows, type ItServiceState } from "@/lib/it-service-status";
import { loadItServiceData } from "@/lib/it-service-data";
import { ensureItCategories } from "@/lib/db/rpc/it-costs";
import { formatDate, formatMoney, vietnamToday } from "@/lib/format";

export const metadata = { title: "Chi phí công nghệ thông tin" };
const tabs = [
  ["overview", "Tổng quan"],
  ["services", "Dịch vụ & gia hạn"],
  ["costs", "Chi phí & hóa đơn"],
  ["reports", "Báo cáo"],
  ["categories", "Danh mục"],
  // Mở từ mục Chi phí & hóa đơn, không hiện thành tab riêng.
  ["documents", "Hồ sơ chứng từ"],
] as const;
const serviceStates: [ItServiceState | "", string][] = [
  ["", "Tất cả"],
  ["expired", "Đã hết hạn"],
  ["soon", "Sắp hết hạn"],
  ["nodate", "Chưa có ngày hạn"],
  ["active", "Còn hiệu lực"],
  ["stopped", "Ngừng dùng"],
];
type CostRow = {
  line_id: string;
  entry_id: string;
  recognized_on: string;
  provider: string;
  payment_status: string;
  paid_on: string | null;
  category_name: string;
  service_name: string | null;
  document_id: string | null;
  description: string;
  amount_after_tax: number;
};
type Summary = {
  total: number;
  unpaid: number;
  count: number;
  groups: {
    category_id: string;
    category_name: string;
    month: number;
    amount: number;
  }[];
};
export default async function ItCostsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { access, supabase } = await requireModuleAccess("it_costs");
  const params = await searchParams;
  const today = vietnamToday(),
    tab = tabs.some((t) => t[0] === params.tab)
      ? String(params.tab)
      : "overview";
  const filter = parseItFilter({
      ...params,
      year:
        params.year ??
        (tab === "documents" ? "" : today.slice(0, 4)),
    });
  const manage = can(access, "it_costs.manage"),
    importable = can(access, "it_costs.import"),
    settings = can(access, "it_costs.settings"),
    exportable = can(access, "reports.it_costs.export");
  if (tab === "categories" && !settings)
    return <p className="form-error">Bạn chưa có quyền cấu hình danh mục.</p>;
  await ensureItCategories();
  const [loaded, providerList] = await Promise.all([
    loadItServiceData(supabase).catch(() => null),
    supabase.rpc("it_provider_list", {}),
  ]);
  if (!loaded || providerList.error)
    return (
      <section className="panel">
        <h2>Chưa tải được phân hệ CNTT</h2>
        <p className="muted">Kiểm tra kết nối cơ sở dữ liệu rồi tải lại trang.</p>
      </section>
    );
  const { categories, services, periods } = loaded;
  const providers = providerList.data as ItProvider[];
  const rows = buildItServiceRows(services, periods, loaded.extras, today);
  const countOf = (state: ItServiceState) => rows.filter((r) => r.status.state === state).length;
  const due = rows.filter((r) => r.status.state === "expired" || r.status.state === "soon");
  const state = serviceStates.some(([k]) => k && k === params.state) ? String(params.state) : "";
  const href = (patch: Record<string, string>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({
      ...filter,
      tab,
      ...patch,
    }))
      if (v) q.set(k, String(v));
    return `/it-costs?${q}`;
  };
  const pageStart = (filter.page - 1) * 20;
  let summary: Summary = { total: 0, unpaid: 0, count: 0, groups: [] },
    costRows: CostRow[] = [],
    previousTotal: number | null = null;
  let docs: {
    id: string;
    name: string;
    kind: string;
    provider: string;
    number: string;
    issued_on: string;
    created_at: string;
  }[] = [];
  let count = 0;
  let pageError = "";
  let drafts: {
    id: string;
    provider: string;
    recognized_on: string;
    status: string;
  }[] = [];
  if (["overview", "costs", "reports"].includes(tab)) {
    const r = await supabase.rpc("it_cost_summary", { target_filter: filter });
    if (r.error) pageError = "Không tải được tổng chi phí.";
    else summary = r.data as Summary;
    if (tab === "overview" && filter.year) {
      const before = await supabase.rpc("it_cost_summary", { target_filter: { year: String(Number(filter.year) - 1) } });
      if (!before.error) previousTotal = (before.data as Summary).total;
    }
    if (tab === "costs") {
      const [r, d] = await Promise.all([
        supabase
          .rpc("it_filtered_costs", { target_filter: filter })
          .order("recognized_on", { ascending: false })
          .order("line_id")
          .range(pageStart, pageStart + 19),
        supabase
          .from("it_cost_entries")
          .select("id,provider,recognized_on,status")
          .in("status", ["draft", "cancelled"])
          .order("created_at", { ascending: false })
          .limit(20),
      ]);
      if (r.error || d.error) pageError = "Không tải được danh sách chi phí.";
      else {
        costRows = r.data as CostRow[];
        drafts = d.data;
      }
      count = summary.count;
    }
  }
  if (tab === "documents") {
    let q = supabase
      .from("it_documents")
      .select("id,name,kind,provider,number,issued_on,created_at", {
        count: "exact",
      });
    if (filter.provider) q = q.eq("provider", filter.provider);
    if (filter.year)
      q = q
        .gte("issued_on", `${filter.year}-01-01`)
        .lt("issued_on", `${Number(filter.year) + 1}-01-01`);
    const r = await q
      .order("created_at", { ascending: false })
      .order("id")
      .range(pageStart, pageStart + 19);
    if (r.error) pageError = "Không tải được chứng từ.";
    else {
      docs = r.data;
      count = r.count || 0;
    }
  }
  const last = Math.max(1, Math.ceil(count / 20));
  return (
    <ItProvidersProvider providers={providers}>
    <div className="it-cost-page">
      <PageHeader
        eyebrow="CÔNG NGHỆ THÔNG TIN"
        title="Chi phí công nghệ thông tin"
        description="Thả hóa đơn PDF vào để ghi nhận chi phí, theo dõi ngày hết hạn và nhắc gia hạn từng dịch vụ."
        actions={
          <>
            {importable && manage ? (
              <ItCostImport
                categories={categories}
                services={services}
                periods={periods}
              />
            ) : null}
            {manage ? (
              <ItManualEntry
                categories={categories}
                services={services}
                periods={periods}
              />
            ) : null}
          </>
        }
      />
      <NavDropdown
        current={tabs.find(([key]) => key === (tab === "documents" ? "costs" : tab))?.[1] ?? "Chi phí CNTT"}
        icon={tab === "overview" ? "server" : tab === "reports" ? "reports" : tab === "categories" ? "settings" : tab === "services" ? "timeline" : "assets"}
      >
      <nav className="it-tabs" aria-label="Các mục chi phí CNTT">
        {tabs
          .filter((t) => t[0] !== "documents" && (t[0] !== "categories" || settings))
          .map(([key, title]) => (
            <Link
              key={key}
              href={`/it-costs?tab=${key}`}
              aria-current={tab === key || (key === "costs" && tab === "documents") ? "page" : undefined}
            >
              <AppIcon
                name={
                  key === "overview"
                    ? "server"
                    : key === "reports"
                      ? "reports"
                      : key === "categories"
                        ? "settings"
                        : key === "services"
                          ? "timeline"
                          : "assets"
                }
              />
              {title}
            </Link>
          ))}
      </nav>
      </NavDropdown>
      {["costs", "reports", "documents"].includes(tab) ? (
        <form
          key={`${tab}:${JSON.stringify(filter)}`}
          className="panel it-filter"
          method="get"
        >
          <input type="hidden" name="tab" value={tab} />
          <label>
            Năm
            <select name="year" defaultValue={filter.year}>
              <option value="">Tất cả năm</option>
              {Array.from(
                { length: Math.min(31, Number(today.slice(0, 4)) + 4 - 2000) },
                (_, i) => String(Number(today.slice(0, 4)) + 3 - i),
              ).map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
          {tab !== "documents" ? (
            <>
              <label>
                Tháng
                <select name="month" defaultValue={filter.month}>
                  <option value="">Tất cả tháng</option>
                  {Array.from({ length: 12 }, (_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Danh mục
                <select name="category" defaultValue={filter.category}>
                  <option value="">Tất cả danh mục</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
          {tab !== "documents" ? (
            <label>
              Dịch vụ
              <select name="service" defaultValue={filter.service}>
                <option value="">Tất cả dịch vụ</option>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {tab ? (
            <label>
              Nhà cung cấp
              <select name="provider" defaultValue={filter.provider}>
                <option value="">Tất cả nhà cung cấp</option>
                {filter.provider && !providers.some((p) => p.name === filter.provider) ? <option>{filter.provider}</option> : null}
                {providers.map((p) => (
                  <option key={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          {tab !== "documents" ? (
            <>
              <label>
                Thanh toán
                <select name="payment" defaultValue={filter.payment}>
                  <option value="">Tất cả trạng thái</option>
                  <option value="paid">Đã thanh toán</option>
                  <option value="unpaid">Chưa thanh toán</option>
                  <option value="unconfirmed">Chưa xác nhận</option>
                </select>
              </label>
              <label>
                Từ khóa
                <input name="q" defaultValue={filter.q} maxLength={200} />
              </label>
            </>
          ) : null}
          <div className="it-filter-actions">
            <button className="primary-button">Lọc</button>
            <Link className="secondary-button" href={`/it-costs?tab=${tab}`}>
              Đặt lại
            </Link>
          </div>
        </form>
      ) : null}
      {pageError ? (
        <p className="form-error" role="alert">
          {pageError}
        </p>
      ) : null}
      {tab === "overview" ? (
        <>
          {!services.length && !summary.count ? (
            <section className="panel">
              <h2>Bắt đầu từ các hóa đơn của năm nay</h2>
              <p className="muted">
                Bấm “Nhập hóa đơn PDF” rồi chọn tất cả hóa đơn cùng lúc. Hệ thống đọc nhà cung cấp, số tiền và thời hạn;
                dịch vụ nào hóa đơn không ghi ngày bắt đầu thì bạn chọn ngày.
              </p>
            </section>
          ) : null}
          <div className="it-metrics">
            <section className="panel">
              <AppIcon name="value" />
              <form className="it-year-form" method="get">
                <label htmlFor="it-year">Chi phí năm</label>
                <select id="it-year" name="year" defaultValue={filter.year}>
                  {Array.from({ length: 10 }, (_, i) => String(Number(today.slice(0, 4)) + 1 - i)).map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
                <button className="text-button">Xem</button>
              </form>
              <strong>{formatMoney(summary.total)}</strong>
              <small>
                {previousTotal ? `Năm ${Number(filter.year) - 1}: ${formatMoney(previousTotal)} · ` : ""}Đã gồm VAT
              </small>
            </section>
            <section className="panel">
              <AppIcon name="timeline" />
              <p>Cần gia hạn / ký lại</p>
              <strong>{due.length}</strong>
              <small>{countOf("expired")} đã hết hạn · {countOf("soon")} sắp hết hạn</small>
            </section>
            <section className="panel">
              <AppIcon name="server" />
              <p>Chưa có ngày hạn</p>
              <strong>{countOf("nodate")}</strong>
              <small>
                {countOf("nodate") ? <Link href="/it-costs?tab=services&state=nodate">Bổ sung để được nhắc →</Link> : "Tất cả dịch vụ đều đã có ngày hạn"}
              </small>
            </section>
          </div>
          <section className="panel">
            <div className="section-heading">
              <h2>Cần gia hạn / ký lại hợp đồng</h2>
              <Link href="/it-costs?tab=services">Xem tất cả dịch vụ →</Link>
            </div>
            {due.length ? (
              <ItServiceTable rows={due} categories={categories} services={services} periods={periods} manage={manage} importable={importable} canDelete={can(access, "it_costs.delete")} />
            ) : (
              <p className="muted">Chưa có dịch vụ nào đến hạn nhắc.</p>
            )}
          </section>
          <section className="panel">
            <div className="section-heading">
              <h2>Chi phí theo danh mục</h2>
            </div>
            {!summary.count ? <p className="muted">Chưa có khoản chi trong năm {filter.year}.</p> : null}
            <div className="it-category-totals">
              {categories.map((c) => {
                const total = summary.groups
                  .filter((g) => g.category_id === c.id)
                  .reduce((s, g) => s + Number(g.amount), 0);
                if (!total) return null;
                return (
                  <Link
                    href={href({ tab: "costs", category: c.id, page: "1" })}
                    key={c.id}
                  >
                    <span>{c.name}</span>
                    <strong>{formatMoney(total)}</strong>
                  </Link>
                );
              })}
            </div>
          </section>
        </>
      ) : null}
      {tab === "services" ? (
        <section className="panel">
          <div className="section-heading">
            <h2>Dịch vụ và ngày hết hạn</h2>
            {manage ? (
              <ModalTrigger title="Thêm dịch vụ CNTT" triggerLabel="+ Dịch vụ" triggerClassName="secondary-button">
                <ItServiceForm categories={categories} />
              </ModalTrigger>
            ) : null}
          </div>
          <nav className="it-chips" aria-label="Lọc theo tình trạng">
            {serviceStates.map(([key, title]) => (
              <Link key={key} href={`/it-costs?tab=services${key ? `&state=${key}` : ""}`} aria-current={state === key}>
                {title} ({key ? countOf(key) : rows.length})
              </Link>
            ))}
          </nav>
          <ItServiceTable
            rows={rows.filter((r) => !state || r.status.state === state)}
            categories={categories}
            services={services}
            periods={periods}
            manage={manage}
            importable={importable}
            canDelete={can(access, "it_costs.delete")}
          />
        </section>
      ) : null}
      {tab === "costs" ? (
        <section className="panel">
          <div className="section-heading">
            <h2>Chi phí đã ghi nhận: {formatMoney(summary.total)}</h2>
            <div className="it-row-actions">
              <Link className="text-button" href="/it-costs?tab=documents">Hồ sơ chứng từ</Link>
              {importable && manage ? <ItDocumentImport categories={categories} services={services} periods={periods} /> : null}
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Ngày / Nhà cung cấp</th>
                  <th>Danh mục / Dịch vụ</th>
                  <th>Nội dung</th>
                  <th>Sau thuế</th>
                  <th>Thanh toán</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {costRows.map((l) => (
                  <tr key={l.line_id}>
                    <td>
                      {formatDate(l.recognized_on)}
                      <small>{l.provider}</small>
                    </td>
                    <td>
                      <strong>{l.category_name}</strong>
                      <small>{l.service_name || "Chi một lần"}</small>
                    </td>
                    <td className="it-description">{l.description}</td>
                    <td className="it-money">
                      {formatMoney(l.amount_after_tax)}
                    </td>
                    <td>
                      <span
                        className={`status-pill ${l.payment_status === "paid" ? "status-pill--active" : l.payment_status === "unpaid" ? "status-pill--retiring" : "status-pill--attention"}`}
                      >
                        {l.payment_status === "paid"
                          ? "Đã thanh toán"
                          : l.payment_status === "unpaid"
                            ? "Chưa thanh toán"
                            : "Chưa xác nhận"}
                      </span>
                    </td>
                    <td>
                      <div className="it-row-actions">
                        {l.document_id ? (
                          <a className="text-button" href={`/api/it-costs/documents/${l.document_id}`} target="_blank" rel="noreferrer">
                            Xem PDF
                          </a>
                        ) : null}
                        {manage ? (
                          <ItEntryEdit
                            id={l.entry_id}
                            categories={categories}
                            services={services}
                            periods={periods}
                            canRemove={can(access, "it_costs.delete")}
                          />
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!costRows.length ? (
            <p className="muted">Chưa có khoản chi phù hợp.</p>
          ) : null}
          {drafts.length ? (
            <details>
              <summary>Bản nháp / đã hủy gần đây ({drafts.length})</summary>
              {drafts.map((d) => (
                <div className="it-toolbar" key={d.id}>
                  <span>
                    {formatDate(d.recognized_on)} · {d.provider} ·{" "}
                    {d.status === "draft" ? "Bản nháp" : "Đã hủy"}
                  </span>
                  {manage ? (
                    <ItEntryEdit
                      id={d.id}
                      categories={categories}
                      services={services}
                      periods={periods}
                      canRemove={can(access, "it_costs.delete")}
                    />
                  ) : null}
                </div>
              ))}
            </details>
          ) : null}
        </section>
      ) : null}
      {tab === "documents" ? (
        <section className="panel">
          <h2>Hồ sơ chứng từ</h2>
          <p className="muted">
            Chứng từ lưu riêng; tổng tiền chỉ tính khi bạn xác nhận khoản chi.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Chứng từ</th>
                  <th>Nhà cung cấp</th>
                  <th>Số / Ngày</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.name}</strong>
                      <small>
                        {
                          {
                            invoice: "Hóa đơn",
                            contract: "Hợp đồng",
                            quote: "Báo giá",
                            other: "Khác",
                          }[d.kind]
                        }
                      </small>
                    </td>
                    <td>{d.provider || "—"}</td>
                    <td>
                      {d.number || "—"}
                      <small>{formatDate(d.issued_on)}</small>
                    </td>
                    <td>
                      <div className="it-row-actions">
                        <a
                          className="text-button"
                          href={`/api/it-costs/documents/${d.id}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Xem
                        </a>
                        <a
                          className="text-button"
                          href={`/api/it-costs/documents/${d.id}?download=1`}
                        >
                          Tải xuống
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!docs.length ? <p className="muted">Chưa có chứng từ.</p> : null}
        </section>
      ) : null}
      {tab === "reports" ? (
        <ItReport
          categories={categories}
          summary={summary}
          filter={filter}
          services={rows}
          canExport={exportable}
        />
      ) : null}
      {tab === "categories" && settings ? (
        <section className="panel">
          <div className="section-heading">
            <h2>Danh mục chi phí</h2>
            <ModalTrigger title="Thêm danh mục" triggerLabel="+ Danh mục">
              <ItCategoryForm />
            </ModalTrigger>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Danh mục</th>
                  <th>Mã</th>
                  <th>Thứ tự</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{c.code}</td>
                    <td>{c.sort_order}</td>
                    <td>{c.active ? "Đang sử dụng" : "Ngừng sử dụng"}</td>
                    <td>
                      <ModalTrigger
                        title="Sửa danh mục"
                        triggerLabel="Sửa"
                        triggerClassName="text-button"
                      >
                        <ItCategoryForm initial={c} />
                      </ModalTrigger>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      {tab === "categories" && settings ? <ItProviderPanel /> : null}
      {["costs", "documents"].includes(tab) ? (
        <div className="it-pagination">
          <span>
            {count} dòng · 20 dòng/trang · Trang {filter.page}/{last}
          </span>
          <div>
            {filter.page > 1 ? (
              <Link
                className="secondary-button"
                href={href({ page: String(filter.page - 1) })}
              >
                Trước
              </Link>
            ) : null}
            {filter.page < last ? (
              <Link
                className="secondary-button"
                href={href({ page: String(filter.page + 1) })}
              >
                Sau
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
    </ItProvidersProvider>
  );
}
