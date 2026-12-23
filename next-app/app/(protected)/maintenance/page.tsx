import Link from "next/link";
import { ConfirmAction, ModalTrigger } from "@/components/app-modal";
import {
  AutoSubmitSearchInput,
  AutoSubmitSelect,
  InstantFilterForm,
} from "@/components/auto-submit-select";
import { ListPagination, parsePage } from "@/components/list-pagination";
import { InteractiveTableRow } from "@/components/interactive-table-row";
import { MaintenanceForms } from "@/components/maintenance-forms";
import { MaintenanceLogEditor } from "@/components/maintenance-log-editor";
import { MaintenancePlanEditor } from "@/components/maintenance-plan-editor";
import { MaintenanceQuickExtend } from "@/components/maintenance-quick-extend";
import { MaintenanceReminderButton } from "@/components/maintenance-reminder-button";
import { PageHeader } from "@/components/page-header";
import { SectionTabs } from "@/components/section-tabs";
import { can, requireAccess } from "@/lib/auth";
import { formatDate, formatMoney, vietnamToday } from "@/lib/format";
import { addDays, MAINTENANCE_UPCOMING_DAYS } from "@/lib/maintenance-schedule";
import {
  deleteMaintenanceRecord,
  toggleMaintenancePlan,
} from "./actions";

export const metadata = { title: "Bảo trì" };

const frequencyLabels: Record<string, string> = {
  MONTHLY: "Hàng tháng",
  QUARTERLY: "Hàng quý",
  YEARLY: "Hàng năm",
};

type RelatedAsset =
  | { id?: string; asset_code?: string; asset_name?: string }
  | { id?: string; asset_code?: string; asset_name?: string }[]
  | null;

function getRelatedAsset(value: RelatedAsset) {
  return Array.isArray(value) ? value[0] : value;
}

const PLAN_PAGE_SIZE = 15;
const LOG_PAGE_SIZE = 20;

type PlanTab = "plans" | "overdue" | "upcoming";
type MaintenanceTab = PlanTab | "logs";
const maintenanceTabs: readonly string[] = ["plans", "overdue", "upcoming", "logs"];

const planTabText: Record<PlanTab, { eyebrow: string; title: string; empty: string }> = {
  plans: { eyebrow: "KẾ HOẠCH", title: "Tất cả kế hoạch bảo trì", empty: "Chưa có kế hoạch bảo trì." },
  overdue: { eyebrow: "QUÁ HẠN", title: "Kế hoạch đã quá hạn", empty: "Không có kế hoạch nào quá hạn." },
  upcoming: {
    eyebrow: "SẮP ĐẾN HẠN",
    title: `Đến hạn trong ${MAINTENANCE_UPCOMING_DAYS} ngày tới`,
    empty: `Không có kế hoạch nào đến hạn trong ${MAINTENANCE_UPCOMING_DAYS} ngày tới.`,
  },
};

