import Link from "next/link";
import { AutoSubmitSelect, InstantFilterForm } from "@/components/auto-submit-select";
import { formatDate, formatMoney, formatNumber, labelStatus, statusTone } from "@/lib/format";
import type { Asset } from "@/lib/types";

export type PurchasedAsset = Pick<
  Asset,
  "id" | "asset_kind" | "asset_code" | "asset_name" | "asset_type" | "status" | "location" | "quantity" | "total_price" | "purchase_date"
> & { departments: { name?: string } | { name?: string }[] | null };

/** Danh sách tài sản mua mới của một năm, kèm tổng giá trị. */
export function NewAssetPurchases({ assets, labels, year, years }: {
  assets: PurchasedAsset[];
  labels: Map<string, string>;
  year: number;
  years: number[];
}) {
  const total = assets.reduce((sum, asset) => sum + Number(asset.total_price || 0), 0);
  const components = assets.filter((asset) => asset.asset_kind === "COMPONENT").length;
  const missingPrice = assets.filter((asset) => !Number(asset.total_price)).length;

  return (
    <section>
      <article className="panel panel-wide">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">MUA SẮM</p>
            <h2>Tài sản mua mới năm {year}</h2>
          </div>
          <InstantFilterForm className="asset-year-filter" key={year}>
            <input name="tab" type="hidden" value="purchases" />
            <label>
              <span>Năm mua</span>
              <AutoSubmitSelect defaultValue={String(year)} name="year">
                {years.map((item) => <option key={item} value={item}>{item}</option>)}
              </AutoSubmitSelect>
            </label>
          </InstantFilterForm>
        </div>

        <div className="table-summary asset-purchase-summary">
          <span>
            {formatNumber(assets.length)} tài sản
            {components ? ` (${formatNumber(assets.length - components)} thiết bị, ${formatNumber(components)} linh kiện)` : ""}
            {assets.length ? ` · Tổng ${formatMoney(total)}` : ""}
          </span>
          {missingPrice ? <small>{formatNumber(missingPrice)} tài sản chưa nhập giá</small> : null}
        </div>

        <div className="table-wrap">
          <table className="asset-purchase-table">
            <thead>
              <tr>
                <th>Thiết bị</th>
                <th>Loại</th>
                <th>Ngày mua</th>
                <th>Phòng ban / vị trí</th>
                <th>Trạng thái</th>
                <th className="align-right">SL</th>
                <th className="align-right">Giá trị</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((asset) => {
                const tone = statusTone(asset.status);
                const department = Array.isArray(asset.departments) ? asset.departments[0]?.name : asset.departments?.name;
                return (
                  <tr className={`asset-row asset-row--${tone}`} key={asset.id}>
                    <td>
                      <Link className="asset-name" href={`/assets/${asset.id}`} prefetch={false}>
                        <strong>{asset.asset_name}</strong>
                        <small>
                          {asset.asset_code}
                          {asset.asset_kind === "COMPONENT" ? " · Linh kiện" : ""}
                        </small>
                      </Link>
                    </td>
                    <td>{labels.get(asset.asset_type) ?? (asset.asset_type || "—")}</td>
                    <td>{asset.purchase_date ? formatDate(asset.purchase_date) : "Chưa nhập ngày"}</td>
                    <td>
                      <strong className="table-secondary">{department || "Chưa phân phòng"}</strong>
                      <small className="table-note">{asset.location || "Chưa có vị trí"}</small>
                    </td>
                    <td>
                      <span className={`status-pill status-pill--${tone}`}>
                        {labels.get(asset.status) ?? labelStatus(asset.status)}
                      </span>
                    </td>
                    <td className="align-right">{formatNumber(asset.quantity ?? 1)}</td>
                    <td className="align-right">
                      {Number(asset.total_price) ? formatMoney(asset.total_price) : "Chưa nhập giá"}
                    </td>
                  </tr>
                );
              })}
              {!assets.length ? (
                <tr><td className="empty-cell" colSpan={7}>Chưa có tài sản mua trong năm {year}.</td></tr>
              ) : null}
            </tbody>
            {assets.length ? (
              <tfoot>
                <tr>
                  <td colSpan={6}>Tổng giá trị mua sắm năm {year}</td>
                  <td className="align-right">{formatMoney(total)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </article>
    </section>
  );
}
