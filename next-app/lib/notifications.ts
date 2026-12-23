import "server-only";
// Thông báo theo phân hệ (chuông ở trang Chọn phân hệ). Thông báo được TÍNH TRỰC TIẾP từ dữ liệu
// (hạn bảo trì, đăng kiểm, bảo hiểm, gia hạn dịch vụ IT…) bằng client theo quyền của người dùng,
// nên ai chỉ thấy dữ liệu nào thì chỉ nhận thông báo đó. Trạng thái "đã đọc" lưu theo người dùng.
// Khoá thông báo gồm cả ngày hạn và mức độ: khi "sắp đến hạn" chuyển thành "quá hạn" hoặc
// được gia hạn sang ngày mới, thông báo hiện lại như mới.

import { cache } from "react";
import { hasModule } from "@/lib/auth";
import { getPool, query } from "@/lib/db/pool";
import { vietnamToday } from "@/lib/format";
import { itServiceStatus, type ItPeriodLike, type ItServiceExtra } from "@/lib/it-service-status";
import type { AccessProfile } from "@/lib/types";

export type NotificationModule = "equipment" | "vehicles" | "supplies" | "it_costs";
export type AppNotification = {
  key: string;
  module: NotificationModule;
  severity: "overdue" | "soon";
  title: string;
  detail: string;
  date: string; // ngày hạn yyyy-mm-dd
  href: string;
  read?: boolean;
};

export const notificationModuleLabels: Record<NotificationModule, string> = {
  equipment: "Quản lý thiết bị",
  vehicles: "Quản lý xe",
  supplies: "Văn phòng phẩm & vệ sinh",
  it_costs: "Chi phí CNTT",
};

const MAINTENANCE_SOON_DAYS = 7;
export const LICENSE_SOON_DAYS = 30;
const WARRANTY_SOON_DAYS = 30;
const RECENT_EXPIRED_DAYS = 30; // bảo hành/vé quý hết hạn quá lâu thì không nhắc nữa
const TOLL_SOON_DAYS = 15;
const SUPPLY_SOON_DAYS = 7;

