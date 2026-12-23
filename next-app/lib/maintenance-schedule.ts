/** Quy tắc tính hạn bảo trì, dùng chung cho ghi nhật ký và gia hạn nhanh. */

/** Kế hoạch đến hạn trong khoảng này được xếp vào tab "Sắp đến hạn". */
export const MAINTENANCE_UPCOMING_DAYS = 30;

const frequencyMonths: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 };

/** Cộng tháng, giữ ngày trong tháng (kẹp về cuối tháng) */
export function maintenanceAddMonths(anchor: string, months: number) {
  const [y, m, d] = anchor.slice(0, 10).split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(d, lastDay));
  return start.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Hạn kế tiếp theo chu kỳ, tính từ hạn cũ và luôn sau ngày `after`. Trả về null nếu chu kỳ không hợp lệ. */
export function nextMaintenanceDueDate(due: string, frequency: string, after: string) {
  const step = frequencyMonths[frequency];
  if (!step) return null;
  let elapsed = step;
  let candidate = maintenanceAddMonths(due, elapsed);
  while (candidate <= after) {
    elapsed += step;
    candidate = maintenanceAddMonths(due, elapsed);
  }
  return candidate;
}
