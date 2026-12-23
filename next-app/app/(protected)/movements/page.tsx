import Link from "next/link";
import { ModalTrigger } from "@/components/app-modal";
import { InteractiveTableRow } from "@/components/interactive-table-row";
import { ListPagination, parsePage } from "@/components/list-pagination";
import { MovementForm } from "@/components/movement-form";
import { PageHeader } from "@/components/page-header";
import { SectionTabs } from "@/components/section-tabs";
import { can, requireAccess } from "@/lib/auth";
import { formatDate, vietnamToday } from "@/lib/format";

export const metadata = { title: "Luân chuyển" };

type RelatedAsset =
  | { asset_code?: string; asset_name?: string }
  | { asset_code?: string; asset_name?: string }[]
  | null;

function getRelatedAsset(value: RelatedAsset) {
  return Array.isArray(value) ? value[0] : value;
}

const PAGE_SIZE = 20;

type MovementTab = "all" | "month" | "year" | "unapproved";

const tabText: Record<MovementTab, { title: string; empty: string }> = {
  all: { title: "Tất cả lần luân chuyển", empty: "Chưa có lịch sử luân chuyển." },
  month: { title: "Luân chuyển trong tháng này", empty: "Tháng này chưa có lần luân chuyển nào." },
  year: { title: "Luân chuyển trong năm nay", empty: "Năm nay chưa có lần luân chuyển nào." },
  unapproved: { title: "Chưa ghi người duyệt", empty: "Mọi lần luân chuyển đều đã ghi người duyệt." },
};