type Db = { from: (table: string) => any; rpc: (name: string, args: Record<string, unknown>) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

function dueText(days: number) {
  if (days < 0) return `quá hạn ${-days} ngày`;
  if (days === 0) return "hết hạn hôm nay";
  return `còn ${days} ngày`;
}

function one<T>(value: T | T[] | null | undefined): T | undefined {
  return Array.isArray(value) ? value[0] : value ?? undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
/**
 * Bỏ các hợp đồng đã được "nối tiếp" bằng một hợp đồng mới của cùng xe, kể cả khi người dùng
 * tạo hợp đồng mới thay vì bấm "Gia hạn" và đặt tên/loại khác (vd. "Vật chất + TNDS" → "TNDS").
 * Coi là nối tiếp khi hợp đồng mới hết hạn muộn hơn và bắt đầu từ khoảng 60 ngày trước ngày
 * hết hạn của hợp đồng cũ trở về sau. Hợp đồng song song mua từ trước (bắt đầu sớm hơn nhiều)
 * không bị tính, nên mỗi loại bảo hiểm riêng vẫn được nhắc đúng hạn của nó.
 */
const CONTINUATION_WINDOW_DAYS = 60;
function notSuperseded(rows: Row[], vehicleKey: (row: Row) => string = (row) => String(row.vehicle_id)) {
  return rows.filter((row) => !rows.some((other) => {
    if (other === row || vehicleKey(other) !== vehicleKey(row)) return false;
    if (String(other.expires_on) <= String(row.expires_on)) return false;
    if (!other.starts_on) return true; // không có ngày bắt đầu (đăng kiểm): bản mới hơn là đủ
    return daysBetween(String(row.expires_on), String(other.starts_on)) >= -CONTINUATION_WINDOW_DAYS;
  }));
}

function latestBy(rows: Row[], key: (row: Row) => string) {
  const map = new Map<string, Row>();
  for (const row of rows) {
    const current = map.get(key(row));
    if (!current || row.expires_on > current.expires_on) map.set(key(row), row);
  }
  return [...map.values()];
}

async function equipmentNotifications(db: Db, today: string): Promise<AppNotification[]> {
  const out: AppNotification[] = [];
  const soonLimit = new Date(Date.parse(`${today}T00:00:00Z`) + 31 * 86400000).toISOString().slice(0, 10);
  const recentFrom = new Date(Date.parse(`${today}T00:00:00Z`) - RECENT_EXPIRED_DAYS * 86400000).toISOString().slice(0, 10);
  const [plans, licenses, warranties] = await Promise.all([
    db.from("maintenance_plans")
      .select("id,batch_id,title,next_due_date,assets(asset_code,asset_name)")
      .eq("active", true)
      .lte("next_due_date", soonLimit)
      .order("next_due_date")
      .limit(500),
    db.from("software_licenses")
      .select("id,software_name,version,expiry_date,assigned_user_name,status")
      .not("expiry_date", "is", null)
      .lte("expiry_date", soonLimit)
      .limit(300),
    db.from("assets")
      .select("id,asset_code,asset_name,warranty_end_date")
      .is("deleted_at", null)
      .gte("warranty_end_date", recentFrom)
      .lte("warranty_end_date", soonLimit)
      .limit(300),
  ]);

  // Nhiều thiết bị cùng một việc bảo trì, cùng ngày hạn: gộp lại thành một thông báo.
  const batches = new Map<string, { title: string; date: string; codes: string[]; id: string }>();
  for (const plan of plans.data ?? []) {
    const days = daysBetween(today, plan.next_due_date);
    if (days > MAINTENANCE_SOON_DAYS) continue;
    // Gộp theo đợt (batch) và theo cùng công việc + cùng ngày hạn (các kế hoạch lập riêng cho từng máy).
    const key = `${String(plan.title).trim().toLowerCase().slice(0, 80)}:${plan.next_due_date}`;
    const asset = one(plan.assets) as { asset_code?: string; asset_name?: string } | undefined;
    const entry: { title: string; date: string; codes: string[]; id: string } =
      batches.get(key) ?? { title: plan.title, date: plan.next_due_date, codes: [], id: plan.id };
    if (asset?.asset_code) entry.codes.push(asset.asset_code);
    batches.set(key, entry);
  }
  for (const [key, batch] of batches) {
    const days = daysBetween(today, batch.date);
    const severity = days < 0 ? "overdue" : "soon";
    out.push({
      key: `eq-maint:${key}:${severity}`,
      module: "equipment",
      severity,
      title: `${severity === "overdue" ? "Quá hạn bảo trì" : "Sắp đến hạn bảo trì"}: ${batch.title}`,
      detail: `${batch.codes.length > 1 ? `${batch.codes.length} thiết bị (${batch.codes.slice(0, 3).join(", ")}${batch.codes.length > 3 ? "…" : ""})` : batch.codes[0] ?? "Thiết bị"} · ${dueText(days)}`,
      date: batch.date,
      href: `/maintenance?tab=${severity === "overdue" ? "overdue" : "upcoming"}`,
    });
  }

  for (const license of licenses.data ?? []) {
    if (String(license.status || "").toUpperCase() === "SUSPENDED") continue;
    const days = daysBetween(today, license.expiry_date);
    if (days > LICENSE_SOON_DAYS || days < -RECENT_EXPIRED_DAYS) continue;
    const severity = days < 0 ? "overdue" : "soon";
    out.push({
      key: `eq-license:${license.id}:${license.expiry_date}:${severity}`,
      module: "equipment",
      severity,
      title: `${severity === "overdue" ? "Bản quyền đã hết hạn" : "Bản quyền sắp hết hạn"}: ${license.software_name}${license.version ? ` ${license.version}` : ""}`,
      detail: `${license.assigned_user_name || "Chưa gán người dùng"} · ${dueText(days)}`,
      date: license.expiry_date,
      href: "/software",
    });
  }

  for (const asset of warranties.data ?? []) {
    const days = daysBetween(today, asset.warranty_end_date);
    if (days > WARRANTY_SOON_DAYS) continue;
    const severity = days < 0 ? "overdue" : "soon";
    out.push({
      key: `eq-warranty:${asset.id}:${asset.warranty_end_date}:${severity}`,
      module: "equipment",
      severity,
      title: `${severity === "overdue" ? "Hết bảo hành" : "Sắp hết bảo hành"}: ${asset.asset_name}`,
      detail: `${asset.asset_code} · ${dueText(days)}`,
      date: asset.warranty_end_date,
      href: `/assets/${asset.id}`,
    });
  }
  return out;
}

async function vehicleNotifications(db: Db, today: string): Promise<AppNotification[]> {
  const out: AppNotification[] = [];
  const recentFrom = new Date(Date.parse(`${today}T00:00:00Z`) - RECENT_EXPIRED_DAYS * 86400000).toISOString().slice(0, 10);
  const vehicleSelect = "vehicles(id,vehicle_code,vehicle_name,license_plate,deleted_at)";
  const [inspections, insurances, tolls] = await Promise.all([
    db.from("vehicle_inspections").select(`id,vehicle_id,expires_on,reminder_days,${vehicleSelect}`).is("archived_at", null).limit(1000),
    db.from("vehicle_insurances").select(`id,vehicle_id,insurance_name,insurance_type,starts_on,expires_on,reminder_days,${vehicleSelect}`).is("archived_at", null).limit(1000),
    db.from("vehicle_toll_quarterly_passes").select("id,vehicle_id,license_plate,toll_station,starts_on,expires_on").gte("expires_on", recentFrom).limit(1000),
  ]);

  type Vehicle = { id: string; vehicle_code?: string; vehicle_name?: string; license_plate?: string; deleted_at?: string | null };
  const plate = (vehicle?: Vehicle) => vehicle?.license_plate || vehicle?.vehicle_code || "Xe";

  for (const item of latestBy(inspections.data ?? [], (row) => String(row.vehicle_id))) {
    const vehicle = one(item.vehicles) as Vehicle | undefined;
    if (vehicle?.deleted_at) continue;
    const days = daysBetween(today, item.expires_on);
    if (days > Number(item.reminder_days ?? 30)) continue;
    const severity = days < 0 ? "overdue" : "soon";
    out.push({
      key: `veh-insp:${item.id}:${item.expires_on}:${severity}`,
      module: "vehicles",
      severity,
      title: `${severity === "overdue" ? "Đăng kiểm đã hết hạn" : "Sắp hết hạn đăng kiểm"}: ${plate(vehicle)}`,
      detail: `${vehicle?.vehicle_name || ""} · ${dueText(days)}`.replace(/^ · /, ""),
      date: item.expires_on,
      href: "/vehicles?section=inspections",
    });
  }
  for (const item of notSuperseded(insurances.data ?? [])) {
    const vehicle = one(item.vehicles) as Vehicle | undefined;
    if (vehicle?.deleted_at) continue;
    const days = daysBetween(today, item.expires_on);
    if (days > Number(item.reminder_days ?? 30)) continue;
    const severity = days < 0 ? "overdue" : "soon";
    out.push({
      key: `veh-ins:${item.id}:${item.expires_on}:${severity}`,
      module: "vehicles",
      severity,
      title: `${severity === "overdue" ? "Bảo hiểm đã hết hạn" : "Sắp hết hạn bảo hiểm"}: ${plate(vehicle)}`,
      detail: `${item.insurance_name || item.insurance_type || "Bảo hiểm"} · ${dueText(days)}`,
      date: item.expires_on,
      href: "/vehicles?section=insurance",
    });
  }
  for (const item of notSuperseded(tolls.data ?? [], (row) => String(row.vehicle_id || row.license_plate))) {
    const days = daysBetween(today, item.expires_on);
    if (days > TOLL_SOON_DAYS) continue;
    const severity = days < 0 ? "overdue" : "soon";
    out.push({
      key: `veh-toll:${item.id}:${item.expires_on}:${severity}`,
      module: "vehicles",
      severity,
      title: `${severity === "overdue" ? "Vé quý đã hết hạn" : "Vé quý sắp hết hạn"}: ${item.license_plate || "Xe"}`,
      detail: `${item.toll_station || "Trạm thu phí"} · ${dueText(days)}`,
      date: item.expires_on,
      href: "/vehicles?section=tolls",
    });
  }
  return out;
}

async function itCostNotifications(db: Db, today: string): Promise<AppNotification[]> {
  const [{ data: services }, { data: rows }, extras] = await Promise.all([
    db.from("it_services").select("id,name,identifier,provider,status").eq("status", "active").limit(1000),
    db.from("it_service_periods").select("id,service_id,starts_on,expires_on,remind_days,status").eq("status", "active").limit(2000),
    db.rpc("it_service_overview", {}),
  ]);
  const periods = (rows ?? []) as ItPeriodLike[];
  const contracts = new Map(((extras.data ?? []) as ItServiceExtra[]).map((item) => [item.service_id, item.contract]));
  const out: AppNotification[] = [];
  for (const service of (services ?? []) as Array<{ id: string; name: string; identifier?: string; provider?: string; status: string }>) {
    const status = itServiceStatus(service.status, periods.filter((period) => period.service_id === service.id), today);
    if (!status.last || status.days === null || (status.state !== "expired" && status.state !== "soon")) continue;
    const severity = status.state === "expired" ? "overdue" : "soon";
    const contract = contracts.get(service.id);
    out.push({
      key: `it-renew:${status.last.id}:${status.last.expires_on}:${severity}`,
      module: "it_costs",
      severity,
      title: `${severity === "overdue" ? "Dịch vụ đã hết hạn" : contract ? "Sắp đến hạn ký lại hợp đồng" : "Sắp đến hạn gia hạn"}: ${service.name}`,
      detail: `${[service.provider, contract ? `HĐ ${contract}` : service.identifier].filter(Boolean).join(" · ") || "Dịch vụ"} · ${dueText(status.days)}`,
      date: status.last.expires_on,
      href: "/it-costs",
    });
  }
  return out;
}

async function supplyNotifications(db: Db, today: string): Promise<AppNotification[]> {
  const { data } = await db.from("supply_requests")
    .select("id,request_no,required_on,status,requesting_department")
    .is("deleted_at", null)
    .in("status", ["DRAFT", "READY_TO_BUY", "ORDERED", "PARTIALLY_RECEIVED"])
    .not("required_on", "is", null)
    .limit(500);
  const out: AppNotification[] = [];
  for (const request of data ?? []) {
    const days = daysBetween(today, request.required_on);
    if (days > SUPPLY_SOON_DAYS) continue;
    const severity = days < 0 ? "overdue" : "soon";
    out.push({
      key: `sup-req:${request.id}:${request.required_on}:${severity}`,
      module: "supplies",
      severity,
      title: `${severity === "overdue" ? "Kế hoạch mua trễ hạn cần hàng" : "Sắp đến ngày cần hàng"}: ${request.request_no}`,
      detail: `${request.requesting_department || "Chưa ghi phòng ban"} · ${dueText(days)}`,
      date: request.required_on,
      href: "/supplies",
    });
  }
  return out;
}

// ---------- Trạng thái đã đọc ----------

let tableReady: Promise<void> | null = null;
function ensureReadTable() {
  tableReady ??= query(getPool(), `CREATE TABLE IF NOT EXISTS user_notification_reads (
      user_id VARCHAR(36) NOT NULL,
      notification_key VARCHAR(191) NOT NULL,
      read_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      PRIMARY KEY (user_id, notification_key),
      KEY idx_user_notification_reads_read_at (read_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`).then(() => undefined)
    .catch((error) => {
      tableReady = null;
      throw error;
    });
  return tableReady;
}

async function readKeys(userId: string, keys: string[]) {
  if (!keys.length) return new Set<string>();
  await ensureReadTable();
  const rows = await query<{ notification_key: string }>(
    getPool(),
    `SELECT notification_key FROM user_notification_reads WHERE user_id = ? AND notification_key IN (${keys.map(() => "?").join(",")})`,
    [userId, ...keys],
  );
  return new Set(rows.map((row) => row.notification_key));
}

export async function markNotificationsRead(userId: string, keys: string[]) {
  const clean = [...new Set(keys.filter((key) => typeof key === "string" && key.length > 0 && key.length <= 191))].slice(0, 500);
  if (!clean.length) return;
  await ensureReadTable();
  await query(
    getPool(),
    `INSERT IGNORE INTO user_notification_reads (user_id, notification_key) VALUES ${clean.map(() => "(?, ?)").join(",")}`,
    clean.flatMap((key) => [userId, key]),
  );
  // Dọn bản ghi cũ (thông báo đã qua lâu không còn hiển thị).
  if (Math.random() < 0.05) {
    await query(getPool(), "DELETE FROM user_notification_reads WHERE read_at < UTC_TIMESTAMP() - INTERVAL 180 DAY").catch(() => undefined);
  }
}

/** Danh sách thông báo của người dùng (chỉ các phân hệ được cấp quyền), mới/khẩn nhất trước. */
export const loadNotifications = cache(async function loadNotifications(db: Db, access: AccessProfile): Promise<AppNotification[]> {
  const today = vietnamToday();
  const jobs: Promise<AppNotification[]>[] = [];
  const safe = (job: Promise<AppNotification[]>) => job.catch((error) => {
    console.error("[notifications]", error instanceof Error ? error.message : error);
    return [] as AppNotification[];
  });
  if (hasModule(access, "equipment")) jobs.push(safe(equipmentNotifications(db, today)));
  if (hasModule(access, "vehicles")) jobs.push(safe(vehicleNotifications(db, today)));
  if (hasModule(access, "it_costs")) jobs.push(safe(itCostNotifications(db, today)));
  if (hasModule(access, "supplies")) jobs.push(safe(supplyNotifications(db, today)));
  const all = (await Promise.all(jobs)).flat();
  const read = await readKeys(access.user_id, all.map((item) => item.key)).catch(() => new Set<string>());
  return all
    .map((item) => ({ ...item, read: read.has(item.key) }))
    .sort((a, b) => (a.severity === b.severity ? a.date.localeCompare(b.date) : a.severity === "overdue" ? -1 : 1));
});
