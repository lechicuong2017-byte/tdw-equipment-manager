"use client";

import { useMemo, useState } from "react";
import type { ItemSummary } from "@/lib/supply-quarter/service";

const money = (value: number) => Math.round(value).toLocaleString("vi-VN");
const qty = (value: number) => Number(value.toFixed(2)).toLocaleString("vi-VN");

type SortKey = "spent" | "boughtQty" | "name" | "avgPrice" | "diff";

export function ItemSummaryTable({ items, quarters, scopeLabel }: { items: ItemSummary[]; quarters: number[]; scopeLabel: string }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [onlyBought, setOnlyBought] = useState(false);
  const [sort, setSort] = useState<SortKey>("spent");
  const showQuarters = quarters.length > 1;

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
    const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
    const list = items.filter((item) =>
      (!term || fold(item.name).includes(term) || item.sellers.some((seller) => fold(seller).includes(term)))
      && (!category || (category === "extra" ? !item.category : item.category === category))
      && (!onlyBought || item.boughtQty > 0));
    const diffOf = (item: ItemSummary) => item.spent - item.estimated;
    return [...list].sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name, "vi");
      if (sort === "boughtQty") return b.boughtQty - a.boughtQty;
      if (sort === "avgPrice") return (b.avgPrice ?? -1) - (a.avgPrice ?? -1);
      if (sort === "diff") return diffOf(b) - diffOf(a);
      return b.spent - a.spent;
    });
  }, [items, search, category, onlyBought, sort]);

  const totals = rows.reduce(
    (sum, item) => ({ estimated: sum.estimated + item.estimated, spent: sum.spent + item.spent, items: sum.items + (item.boughtQty > 0 ? 1 : 0) }),
    { estimated: 0, spent: 0, items: 0 },
  );
  const quarterTotals = quarters.map((quarter) => rows.reduce((sum, item) => sum + (item.byQuarter[quarter]?.spent ?? 0), 0));

  return (
    <div className="sq-isum">
      <div className="sq-isum-cards">
        <div><small>Mặt hàng đã mua</small><strong>{totals.items}</strong><span>/ {rows.length} mặt hàng</span></div>
        <div><small>Dự kiến (đề xuất)</small><strong>{money(totals.estimated)}</strong><span>đ</span></div>
        <div><small>Thực mua (gồm thuế)</small><strong>{money(totals.spent)}</strong><span>đ</span></div>
        <div>
          <small>Chênh lệch</small>
          <strong className={totals.spent > totals.estimated ? "sq-up" : "sq-down"}>{totals.spent > totals.estimated ? "+" : ""}{money(totals.spent - totals.estimated)}</strong>
          <span>{totals.estimated ? `${((totals.spent / totals.estimated) * 100).toFixed(1)}% dự kiến` : "đ"}</span>
        </div>
      </div>
      <div className="sq-filters">
        <input aria-label="Tìm mặt hàng" onChange={(event) => setSearch(event.target.value)} placeholder="Tìm mặt hàng, nhà cung cấp…" type="search" value={search} />
        <select aria-label="Loại" onChange={(event) => setCategory(event.target.value)} value={category}>
          <option value="">Tất cả loại</option>
          <option value="VPP">Văn phòng phẩm</option>
          <option value="DCVS">Dụng cụ vệ sinh</option>
          <option value="extra">Ngoài đề xuất</option>
        </select>
        <select aria-label="Sắp xếp" onChange={(event) => setSort(event.target.value as SortKey)} value={sort}>
          <option value="spent">Sắp theo tiền thực mua</option>
          <option value="boughtQty">Sắp theo số lượng</option>
          <option value="avgPrice">Sắp theo đơn giá</option>
          <option value="diff">Sắp theo vượt dự kiến</option>
          <option value="name">Sắp theo tên</option>
        </select>
        <label className="sq-check"><input checked={onlyBought} onChange={(event) => setOnlyBought(event.target.checked)} type="checkbox" /> Chỉ hàng đã mua</label>
      </div>
      <div className="table-wrap">
        <table className="sq-table">
          <thead>
            <tr>
              <th>Mặt hàng</th>
              <th>ĐVT</th>
              <th className="num">SL đề xuất</th>
              <th className="num">SL đã mua</th>
              {showQuarters ? quarters.map((quarter) => <th className="num" key={quarter}>Q{quarter} (SL · tiền)</th>) : null}
              <th className="num">Đơn giá BQ</th>
              <th className="num">Thấp – cao</th>
              <th className="num">Dự kiến</th>
              <th className="num">Thực mua</th>
              <th className="num">Chênh lệch</th>
              <th>Nhà cung cấp</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => {
              const diff = item.spent - item.estimated;
              return (
                <tr key={item.key}>
                  <td>
                    <strong>{item.name}</strong>
                    <small className="sq-muted">{item.category ? (item.category === "VPP" ? "Văn phòng phẩm" : "Dụng cụ vệ sinh") : "Ngoài đề xuất"} · {item.invoices} hoá đơn</small>
                  </td>
                  <td>{item.unit}</td>
                  <td className="num">{item.proposedQty ? qty(item.proposedQty) : "—"}</td>
                  <td className="num"><strong>{item.boughtQty ? qty(item.boughtQty) : "—"}</strong></td>
                  {showQuarters ? quarters.map((quarter) => {
                    const bucket = item.byQuarter[quarter];
                    return <td className="num" key={quarter}>{bucket ? <>{qty(bucket.qty)}<small className="sq-muted">{money(bucket.spent)}</small></> : "—"}</td>;
                  }) : null}
                  <td className="num">{item.avgPrice !== null ? money(item.avgPrice) : "—"}</td>
                  <td className="num">{item.minPrice !== null && item.maxPrice !== null ? (item.minPrice === item.maxPrice ? money(item.minPrice) : <>{money(item.minPrice)}<small className="sq-muted">– {money(item.maxPrice)}</small></>) : "—"}</td>
                  <td className="num">{item.estimated ? money(item.estimated) : "—"}</td>
                  <td className="num"><strong>{item.spent ? money(item.spent) : "—"}</strong></td>
                  <td className="num">{item.estimated && item.spent ? <span className={diff > 0 ? "sq-up" : "sq-down"}>{diff > 0 ? "+" : ""}{money(diff)}</span> : "—"}</td>
                  <td className="sq-note">{item.sellers.join(", ")}</td>
                </tr>
              );
            })}
            {!rows.length ? <tr><td className="sq-empty" colSpan={10 + (showQuarters ? quarters.length : 0)}>Không có mặt hàng {scopeLabel} khớp bộ lọc.</td></tr> : null}
          </tbody>
          {rows.length ? (
            <tfoot>
              <tr>
                <td colSpan={4}><strong>Tổng cộng ({rows.length} mặt hàng)</strong></td>
                {showQuarters ? quarterTotals.map((value, index) => <td className="num" key={quarters[index]}><strong>{money(value)}</strong></td>) : null}
                <td colSpan={2} />
                <td className="num"><strong>{money(totals.estimated)}</strong></td>
                <td className="num"><strong>{money(totals.spent)}</strong></td>
                <td className="num"><strong className={totals.spent > totals.estimated ? "sq-up" : "sq-down"}>{totals.spent > totals.estimated ? "+" : ""}{money(totals.spent - totals.estimated)}</strong></td>
                <td />
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <p className="sq-muted">Tiền thực mua gồm thuế, gồm cả dòng khuyến mãi (0đ); số lượng và đơn giá không tính hàng khuyến mãi.</p>
    </div>
  );
}
