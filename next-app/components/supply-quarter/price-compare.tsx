"use client";

import { useMemo, useState } from "react";

type Point = { key: string; name: string; date: string; year: number; quarter: number; price: number; quantity: number; seller: string; category: string | null };
type Estimate = { key: string; year: number; quarter: number; price: number };
type Granularity = "month" | "quarter" | "year";

const money = (value: number) => Math.round(value).toLocaleString("vi-VN");
const COLORS = ["#1f6feb", "#d1495b", "#2a9d8f", "#e9a23b", "#7b61ff", "#0e7490", "#be185d", "#4d7c0f"];

function periodOf(date: string, granularity: Granularity) {
  const [y, m] = date.split("-").map(Number);
  if (granularity === "year") return { id: `${y}`, label: `${y}` };
  if (granularity === "quarter") {
    const q = Math.floor((m - 1) / 3) + 1;
    return { id: `${y}-Q${q}`, label: `Q${q}/${y}` };
  }
  return { id: `${y}-${String(m).padStart(2, "0")}`, label: `T${m}/${y}` };
}

function fold(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
}

export function PriceCompare({ points, estimates, exportHref }: { points: Point[]; estimates: Estimate[]; exportHref: string }) {
  const items = useMemo(() => {
    const map = new Map<string, { key: string; name: string; category: string | null; count: number; last: number }>();
    for (const point of points) {
      const entry = map.get(point.key) ?? { key: point.key, name: point.name, category: point.category, count: 0, last: 0 };
      entry.count += 1;
      entry.last = point.price;
      entry.name = point.name;
      entry.category = entry.category ?? point.category;
      map.set(point.key, entry);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "vi"));
  }, [points]);
  const years = useMemo(() => [...new Set(points.map((point) => point.year))].sort(), [points]);

  const [selected, setSelected] = useState<string[]>(() => items.slice(0, 3).map((item) => item.key));
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [granularity, setGranularity] = useState<Granularity>("quarter");
  const [fromYear, setFromYear] = useState(years[0] ?? new Date().getFullYear());
  const [toYear, setToYear] = useState(years[years.length - 1] ?? new Date().getFullYear());

  const visibleItems = items.filter((item) => (!category || item.category === category) && (!search || fold(item.name).includes(fold(search))));
  const scoped = points.filter((point) => selected.includes(point.key) && point.year >= fromYear && point.year <= toYear);
  const periods = [...new Map(scoped.map((point) => {
    const period = periodOf(point.date, granularity);
    return [period.id, period] as const;
  })).values()].sort((a, b) => a.id.localeCompare(b.id));

  const series = selected.map((key, index) => {
    const name = items.find((item) => item.key === key)?.name ?? key;
    const values = periods.map((period) => {
      const inPeriod = scoped.filter((point) => point.key === key && periodOf(point.date, granularity).id === period.id);
      if (!inPeriod.length) return null;
      const qty = inPeriod.reduce((sum, point) => sum + point.quantity, 0);
      const weighted = inPeriod.reduce((sum, point) => sum + point.price * point.quantity, 0) / (qty || 1);
      return {
        avg: Math.round(weighted),
        min: Math.min(...inPeriod.map((point) => point.price)),
        max: Math.max(...inPeriod.map((point) => point.price)),
        sellers: [...new Set(inPeriod.map((point) => point.seller))],
        qty,
      };
    });
    const estimate = estimates.filter((item) => item.key === key).sort((a, b) => b.year - a.year || b.quarter - a.quarter)[0]?.price ?? null;
    return { key, name, color: COLORS[index % COLORS.length], values, estimate };
  });

  // Biểu đồ đường (SVG thuần)
  const width = 760;
  const height = 260;
  const pad = { left: 70, right: 16, top: 16, bottom: 34 };
  const all = series.flatMap((item) => item.values.filter(Boolean).map((value) => value!.avg));
  const max = all.length ? Math.max(...all) * 1.08 : 1;
  const min = all.length ? Math.min(...all) * 0.9 : 0;
  const x = (index: number) => pad.left + (periods.length <= 1 ? (width - pad.left - pad.right) / 2 : (index * (width - pad.left - pad.right)) / (periods.length - 1));
  const y = (value: number) => pad.top + (1 - (value - min) / (max - min || 1)) * (height - pad.top - pad.bottom);
  const ticks = 4;

  const toggle = (key: string) => setSelected((current) => current.includes(key) ? current.filter((item) => item !== key) : current.length >= 8 ? current : [...current, key]);

  if (!points.length) {
    return <p className="sq-empty">Chưa có dữ liệu giá. Ghi nhận hoá đơn mua thực tế để so sánh giá theo thời gian.</p>;
  }

  return (
    <div className="sq-price">
      <div className="sq-price-controls">
        <div className="sq-segment" role="group" aria-label="Xem theo">
          {(["month", "quarter", "year"] as const).map((item) => (
            <button aria-pressed={granularity === item} className={granularity === item ? "is-active" : ""} key={item} onClick={() => setGranularity(item)} type="button">
              {item === "month" ? "Tháng" : item === "quarter" ? "Quý" : "Năm"}
            </button>
          ))}
        </div>
        <label><span>Từ năm</span>
          <select onChange={(event) => setFromYear(Number(event.target.value))} value={fromYear}>{years.map((item) => <option key={item}>{item}</option>)}</select>
        </label>
        <label><span>Đến năm</span>
          <select onChange={(event) => setToYear(Number(event.target.value))} value={toYear}>{years.map((item) => <option key={item}>{item}</option>)}</select>
        </label>
        <a className="secondary-button" href={exportHref}>Xuất Excel so sánh giá</a>
      </div>

      <div className="sq-price-layout">
        <aside className="sq-item-picker">
          <input onChange={(event) => setSearch(event.target.value)} placeholder="Tìm mặt hàng…" type="search" value={search} />
          <select onChange={(event) => setCategory(event.target.value)} value={category}>
            <option value="">Tất cả loại</option>
            <option value="VPP">Văn phòng phẩm</option>
            <option value="DCVS">Dụng cụ vệ sinh</option>
          </select>
          <small className="sq-muted">Chọn tối đa 8 mặt hàng · đã chọn {selected.length}</small>
          <ul>
            {visibleItems.map((item) => (
              <li key={item.key}>
                <label className={selected.includes(item.key) ? "is-selected" : ""}>
                  <input checked={selected.includes(item.key)} onChange={() => toggle(item.key)} type="checkbox" />
                  <span>{item.name}</span>
                  <small>{money(item.last)} đ</small>
                </label>
              </li>
            ))}
          </ul>
        </aside>

        <div className="sq-price-main">
          {selected.length && periods.length ? (
            <>
              <svg aria-label="Biểu đồ đơn giá theo thời gian" className="sq-chart" role="img" viewBox={`0 0 ${width} ${height}`}>
                {Array.from({ length: ticks + 1 }, (_, index) => {
                  const value = min + ((max - min) * index) / ticks;
                  return (
                    <g key={index}>
                      <line stroke="currentColor" strokeOpacity="0.1" x1={pad.left} x2={width - pad.right} y1={y(value)} y2={y(value)} />
                      <text fill="currentColor" fillOpacity="0.6" fontSize="11" textAnchor="end" x={pad.left - 8} y={y(value) + 4}>{money(value)}</text>
                    </g>
                  );
                })}
                {periods.map((period, index) => (
                  <text fill="currentColor" fillOpacity="0.7" fontSize="11" key={period.id} textAnchor="middle" x={x(index)} y={height - 12}>{period.label}</text>
                ))}
                {series.map((item) => {
                  const pointsOf = item.values.map((value, index) => (value ? { x: x(index), y: y(value.avg), v: value } : null));
                  const path = pointsOf.filter(Boolean).map((point, index) => `${index ? "L" : "M"}${point!.x},${point!.y}`).join(" ");
                  return (
                    <g key={item.key}>
                      {item.estimate && item.estimate >= min && item.estimate <= max ? (
                        <line stroke={item.color} strokeDasharray="4 4" strokeOpacity="0.5" x1={pad.left} x2={width - pad.right} y1={y(item.estimate)} y2={y(item.estimate)} />
                      ) : null}
                      <path d={path} fill="none" stroke={item.color} strokeWidth="2.5" />
                      {pointsOf.map((point, index) => point ? (
                        <circle cx={point.x} cy={point.y} fill="#fff" key={index} r="4" stroke={item.color} strokeWidth="2">
                          <title>{`${item.name} · ${periods[index].label}: ${money(point.v.avg)} đ (${point.v.sellers.join(", ")})`}</title>
                        </circle>
                      ) : null)}
                    </g>
                  );
                })}
              </svg>
              <div className="sq-legend">
                {series.map((item) => (
                  <span key={item.key}><i style={{ background: item.color }} />{item.name}{item.estimate ? <small> · dự kiến {money(item.estimate)} đ (nét đứt)</small> : null}</span>
                ))}
              </div>
              <div className="table-wrap">
                <table className="sq-table sq-table--compact">
                  <thead>
                    <tr>
                      <th>Mặt hàng</th>
                      {periods.map((period) => <th className="num" key={period.id}>{period.label}</th>)}
                      <th className="num">Thấp nhất</th>
                      <th className="num">Cao nhất</th>
                      <th className="num">Thay đổi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {series.map((item) => {
                      const present = item.values.filter(Boolean) as NonNullable<(typeof item.values)[number]>[];
                      const first = present[0]?.avg;
                      const last = present[present.length - 1]?.avg;
                      const change = first && last && present.length > 1 ? ((last - first) / first) * 100 : null;
                      return (
                        <tr key={item.key}>
                          <td><span className="sq-dot" style={{ background: item.color }} />{item.name}</td>
                          {item.values.map((value, index) => (
                            <td className="num" key={periods[index].id} title={value ? `${value.sellers.join(", ")} · SL ${value.qty}` : ""}>
                              {value ? money(value.avg) : "—"}
                              {value && value.min !== value.max ? <small className="sq-muted">{money(value.min)}–{money(value.max)}</small> : null}
                            </td>
                          ))}
                          <td className="num">{present.length ? money(Math.min(...present.map((value) => value.min))) : "—"}</td>
                          <td className="num">{present.length ? money(Math.max(...present.map((value) => value.max))) : "—"}</td>
                          <td className={`num ${change === null ? "" : change > 0 ? "sq-up" : change < 0 ? "sq-down" : ""}`}>
                            {change === null ? "—" : `${change > 0 ? "▲" : change < 0 ? "▼" : ""} ${Math.abs(change).toFixed(1)}%`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="sq-muted">Giá là đơn giá đã gồm thuế, bình quân theo số lượng mua trong kỳ. Nét đứt: đơn giá dự kiến trong đề xuất gần nhất.</p>
            </>
          ) : (
            <p className="sq-empty">Chọn mặt hàng ở bên trái để xem biểu đồ giá.</p>
          )}
        </div>
      </div>
    </div>
  );
}
