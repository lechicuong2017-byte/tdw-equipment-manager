// Một nguồn duy nhất cho tình trạng hiệu lực của dịch vụ CNTT: trang Tổng quan, trang Dịch vụ,
// chuông thông báo và báo cáo đều dùng hàm này nên không lệch nhau.
import { formatDate } from "./format";

export type ItServiceState = "expired" | "soon" | "active" | "nodate" | "stopped";
export type ItPeriodLike = { id: string; service_id: string; starts_on: string; expires_on: string; remind_days: number | null; status: string };
export type ItServiceStatus<P extends ItPeriodLike = ItPeriodLike> = {
  state: ItServiceState;
  /** Kỳ có ngày hết hạn muộn nhất, là mốc để nhắc gia hạn. */
  last: P | null;
  /** Kỳ chứa ngày hôm nay (nếu có). */
  current: P | null;
  days: number | null;
  label: string;
  className: string;
};

export function daysUntil(today: string, date: string) {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

export function itServiceStatus<P extends ItPeriodLike>(serviceStatus: string, periods: P[], today: string): ItServiceStatus<P> {
  const active = periods.filter((p) => p.status === "active").sort((a, b) => b.expires_on.localeCompare(a.expires_on) || b.starts_on.localeCompare(a.starts_on));
  const last = active[0] ?? null, current = active.find((p) => p.starts_on <= today && p.expires_on >= today) ?? null;
  const days = last ? daysUntil(today, last.expires_on) : null;
  const result = (state: ItServiceState, label: string, className: string) => ({ state, last, current, days, label, className });
  if (serviceStatus !== "active") return result("stopped", serviceStatus === "paused" ? "Tạm ngừng" : "Đã ngừng dùng", "status-pill--inactive");
  if (!last || days === null) return result("nodate", "Chưa có ngày hạn", "status-pill--neutral");
  if (days < 0) return result("expired", `Hết hạn ${-days} ngày`, "status-pill--retiring");
  if (days <= Number(last.remind_days ?? 30)) return result("soon", days ? `Còn ${days} ngày` : "Hết hạn hôm nay", "status-pill--attention");
  // Đã có kỳ mới nối tiếp trong khi kỳ cũ chưa hết: báo rõ là đã gia hạn, không nhắc nữa.
  if (last.starts_on > today) return result("active", current ? `Đã gia hạn đến ${formatDate(last.expires_on)}` : `Hiệu lực từ ${formatDate(last.starts_on)}`, "status-pill--new");
  return result("active", "Còn hiệu lực", "status-pill--active");
}

export type ItServiceExtra = {
  service_id: string; last_amount: number; last_on: string | null; document_id: string | null;
  document_name: string; invoice_number: string; contract: string;
};
/** Việc cần làm khi đến hạn: dịch vụ đi theo hợp đồng thì phải ký lại, còn lại là gia hạn. */
export function renewalAction(contract: string | undefined) {
  return contract ? `Ký lại hợp đồng (HĐ cũ ${contract})` : "Gia hạn dịch vụ";
}
const order: Record<ItServiceState, number> = { expired: 0, soon: 1, nodate: 2, active: 3, stopped: 4 };
export function byUrgency(a: ItServiceStatus, b: ItServiceStatus) {
  return order[a.state] - order[b.state] || (a.last?.expires_on || "9999").localeCompare(b.last?.expires_on || "9999");
}

type ServiceLike = { id: string; status: string; category_id: string };
/** Ghép dịch vụ + kỳ hạn + lần chi gần nhất, việc gấp lên đầu. */
export function buildItServiceRows<S extends ServiceLike, P extends ItPeriodLike>(services: S[], periods: P[], extras: ItServiceExtra[], today: string) {
  const byService = new Map<string, P[]>(), extraOf = new Map(extras.map((e) => [e.service_id, e]));
  for (const p of periods) byService.set(p.service_id, [...(byService.get(p.service_id) ?? []), p]);
  return services
    .map((service) => {
      const own = (byService.get(service.id) ?? []).sort((a, b) => b.expires_on.localeCompare(a.expires_on));
      return { service, periods: own, status: itServiceStatus(service.status, own, today), extra: extraOf.get(service.id) };
    })
    .sort((a, b) => byUrgency(a.status, b.status));
}