export default async function MovementsPage({ searchParams }: { searchParams: Promise<{ tab?: string; page?: string }> }) {
  const { supabase, access } = await requireAccess();
  const canManage = can(access, "movement.manage");
  const params = await searchParams;
  const tab: MovementTab = params.tab && Object.hasOwn(tabText, params.tab) ? params.tab as MovementTab : "all";
  const page = parsePage(params.page);
  const today = vietnamToday();

  const buildQuery = (target: MovementTab, countOnly: boolean) => {
    let query = supabase
      .from("inventory_movements")
      .select(
        "id, asset_id, movement_date, from_user_name, to_user_name, from_location, to_location, reason, approved_by_name, note, created_at, assets(asset_code, asset_name)",
        { count: "exact", head: countOnly },
      )
      .order("movement_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (target === "month") query = query.gte("movement_date", `${today.slice(0, 7)}-01`);
    if (target === "year") query = query.gte("movement_date", `${today.slice(0, 4)}-01-01`);
    if (target === "unapproved") query = query.or("approved_by_name.is.null,approved_by_name.eq.");
    return query;
  };

  const [{ data: assets }, { data: movements, count: total }, ...counts] = await Promise.all([
    canManage ? supabase
      .from("assets")
      .select("id, asset_code, asset_name, assigned_to_name, location")
      .is("deleted_at", null)
      .order("asset_code")
      .limit(500) : Promise.resolve({ data: [] }),
    buildQuery(tab, false).range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
    buildQuery("all", true),
    buildQuery("month", true),
    buildQuery("year", true),
    buildQuery("unapproved", true),
  ]);
  const [allCount, monthCount, yearCount, unapprovedCount] = counts.map((item) => item.count ?? 0);

  return (
    <>
      <PageHeader
        eyebrow="LUÂN CHUYỂN"
        title="Luân chuyển thiết bị"
        description="Mỗi lần bàn giao được lưu bất biến và cập nhật hồ sơ thiết bị trong cùng một giao dịch."
        actions={canManage ? (
          <ModalTrigger
            description="Ghi nhận người sử dụng, vị trí và lý do bàn giao thiết bị."
            eyebrow="LUÂN CHUYỂN"
            size="large"
            title="Thêm lần luân chuyển"
            triggerLabel="+ Thêm luân chuyển"
          >
            <MovementForm assets={assets ?? []} today={today} />
          </ModalTrigger>
        ) : null}
      />

      <SectionTabs
        active={tab}
        label="Mục luân chuyển thiết bị"
        tabs={[
          { key: "all", label: "Tất cả", icon: "movement", count: allCount, href: "/movements" },
          { key: "month", label: "Tháng này", icon: "timeline", count: monthCount, href: "/movements?tab=month" },
          { key: "year", label: "Năm nay", icon: "archive", count: yearCount, href: "/movements?tab=year" },
          { key: "unapproved", label: "Chưa ghi người duyệt", icon: "alertCircle", count: unapprovedCount, href: "/movements?tab=unapproved" },
        ]}
      />

      <section className="panel module-table" id="movement-list">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">LỊCH SỬ</p>
            <h2>{tabText[tab].title}</h2>
          </div>
          <small>{total ?? 0} bản ghi</small>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Ngày / thiết bị</th>
                <th>Người sử dụng</th>
                <th>Vị trí</th>
                <th>Lý do / phê duyệt</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {(movements ?? []).map((movement) => {
                const asset = getRelatedAsset(movement.assets);
                return (
                  <InteractiveTableRow key={movement.id}>
                    <td>
                      <Link className="asset-name" href={`/assets/${movement.asset_id}`} prefetch={false}>
                        <strong>{formatDate(movement.movement_date)}</strong>
                        <small>{asset?.asset_code} · {asset?.asset_name}</small>
                      </Link>
                    </td>
                    <td>
                      <span className="movement-change">
                        <small>{movement.from_user_name || "Chưa phân công"}</small>
                        <b aria-hidden="true">→</b>
                        <strong>{movement.to_user_name || "Chưa phân công"}</strong>
                      </span>
                    </td>
                    <td>
                      <span className="movement-change">
                        <small>{movement.from_location || "Chưa có vị trí"}</small>
                        <b aria-hidden="true">→</b>
                        <strong>{movement.to_location || "Chưa có vị trí"}</strong>
                      </span>
                    </td>
                    <td>
                      <strong className="table-secondary">{movement.reason || "—"}</strong>
                      <small className="table-note">
                        {movement.approved_by_name
                          ? `Duyệt bởi ${movement.approved_by_name}`
                          : "Chưa ghi người duyệt"}
                      </small>
                    </td>
                    <td>
                      <ModalTrigger
                        description={`${asset?.asset_code ?? ""} · ${asset?.asset_name ?? "Thiết bị"}`}
                        eyebrow="CHI TIẾT LUÂN CHUYỂN"
                        size="medium"
                        title={`Luân chuyển ngày ${formatDate(movement.movement_date)}`}
                        triggerClassName="text-button row-detail-trigger"
                        triggerLabel="Xem"
                      >
                        <dl className="record-detail-grid">
                          <div><dt>Từ người sử dụng</dt><dd>{movement.from_user_name || "Chưa phân công"}</dd></div>
                          <div><dt>Đến người sử dụng</dt><dd>{movement.to_user_name || "Chưa phân công"}</dd></div>
                          <div><dt>Từ vị trí</dt><dd>{movement.from_location || "Chưa có vị trí"}</dd></div>
                          <div><dt>Đến vị trí</dt><dd>{movement.to_location || "Chưa có vị trí"}</dd></div>
                          <div><dt>Người duyệt</dt><dd>{movement.approved_by_name || "—"}</dd></div>
                          <div><dt>Ngày luân chuyển</dt><dd>{formatDate(movement.movement_date)}</dd></div>
                          <div className="record-detail-wide"><dt>Lý do</dt><dd>{movement.reason || "—"}</dd></div>
                          <div className="record-detail-wide"><dt>Ghi chú</dt><dd>{movement.note || "—"}</dd></div>
                        </dl>
                      </ModalTrigger>
                    </td>
                  </InteractiveTableRow>
                );
              })}
              {!movements?.length ? (
                <tr>
                  <td className="empty-cell" colSpan={5}>
                    {tabText[tab].empty}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListPagination
          anchor="movement-list"
          basePath="/movements"
          label="lần luân chuyển"
          page={page}
          pageParam="page"
          pageSize={PAGE_SIZE}
          params={{ tab: tab === "all" ? undefined : tab }}
          total={total ?? 0}
        />
      </section>
    </>
  );
}
