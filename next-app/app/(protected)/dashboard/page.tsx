import Link from "next/link";
import { AppIcon } from "@/components/app-icon";
import { NewAssetPurchases, type PurchasedAsset } from "@/components/new-asset-purchases";
import { PageHeader } from "@/components/page-header";
import { SectionTabs } from "@/components/section-tabs";
import { can, requireAccess } from "@/lib/auth";
import {
  formatDate,
  formatMoney,
  formatNumber,
  labelStatus,
  statusTone,
  vietnamToday,
} from "@/lib/format";
import { parsePurchaseYear, purchaseYearFilter, purchaseYearOptions } from "@/lib/asset-purchases";
import type { Asset, DashboardStats } from "@/lib/types";

export const metadata = { title: "Tổng quan" };

const dashboardTabs = [
  { key: "recent", label: "Cập nhật gần đây", icon: "timeline", href: "/dashboard" },
  { key: "purchases", label: "Mua mới trong năm", icon: "value", href: "/dashboard?tab=purchases" },
  { key: "status", label: "Phân bổ trạng thái", icon: "health", href: "/dashboard?tab=status" },
  { key: "components", label: "Linh kiện", icon: "component", href: "/dashboard?tab=components" },
] as const;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ tab?: string; year?: string }> }) {
  const params = await searchParams;
  const tab = (dashboardTabs.find((item) => item.key === params.tab) ?? dashboardTabs[0]).key;
  const { supabase, access } = await requireAccess();
  const currentYear = Number(vietnamToday().slice(0, 4));
  const [{ data: statsData }, { data: recentAssets }] = await Promise.all([
    supabase.rpc("get_dashboard_stats"),
    supabase
      .from("assets")
      .select(
        "id, asset_kind, asset_code, asset_name, status, location, total_price, updated_at",
      )
      .is("deleted_at", null)
      .neq("status", "DA_THANH_LY")
      .order("updated_at", { ascending: false })
      .limit(6),
  ]);

  const stats = (statsData ?? {
    total_assets: 0,
    liquidated_assets: 0,
    device_assets: 0,
    component_assets: 0,
    installed_components: 0,
    available_components: 0,
    active_assets: 0,
    needs_attention: 0,
    stored_assets: 0,
    total_value: 0,
    current_year_asset_count: 0,
    current_year_asset_value: 0,
    by_status: {},
  }) as DashboardStats;

  const assets = (recentAssets ?? []) as Pick<
    Asset,
    "id" | "asset_kind" | "asset_code" | "asset_name" | "status" | "location" | "total_price" | "updated_at"
  >[];

  const purchaseYear = parsePurchaseYear(params.year, currentYear);
  const [{ data: purchasedAssets }, { data: purchaseYears }, { data: assetSettings }] = tab === "purchases"
    ? await Promise.all([
        supabase
          .from("assets")
          .select(
            "id, asset_kind, asset_code, asset_name, asset_type, status, location, quantity, total_price, purchase_date, departments(name)",
          )
          .is("deleted_at", null)
          .neq("status", "DA_THANH_LY")
          .or(purchaseYearFilter(purchaseYear))
          .order("purchase_date", { ascending: false, nullsFirst: false })
          .order("asset_code"),
        supabase
          .from("assets")
          .select("purchase_year, purchase_date")
          .is("deleted_at", null)
          .neq("status", "DA_THANH_LY"),
        supabase
          .from("settings")
          .select("setting_value, display_name")
          .in("setting_type", ["asset_type", "status"]),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];

  return (
    <>
      <PageHeader
        eyebrow="TỔNG QUAN"
        title={`Chào ${access.full_name || "bạn"}`}
        description="Tình trạng tài sản được tổng hợp trực tiếp từ cơ sở dữ liệu."
        actions={
          can(access, "assets.manage") ? (
            <>
              <Link className="secondary-button" href="/assets/new?kind=component">+ Thêm linh kiện</Link>
              <Link className="primary-button" href="/assets/new">+ Thêm thiết bị</Link>
            </>
          ) : null
        }
      />

      <section className="metric-grid" aria-label="Chỉ số thiết bị">
        <article className="metric-card metric-primary">
          <span className="metric-icon"><AppIcon name="assets" /></span>
          <p>Tổng tài sản</p>
          <strong>{formatNumber(stats.total_assets)}</strong>
          <small>Đang quản lý trong hệ thống</small>
        </article>
        <article className="metric-card metric-tone-green">
          <span className="metric-icon"><AppIcon name="checkCircle" /></span>
          <p>Đang sử dụng</p>
          <strong>{formatNumber(stats.active_assets)}</strong>
          <small>Thiết bị hoạt động</small>
        </article>
        <article className="metric-card metric-tone-amber">
          <span className="metric-icon"><AppIcon name="alertCircle" /></span>
          <p>Cần chú ý</p>
          <strong>{formatNumber(stats.needs_attention)}</strong>
          <small>Cần kiểm tra hoặc xuống cấp</small>
        </article>
        <Link className="metric-card metric-card--link metric-tone-violet" href="/dashboard?tab=purchases" scroll={false}>
          <span className="metric-icon"><AppIcon name="value" /></span>
          <p>Giá trị mua sắm</p>
          <strong className="metric-money">{formatMoney(stats.current_year_asset_value)}</strong>
          <small>Năm {currentYear} · {formatNumber(stats.current_year_asset_count)} tài sản →</small>
        </Link>
      </section>

      <SectionTabs active={tab} label="Mục tổng quan" tabs={dashboardTabs.map((item) => item.key === "purchases"
        ? { ...item, count: stats.current_year_asset_count }
        : item)} />

      {tab === "purchases" ? (
        <NewAssetPurchases
          assets={(purchasedAssets ?? []) as PurchasedAsset[]}
          labels={new Map((assetSettings ?? []).map((item) => [item.setting_value, item.display_name]))}
          year={purchaseYear}
          years={purchaseYearOptions(purchaseYears ?? [], currentYear, purchaseYear)}
        />
      ) : null}

      {tab === "components" ? <section className="metric-grid metric-grid-components" aria-label="Chỉ số linh kiện">
        <article className="metric-card metric-tone-blue">
          <span className="metric-icon"><AppIcon name="device" /></span>
          <p>Thiết bị hoàn chỉnh</p>
          <strong>{formatNumber(stats.device_assets)}</strong>
          <small>Máy tính, laptop và thiết bị chính</small>
        </article>
        <article className="metric-card metric-tone-rose">
          <span className="metric-icon"><AppIcon name="component" /></span>
          <p>Tổng linh kiện</p>
          <strong>{formatNumber(stats.component_assets)}</strong>
          <small>RAM, ổ cứng và linh kiện theo dõi riêng</small>
        </article>
        <article className="metric-card metric-tone-cyan">
          <span className="metric-icon"><AppIcon name="installed" /></span>
          <p>Linh kiện đang lắp</p>
          <strong>{formatNumber(stats.installed_components)}</strong>
          <small>Đang gắn với một thiết bị hoàn chỉnh</small>
        </article>
        <article className="metric-card metric-tone-orange">
          <span className="metric-icon"><AppIcon name="archive" /></span>
          <p>Linh kiện đang rời</p>
          <strong>{formatNumber(stats.available_components)}</strong>
          <small>Sẵn sàng để gắn hoặc đang lưu kho</small>
        </article>
      </section> : null}

      {tab === "status" ? <section>
        <article className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">TRẠNG THÁI</p>
              <h2>Phân bổ thiết bị</h2>
            </div>
          </div>
          <div className="status-breakdown">
            {Object.entries(stats.by_status).length ? (
              Object.entries(stats.by_status)
                .sort(([, a], [, b]) => b - a)
                .map(([status, count]) => (
                  <div className={`status-row status-row--${statusTone(status)}`} key={status}>
                    <div>
                      <span className={`status-dot status-dot--${statusTone(status)}`} />
                      <span>{labelStatus(status)}</span>
                    </div>
                    <strong>{formatNumber(count)}</strong>
                    <span className="status-track">
                      <span
                        style={{
                          width: `${Math.max(5, (count / Math.max(stats.total_assets, 1)) * 100)}%`,
                        }}
                      />
                    </span>
                  </div>
                ))
            ) : (
              <p className="empty-state">Chưa có dữ liệu trạng thái.</p>
            )}
          </div>
        </article>
      </section> : null}

      {tab === "recent" ? <section>
        <article className="panel panel-wide">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">CẬP NHẬT GẦN ĐÂY</p>
              <h2>Tài sản mới thay đổi</h2>
            </div>
            <Link className="text-link" href="/assets">Xem tất cả →</Link>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Thiết bị</th>
                  <th>Trạng thái</th>
                  <th>Vị trí</th>
                  <th>Cập nhật</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((asset) => {
                  const tone = statusTone(asset.status);
                  return (
                    <tr className={`asset-row asset-row--${tone}`} key={asset.id}>
                      <td>
                        <Link className="asset-name" href={`/assets/${asset.id}`}>
                          <strong>{asset.asset_name}</strong>
                          <small>
                            {asset.asset_code}
                            {asset.asset_kind === "COMPONENT" ? " · Linh kiện" : ""}
                          </small>
                        </Link>
                      </td>
                      <td><span className={`status-pill status-pill--${tone}`}>{labelStatus(asset.status)}</span></td>
                      <td>{asset.location || "—"}</td>
                      <td>{formatDate(asset.updated_at)}</td>
                    </tr>
                  );
                })}
                {!assets.length ? (
                  <tr><td className="empty-cell" colSpan={4}>Chưa có tài sản.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </article>
      </section> : null}
    </>
  );
}
