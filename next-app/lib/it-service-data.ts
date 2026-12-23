import "server-only";
import type { ItCategory, ItPeriod, ItService } from "@/lib/it-costs";
import type { ItServiceExtra } from "@/lib/it-service-status";

type Db = { from: (table: string) => any; rpc: (name: string, args: Record<string, unknown>) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

async function readAll<T>(db: Db, table: string, order: string): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 500) {
    const r = await db.from(table).select("*").order(order).order("id").range(offset, offset + 499);
    if (r.error) throw new Error(r.error.message);
    rows.push(...(r.data as T[]));
    if (r.data.length < 500) return rows;
  }
}
/** Đọc đủ danh mục, dịch vụ, kỳ hạn và lần chi gần nhất; lỗi thì ném ra, không trả danh sách thiếu. */
export async function loadItServiceData(db: Db) {
  const [categories, services, periods, extras] = await Promise.all([
    readAll<ItCategory>(db, "it_cost_categories", "sort_order"),
    readAll<ItService>(db, "it_services", "name"),
    readAll<ItPeriod>(db, "it_service_periods", "expires_on"),
    db.rpc("it_service_overview", {}),
  ]);
  if (extras.error) throw new Error(extras.error.message);
  return { categories, services, periods, extras: extras.data as ItServiceExtra[] };
}