type SearchParams = {
  tab?: string;
  q?: string;
  department?: string;
  group?: string;
  type?: string;
  year?: string;
  plan?: string;
  ppage?: string;
  lpage?: string;
};

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase, access } = await requireAccess();
  const canManage = can(access, "maintenance.manage");
  const params = await searchParams;
  const tab = (maintenanceTabs.includes(String(params.tab)) ? params.tab : "plans") as MaintenanceTab;
  const today = vietnamToday();
  const upcomingLimit = addDays(today, MAINTENANCE_UPCOMING_DAYS);
  const search = String(params.q ?? "").trim().slice(0, 80);
  const department = String(params.department ?? "");
  const group = String(params.group ?? "");
  const type = String(params.type ?? "");
  const year = /^\d{4}$/.test(String(params.year ?? "")) ? String(params.year) : "";
  const planFilter = String(params.plan ?? "");
  const planPage = parsePage(params.ppage);
  const logPage = parsePage(params.lpage);
  const hasAssetFilter = Boolean(search || department || group || type);
  const hasFilter = hasAssetFilter || Boolean(year || planFilter);

  // Lọc theo thiết bị: tìm danh sách thiết bị khớp trước, rồi lọc kế hoạch/nhật ký theo các thiết bị đó.
  let filteredAssetIds: string[] | null = null;
  if (hasAssetFilter) {
    let assetQuery = supabase.from("assets").select("id").limit(5000);
    if (search) {
      const safe = search.replace(/[,()%*\\]/g, " ").trim();
      if (safe) assetQuery = assetQuery.or(`asset_code.ilike.%${safe}%,asset_name.ilike.%${safe}%`);
    }
    if (department === "UNASSIGNED") assetQuery = assetQuery.is("department_id", null);
    else if (department) assetQuery = assetQuery.eq("department_id", department);
    if (group) assetQuery = assetQuery.eq("asset_group", group);
    if (type) assetQuery = assetQuery.eq("asset_type", type);
    const { data: matched } = await assetQuery;
    filteredAssetIds = (matched ?? []).map((item: { id: string }) => item.id);
  }
  const noAssetMatch = filteredAssetIds !== null && filteredAssetIds.length === 0;

  const noMatchIds = ["00000000-0000-0000-0000-000000000000"];
  const buildPlanQuery = (target: PlanTab, countOnly: boolean) => {
    let query = supabase
      .from("maintenance_plans")
      .select("id, batch_id, scope_type, scope_value, asset_id, title, frequency, next_due_date, note, active, repeat_enabled, assets(id, asset_code, asset_name)", { count: "exact", head: countOnly })
      .order("active", { ascending: false })
      .order("next_due_date")
      .order("id");
    if (filteredAssetIds) query = query.in("asset_id", noAssetMatch ? noMatchIds : filteredAssetIds);
    if (planFilter && planFilter !== "none") query = query.eq("id", planFilter);
    if (year) query = query.gte("next_due_date", `${year}-01-01`).lte("next_due_date", `${year}-12-31`);
    if (target === "overdue") query = query.eq("active", true).lt("next_due_date", today);
    if (target === "upcoming") {
      query = query.eq("active", true).gte("next_due_date", today).lte("next_due_date", upcomingLimit);
    }
    return query;
  };
  const planTab: PlanTab = tab === "logs" ? "plans" : tab;
  // Tab nhật ký chỉ cần số đếm của kế hoạch, không tải danh sách.
  let planListQuery = buildPlanQuery(planTab, tab === "logs");
  if (tab !== "logs") planListQuery = planListQuery.range((planPage - 1) * PLAN_PAGE_SIZE, planPage * PLAN_PAGE_SIZE - 1);

  let logListQuery = supabase
    .from("maintenance_logs")
    .select("id, asset_id, plan_id, maintenance_date, action_type, description, cost, vendor, warranty_months, performed_by, note, assets(id, asset_code, asset_name)", { count: "exact", head: tab !== "logs" })
    .order("maintenance_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (filteredAssetIds) logListQuery = logListQuery.in("asset_id", noAssetMatch ? noMatchIds : filteredAssetIds);
  if (planFilter === "none") logListQuery = logListQuery.is("plan_id", null);
  else if (planFilter) logListQuery = logListQuery.eq("plan_id", planFilter);
  if (year) logListQuery = logListQuery.gte("maintenance_date", `${year}-01-01`).lte("maintenance_date", `${year}-12-31`);
  if (tab === "logs") logListQuery = logListQuery.range((logPage - 1) * LOG_PAGE_SIZE, logPage * LOG_PAGE_SIZE - 1);

  const [
    { data: assets },
    { data: allPlans },
    { data: plans, count: planTotal },
    { data: logs, count: logTotal },
    { data: settings },
    { data: departments },
    { data: logDates },
    { count: allPlanCount },
    { count: overdueCount },
    { count: upcomingCount },
  ] = await Promise.all([
    canManage ? supabase
      .from("assets")
      .select("id, asset_code, asset_name, asset_group, asset_group_label, asset_type, department_legacy_name, departments(name)")
      .is("deleted_at", null)
      .order("asset_code")
      .limit(500) : Promise.resolve({ data: [] }),
    supabase
      .from("maintenance_plans")
      .select("id, batch_id, scope_type, scope_value, asset_id, title, frequency, next_due_date, active, assets(id, asset_code, asset_name)")
      .order("active", { ascending: false })
      .order("next_due_date")
      .limit(1000),
    planListQuery,
    logListQuery,
    supabase
      .from("settings")
      .select("setting_type,setting_value,display_name")
      .in("setting_type", ["asset_group", "asset_type", "maintenance_type"])
      .eq("active", true)
      .order("setting_type")
      .order("sort_order"),
    supabase.from("departments").select("id,name").order("name"),
    supabase.from("maintenance_logs").select("maintenance_date").limit(10000),
    buildPlanQuery("plans", true),
    buildPlanQuery("overdue", true),
    buildPlanQuery("upcoming", true),
  ]);

  const logIds = (logs ?? []).map((log) => log.id);
  const { data: maintenanceMedia } = logIds.length
    ? await supabase
        .from("media_files")
        .select("owner_id")
        .eq("owner_type", "MAINTENANCE")
        .in("owner_id", logIds)
    : {
        data: [] as { owner_id: string }[],
      };

  const canDelete = can(access, "maintenance.delete");
  const assetOptions = assets ?? [];
  const settingRows = settings ?? [];
  const assetGroups = settingRows
    .filter((item) => item.setting_type === "asset_group")
    .map((item) => ({ value: item.setting_value, label: item.display_name }));
  const assetTypes = settingRows
    .filter((item) => item.setting_type === "asset_type")
    .map((item) => ({ value: item.setting_value, label: item.display_name }));
  const maintenanceTypes = settingRows
    .filter((item) => item.setting_type === "maintenance_type");
  const assetOptionById = new Map(assetOptions.map((asset) => [asset.id, asset]));
  const planOptions = (allPlans ?? [])
    .filter((plan) => plan.active)
    .map((plan) => {
      const asset = assetOptionById.get(plan.asset_id);
      return {
        id: plan.id,
        batch_id: plan.batch_id,
        asset_id: plan.asset_id,
        asset_group: asset?.asset_group ?? "",
        asset_group_label: asset?.asset_group_label ?? "",
        title: plan.title,
        frequency: plan.frequency,
        scope_type: plan.scope_type,
        scope_value: plan.scope_value,
        next_due_date: plan.next_due_date,
      };
    });
  const editPlanOptions = (allPlans ?? []).map((plan) => ({
    id: plan.id,
    asset_id: plan.asset_id,
    title: plan.title,
  }));
  const maintenanceTypeLabels = new Map(
    maintenanceTypes.map((item) => [item.setting_value, item.display_name]),
  );
  const groupLabels = new Map(assetGroups.map((item) => [item.value, item.label]));
  const typeLabels = new Map(assetTypes.map((item) => [item.value, item.label]));
  const batchSizes = new Map<string, number>();
  // Gia hạn cả đợt chỉ áp dụng cho kế hoạch đang chạy và còn cùng hạn.
  const duePeerKey = (plan: { batch_id: string; next_due_date: string }) => `${plan.batch_id}:${plan.next_due_date}`;
  const duePeers = new Map<string, number>();
  (allPlans ?? []).forEach((plan) => {
    if (plan.active) duePeers.set(duePeerKey(plan), (duePeers.get(duePeerKey(plan)) ?? 0) + 1);
    batchSizes.set(plan.batch_id, (batchSizes.get(plan.batch_id) ?? 0) + 1);
  });
  const currentYear = Number(today.slice(0, 4));
  const yearOptions = [...new Set([
    currentYear,
    ...(logDates ?? []).map((item: { maintenance_date: string }) => Number(String(item.maintenance_date).slice(0, 4))),
  ])].filter((item) => item > 1990).sort((a, b) => b - a);
  const planFilterOptions = (allPlans ?? []).map((plan) => {
    const asset = getRelatedAsset(plan.assets);
    return { id: plan.id, label: `${plan.title}${asset?.asset_code ? ` · ${asset.asset_code}` : ""}${plan.active ? "" : " (tạm dừng)"}` };
  });
  const filterParams: Record<string, string | undefined> = {
    q: search || undefined,
    department: department || undefined,
    group: group || undefined,
    type: type || undefined,
    year: year || undefined,
    plan: planFilter || undefined,
  };
  const pageParams = { tab: tab === "plans" ? undefined : tab, ...filterParams };
  // Đổi tab giữ nguyên bộ lọc nhưng quay về trang đầu.
  const tabHref = (target: MaintenanceTab, keepFilters = true) => {
    const query = new URLSearchParams();
    if (target !== "plans") query.set("tab", target);
    if (keepFilters) Object.entries(filterParams).forEach(([key, value]) => { if (value) query.set(key, value); });
    const text = query.toString();
    return `/maintenance${text ? `?${text}` : ""}`;
  };
  const maintenanceMediaCountByLog = new Map<string, number>();
  (maintenanceMedia ?? []).forEach((item) => {
    maintenanceMediaCountByLog.set(
      item.owner_id,
      (maintenanceMediaCountByLog.get(item.owner_id) ?? 0) + 1,
    );
  });

  return (
    <>
      <PageHeader
        eyebrow="BẢO TRÌ"
        title="Bảo trì thiết bị"
        description="Kế hoạch và lịch sử được đọc trực tiếp từ CSDL, giới hạn theo quyền từng thiết bị."
        actions={
          access.roles.includes("admin") ? <MaintenanceReminderButton /> : null
        }
      />

      {canManage ? (
        <MaintenanceForms
          actionTypes={(maintenanceTypes ?? []).map((item) => ({
            value: item.setting_value,
            label: item.display_name,
          }))}
          assetGroups={assetGroups}
          assets={assetOptions}
          assetTypes={assetTypes}
          plans={planOptions}
          today={today}
        />
      ) : null}

      <SectionTabs
        active={tab}
        label="Mục bảo trì thiết bị"
        tabs={[
          { key: "plans", label: "Tất cả kế hoạch", icon: "assets", count: allPlanCount ?? 0, href: tabHref("plans") },
          { key: "overdue", label: "Quá hạn", icon: "alertCircle", count: overdueCount ?? 0, alert: true, href: tabHref("overdue") },
          { key: "upcoming", label: "Sắp đến hạn", icon: "timeline", count: upcomingCount ?? 0, href: tabHref("upcoming") },
          { key: "logs", label: "Nhật ký bảo trì", icon: "maintenance", count: logTotal ?? 0, href: tabHref("logs") },
        ]}
      />

      <section className="panel maint-filter-panel" aria-label="Bộ lọc bảo trì">
        <InstantFilterForm className="maint-filter">
          {tab !== "plans" ? <input name="tab" type="hidden" value={tab} /> : null}
          <label className="maint-filter-field maint-filter-search">
            <span>Tên thiết bị</span>
            <span className="search-field">
              <span aria-hidden="true">⌕</span>
              <AutoSubmitSearchInput defaultValue={search} name="q" placeholder="Mã hoặc tên thiết bị…" />
            </span>
          </label>
          <label className="maint-filter-field">
            <span>Bộ phận</span>
            <AutoSubmitSelect defaultValue={department} name="department">
              <option value="">Tất cả bộ phận</option>
              <option value="UNASSIGNED">Chưa phân bộ phận</option>
              {(departments ?? []).map((item: { id: string; name: string }) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </AutoSubmitSelect>
          </label>
          <label className="maint-filter-field">
            <span>Nhóm thiết bị</span>
            <AutoSubmitSelect defaultValue={group} name="group">
              <option value="">Tất cả nhóm</option>
              {assetGroups.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </AutoSubmitSelect>
          </label>
          <label className="maint-filter-field">
            <span>Loại thiết bị</span>
            <AutoSubmitSelect defaultValue={type} name="type">
              <option value="">Tất cả loại</option>
              {assetTypes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </AutoSubmitSelect>
          </label>
          <label className="maint-filter-field">
            <span>Năm bảo trì</span>
            <AutoSubmitSelect defaultValue={year} name="year">
              <option value="">Tất cả năm</option>
              {yearOptions.map((item) => <option key={item} value={item}>{item}</option>)}
            </AutoSubmitSelect>
          </label>
          <label className="maint-filter-field maint-filter-plan">
            <span>Kế hoạch liên quan</span>
            <AutoSubmitSelect defaultValue={planFilter} name="plan">
              <option value="">Tất cả kế hoạch</option>
              <option value="none">Không gắn kế hoạch</option>
              {planFilterOptions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </AutoSubmitSelect>
          </label>
        </InstantFilterForm>
        {hasFilter ? (
          <div className="maint-filter-summary">
            <span>Đang lọc: <strong>{allPlanCount ?? 0}</strong> kế hoạch · <strong>{logTotal ?? 0}</strong> nhật ký</span>
            <Link className="text-button" href={tabHref(tab, false)} scroll={false}>Xóa bộ lọc</Link>
          </div>
        ) : null}
      </section>

      <section className="module-list-grid">
        {tab !== "logs" ? <article className="panel" id="maintenance-plans">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">{planTabText[planTab].eyebrow}</p>
              <h2>{planTabText[planTab].title}</h2>
            </div>
            <small>{planTotal ?? 0} kế hoạch</small>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Thiết bị / kế hoạch</th>
                  <th>Chu kỳ / phạm vi</th>
                  <th>Hạn tiếp theo</th>
                  <th>Trạng thái</th>
                  <th aria-label="Thao tác">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {(plans ?? []).map((plan) => {
                  const asset = getRelatedAsset(plan.assets);
                  const isOverdue = plan.active && plan.next_due_date < today;
                  const batchSize = batchSizes.get(plan.batch_id) ?? 1;
                  const scopeLabel = plan.scope_type === "GROUP"
                    ? `Nhóm: ${groupLabels.get(plan.scope_value) ?? plan.scope_value}`
                    : plan.scope_type === "TYPE"
                      ? `Loại: ${typeLabels.get(plan.scope_value) ?? plan.scope_value}`
                      : "Một thiết bị";
                  return (
                    <InteractiveTableRow key={plan.id}>
                      <td>
                        <Link className="asset-name" href={`/assets/${plan.asset_id}`} prefetch={false}>
                          <strong>{plan.title}</strong>
                          <small>{asset?.asset_code} · {asset?.asset_name}</small>
                          <small>{scopeLabel}{batchSize > 1 ? ` · ${batchSize} thiết bị` : ""}</small>
                        </Link>
                      </td>
                      <td>
                        {frequencyLabels[plan.frequency] ?? plan.frequency}
                        <small className="table-note plan-repeat-note">
                          {plan.repeat_enabled ? "Lặp lại" : "Một lần"}
                        </small>
                      </td>
                      <td className={isOverdue ? "text-danger" : ""}>{formatDate(plan.next_due_date)}</td>
                      <td>
                        <div className="plan-status-cell">
                          <span className={`status-pill ${plan.active ? (isOverdue ? "status-danger" : "") : "status-muted"}`}>
                            {plan.active ? (isOverdue ? "Quá hạn" : "Đang theo dõi") : "Tạm dừng"}
                          </span>
                          {canManage && plan.active ? (
                            <MaintenanceQuickExtend
                              assetLabel={asset?.asset_code ?? "Thiết bị"}
                              batchPeers={duePeers.get(duePeerKey(plan)) ?? 1}
                              frequencyLabel={frequencyLabels[plan.frequency] ?? plan.frequency}
                              plan={{
                                id: plan.id,
                                title: plan.title,
                                frequency: plan.frequency,
                                next_due_date: plan.next_due_date,
                              }}
                              today={today}
                            />
                          ) : null}
                        </div>
                      </td>
                      <td>
                          <div className="row-actions">
                            <ModalTrigger
                              description={`${asset?.asset_code ?? ""} · ${scopeLabel}`}
                              eyebrow="CHI TIẾT KẾ HOẠCH"
                              size="medium"
                              title={plan.title}
                              triggerClassName="text-button row-detail-trigger"
                              triggerLabel="Xem"
                            >
                              <dl className="record-detail-grid">
                                <div><dt>Thiết bị</dt><dd>{asset?.asset_name || "—"}</dd></div>
                                <div><dt>Chu kỳ</dt><dd>{frequencyLabels[plan.frequency] ?? plan.frequency}</dd></div>
                                <div><dt>Phạm vi</dt><dd>{scopeLabel}</dd></div>
                                <div><dt>Số thiết bị</dt><dd>{batchSize}</dd></div>
                                <div><dt>Hạn tiếp theo</dt><dd>{formatDate(plan.next_due_date)}</dd></div>
                                <div><dt>Trạng thái</dt><dd>{plan.active ? (isOverdue ? "Quá hạn" : "Đang theo dõi") : "Tạm dừng"}</dd></div>
                                <div className="record-detail-wide"><dt>Lặp lại</dt><dd>{plan.repeat_enabled ? "Có" : "Không"}</dd></div>
                                <div className="record-detail-wide"><dt>Ghi chú</dt><dd>{plan.note || "—"}</dd></div>
                              </dl>
                            </ModalTrigger>
                            {canManage ? (
                              <MaintenancePlanEditor
                                batchSize={batchSize}
                                plan={{
                                  id: plan.id,
                                  title: plan.title,
                                  frequency: plan.frequency,
                                  next_due_date: plan.next_due_date,
                                  note: plan.note,
                                  active: plan.active,
                                  repeat_enabled: plan.repeat_enabled,
                                }}
                                scopeLabel={scopeLabel}
                              />
                            ) : null}
                            {canManage ? (
                              <form action={toggleMaintenancePlan}>
                                <input name="id" type="hidden" value={plan.id} />
                                <input name="active" type="hidden" value={String(!plan.active)} />
                                <button className="text-button" type="submit">
                                  {plan.active ? "Tạm dừng" : "Bật lại"}
                                </button>
                              </form>
                            ) : null}
                            {canDelete ? (
                              <ConfirmAction
                                action={deleteMaintenanceRecord}
                                description={`Kế hoạch “${plan.title}” sẽ bị xóa. Các nhật ký đã ghi vẫn được giữ lại nhưng không còn gắn với kế hoạch này.`}
                                fields={{ id: plan.id, kind: "plan" }}
                                title="Xóa kế hoạch bảo trì?"
                              />
                            ) : null}
                          </div>
                        </td>
                    </InteractiveTableRow>
                  );
                })}
                {!plans?.length ? (
                  <tr>
                    <td className="empty-cell" colSpan={5}>
                      {hasFilter ? "Không có kế hoạch nào khớp bộ lọc." : planTabText[planTab].empty}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <ListPagination
            anchor="maintenance-plans"
            basePath="/maintenance"
            label="kế hoạch"
            page={planPage}
            pageParam="ppage"
            pageSize={PLAN_PAGE_SIZE}
            params={pageParams}
            total={planTotal ?? 0}
          />
        </article> : null}

        {tab === "logs" ? <article className="panel" id="maintenance-logs">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">LỊCH SỬ</p>
              <h2>Nhật ký bảo trì</h2>
            </div>
            <small>{logTotal ?? 0} bản ghi</small>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Ngày / thiết bị</th>
                  <th>Nội dung</th>
                  <th>Thực hiện</th>
                  <th className="align-right">Chi phí</th>
                  <th>Hình ảnh</th>
                  <th aria-label="Thao tác">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {(logs ?? []).map((log) => {
                  const asset = getRelatedAsset(log.assets);
                  return (
                    <InteractiveTableRow key={log.id}>
                      <td>
                        <Link className="asset-name" href={`/maintenance/${log.id}`} prefetch={false}>
                          <strong>{formatDate(log.maintenance_date)}</strong>
                          <small>{asset?.asset_code} · {asset?.asset_name}</small>
                        </Link>
                      </td>
                      <td>
                        <strong className="table-secondary">
                          {maintenanceTypeLabels.get(log.action_type) ?? (log.action_type || "Bảo trì")}
                        </strong>
                        <small className="table-note">{log.description}</small>
                      </td>
                      <td>{log.performed_by || log.vendor || "—"}</td>
                      <td className="align-right">{formatMoney(log.cost)}</td>
                      <td>
                        <div className="maintenance-media-cell">
                          <span className="table-note">
                            {maintenanceMediaCountByLog.get(log.id) ?? 0} ảnh bảo trì
                          </span>
                          {canManage ? (
                            <Link className="text-button" href={`/maintenance/${log.id}#maintenance-media`}>
                              Quản lý ảnh
                            </Link>
                          ) : null}
                        </div>
                      </td>
                      <td>
                          <div className="row-actions">
                            <ModalTrigger
                              description={`${asset?.asset_code ?? ""} · ${asset?.asset_name ?? "Thiết bị"}`}
                              eyebrow="CHI TIẾT BẢO TRÌ"
                              size="medium"
                              title={maintenanceTypeLabels.get(log.action_type) ?? (log.action_type || "Bảo trì")}
                              triggerClassName="text-button row-detail-trigger"
                              triggerLabel="Xem"
                            >
                              <div className="record-detail-stack">
                                <dl className="record-detail-grid">
                                  <div><dt>Ngày bảo trì</dt><dd>{formatDate(log.maintenance_date)}</dd></div>
                                  <div><dt>Chi phí</dt><dd>{formatMoney(log.cost)}</dd></div>
                                  <div><dt>Người thực hiện</dt><dd>{log.performed_by || "—"}</dd></div>
                                  <div><dt>Đơn vị thực hiện</dt><dd>{log.vendor || "—"}</dd></div>
                                  <div><dt>Bảo hành thêm</dt><dd>{log.warranty_months ? `${log.warranty_months} tháng` : "—"}</dd></div>
                                  <div><dt>Hình ảnh</dt><dd>{maintenanceMediaCountByLog.get(log.id) ?? 0} ảnh</dd></div>
                                  <div className="record-detail-wide"><dt>Nội dung</dt><dd>{log.description}</dd></div>
                                  <div className="record-detail-wide"><dt>Ghi chú</dt><dd>{log.note || "—"}</dd></div>
                                </dl>
                                <div className="modal-actions">
                                  <Link className="primary-button" href={`/maintenance/${log.id}`} prefetch={false}>Mở hồ sơ đầy đủ</Link>
                                </div>
                              </div>
                            </ModalTrigger>
                            {canManage ? (
                              <MaintenanceLogEditor
                                actionTypes={maintenanceTypes.map((item) => ({
                                  value: item.setting_value,
                                  label: item.display_name,
                                }))}
                                assetLabel={`${asset?.asset_code ?? ""} · ${asset?.asset_name ?? "Thiết bị"}`}
                                log={{
                                  id: log.id,
                                  asset_id: log.asset_id,
                                  plan_id: log.plan_id,
                                  maintenance_date: log.maintenance_date,
                                  action_type: log.action_type,
                                  description: log.description,
                                  cost: log.cost,
                                  vendor: log.vendor,
                                  warranty_months: log.warranty_months,
                                  performed_by: log.performed_by,
                                  note: log.note,
                                }}
                                plans={editPlanOptions}
                              />
                            ) : null}
                            {canDelete ? (
                              <ConfirmAction
                                action={deleteMaintenanceRecord}
                                description={`Nhật ký bảo trì ngày ${formatDate(log.maintenance_date)} sẽ bị xóa khỏi lịch sử thiết bị.`}
                                fields={{ id: log.id, kind: "log" }}
                                title="Xóa nhật ký bảo trì?"
                              />
                            ) : null}
                          </div>
                        </td>
                    </InteractiveTableRow>
                  );
                })}
                {!logs?.length ? (
                  <tr>
                    <td className="empty-cell" colSpan={6}>
                      {hasFilter ? "Không có nhật ký nào khớp bộ lọc." : "Chưa có nhật ký bảo trì."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <ListPagination
            anchor="maintenance-logs"
            basePath="/maintenance"
            label="nhật ký"
            page={logPage}
            pageParam="lpage"
            pageSize={LOG_PAGE_SIZE}
            params={pageParams}
            total={logTotal ?? 0}
          />
        </article> : null}
      </section>
    </>
  );
}
