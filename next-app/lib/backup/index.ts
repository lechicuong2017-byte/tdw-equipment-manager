import "server-only";
// Sao lưu hệ thống: cơ sở dữ liệu (.sql.gz), mã nguồn (ảnh chụp GitHub đúng commit đang chạy)
// và file đính kèm (STORAGE_DIR). Mỗi bản sao lưu là một thư mục trong BACKUP_DIR,
// giữ lại KEEP_BACKUPS bản mới nhất. Không cần bảng mới trong CSDL: lịch và lịch sử lưu ở đĩa.

import { mkdir, readdir, readFile, rm, stat, writeFile, open } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { RowDataPacket } from "mysql2";
import mysql from "mysql2";
import { getPool } from "@/lib/db/pool";
import { storageRoot } from "@/lib/db/storage";
import { GzipFileWriter, TarGzWriter } from "@/lib/backup/archive";

export const KEEP_BACKUPS = 5;
const VN_OFFSET_MS = 7 * 3600 * 1000;
const LOCK_STALE_MS = 2 * 3600 * 1000;
const ID_PATTERN = /^\d{8}-\d{6}-(auto|manual)$/;

export type BackupPart = "database" | "source" | "files";
export const backupPartLabels: Record<BackupPart, string> = {
  database: "Cơ sở dữ liệu",
  source: "Mã nguồn",
  files: "File đính kèm",
};

export type BackupSchedule = {
  enabled: boolean;
  frequency: "daily" | "weekly";
  hour: number; // giờ Việt Nam 0–23
  weekday: number; // 0 = Chủ nhật … 6 = Thứ bảy (chỉ dùng khi weekly)
  parts: BackupPart[];
  savedAt?: string; // lúc lưu lịch; chỉ chạy cho các mốc lịch SAU thời điểm này
};

export type BackupFile = { part: BackupPart; file: string; bytes: number; detail?: string; error?: string };

export type BackupManifest = {
  id: string;
  kind: "auto" | "manual";
  status: "running" | "success" | "partial" | "failed";
  createdAt: string;
  finishedAt?: string;
  requestedBy?: string;
  commit?: string;
  files: BackupFile[];
  error?: string;
};

const defaultSchedule: BackupSchedule = {
  enabled: true,
  frequency: "daily",
  hour: 2,
  weekday: 0,
  parts: ["database", "source", "files"],
};

export function backupRoot() {
  const configured = String(process.env.BACKUP_DIR || "").trim();
  return path.resolve(configured || path.join(path.dirname(storageRoot()), "tdw-backups"));
}

export function isBackupId(id: string) {
  return ID_PATTERN.test(id);
}

function sourceRepository() {
  const repo = String(process.env.BACKUP_GITHUB_REPO || "lechicuong2017-byte/tdw-equipment-manager").trim();
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : "lechicuong2017-byte/tdw-equipment-manager";
}

export function deployedCommit() {
  const sha = String(process.env.BUILD_COMMIT || "").trim();
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : "";
}

// ---------- Lịch ----------

export async function readSchedule(): Promise<BackupSchedule> {
  try {
    const raw = JSON.parse(await readFile(path.join(backupRoot(), "schedule.json"), "utf8"));
    const parts = Array.isArray(raw.parts)
      ? raw.parts.filter((part: string): part is BackupPart => part in backupPartLabels)
      : defaultSchedule.parts;
    return {
      enabled: raw.enabled !== false,
      frequency: raw.frequency === "weekly" ? "weekly" : "daily",
      hour: Number.isInteger(raw.hour) && raw.hour >= 0 && raw.hour <= 23 ? raw.hour : defaultSchedule.hour,
      weekday: Number.isInteger(raw.weekday) && raw.weekday >= 0 && raw.weekday <= 6 ? raw.weekday : 0,
      parts: parts.length ? parts : defaultSchedule.parts,
      savedAt: typeof raw.savedAt === "string" ? raw.savedAt : undefined,
    };
  } catch {
    return { ...defaultSchedule };
  }
}

export async function saveSchedule(schedule: BackupSchedule) {
  await mkdir(backupRoot(), { recursive: true, mode: 0o700 });
  const saved = { ...schedule, savedAt: new Date().toISOString() };
  await writeFile(path.join(backupRoot(), "schedule.json"), JSON.stringify(saved, null, 2), { mode: 0o600 });
}

/** Mốc lịch gần nhất (đã qua) theo giờ Việt Nam. */
export function lastSlot(schedule: BackupSchedule, now = new Date()) {
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  const slot = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), schedule.hour) - VN_OFFSET_MS);
  if (schedule.frequency === "daily") {
    if (slot > now) slot.setUTCDate(slot.getUTCDate() - 1);
    return slot;
  }
  const slotVnDay = new Date(slot.getTime() + VN_OFFSET_MS).getUTCDay();
  let back = (slotVnDay - schedule.weekday + 7) % 7;
  if (back === 0 && slot > now) back = 7;
  slot.setUTCDate(slot.getUTCDate() - back);
  return slot;
}

export function nextSlot(schedule: BackupSchedule, now = new Date()) {
  const last = lastSlot(schedule, now);
  const next = new Date(last);
  next.setUTCDate(next.getUTCDate() + (schedule.frequency === "daily" ? 1 : 7));
  return next;
}

// ---------- Danh sách ----------

export async function listBackups(): Promise<BackupManifest[]> {
  let names: string[] = [];
  try {
    names = await readdir(backupRoot());
  } catch {
    return [];
  }
  const manifests = await Promise.all(names.filter(isBackupId).map(async (id) => {
    try {
      const manifest = JSON.parse(await readFile(path.join(backupRoot(), id, "manifest.json"), "utf8")) as BackupManifest;
      if (manifest.status === "running" && Date.now() - Date.parse(manifest.createdAt) > LOCK_STALE_MS) {
        manifest.status = "failed";
        manifest.error = manifest.error || "Bị gián đoạn (máy chủ khởi động lại trong lúc sao lưu)";
      }
      return manifest;
    } catch {
      return null;
    }
  }));
  return manifests
    .filter((item): item is BackupManifest => Boolean(item))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function backupFilePath(id: string, file: string) {
  if (!isBackupId(id)) return null;
  const manifest = (await listBackups()).find((item) => item.id === id);
  const entry = manifest?.files.find((item) => item.file === file && !item.error);
  return entry ? { full: path.join(backupRoot(), id, entry.file), entry } : null;
}

export async function deleteBackup(id: string) {
  if (!isBackupId(id)) throw new Error("Mã bản sao lưu không hợp lệ.");
  await rm(path.join(backupRoot(), id), { recursive: true, force: true });
}

/** Giữ KEEP_BACKUPS bản mới nhất cho MỖI loại: tự động và thủ công tính riêng,
 *  để các lần sao lưu thủ công không đẩy mất bản tự động (và ngược lại). */
async function applyRetention() {
  const finished = (await listBackups()).filter((item) => item.status !== "running");
  for (const kind of ["auto", "manual"] as const) {
    const ofKind = finished.filter((item) => item.kind === kind);
    // Bản lỗi không chiếm chỗ của bản tốt: chỉ đếm bản thành công/thiếu một phần,
    // và chỉ giữ lại bản lỗi mới nhất để xem nguyên nhân.
    const good = ofKind.filter((item) => item.status !== "failed");
    const failed = ofKind.filter((item) => item.status === "failed");
    for (const old of [...good.slice(KEEP_BACKUPS), ...failed.slice(1)]) await deleteBackup(old.id);
  }
}

// ---------- Khóa (tránh chạy trùng giữa nhiều tiến trình) ----------

async function acquireLock() {
  await mkdir(backupRoot(), { recursive: true, mode: 0o700 });
  const lock = path.join(backupRoot(), ".lock");
  try {
    const info = await stat(lock);
    if (Date.now() - info.mtimeMs < LOCK_STALE_MS) return null;
    await rm(lock, { force: true });
  } catch {
    // chưa có khóa
  }
  try {
    const handle = await open(lock, "wx");
    await handle.writeFile(`${process.pid} ${new Date().toISOString()}`);
    await handle.close();
    return async () => rm(lock, { force: true });
  } catch {
    return null;
  }
}

export async function backupRunning() {
  try {
    const info = await stat(path.join(backupRoot(), ".lock"));
    return Date.now() - info.mtimeMs < LOCK_STALE_MS;
  } catch {
    return false;
  }
}

// ---------- Các phần sao lưu ----------

function sqlValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (Buffer.isBuffer(value)) return value.length ? `X'${value.toString("hex")}'` : "''";
  if (typeof value === "object" && !(value instanceof Date)) return mysql.escape(JSON.stringify(value));
  return mysql.escape(value as string | number | boolean | Date);
}

async function dumpDatabase(file: string) {
  const pool = getPool();
  const writer = new GzipFileWriter(file);
  const [[{ db }]] = await pool.query<RowDataPacket[]>("SELECT DATABASE() AS db");
  await writer.write([
    `-- TDW Equipment Manager - sao lưu cơ sở dữ liệu ${db}`,
    `-- Tạo lúc ${new Date().toISOString()} (UTC)`,
    "-- Khôi phục: phpMyAdmin > Import file này (hoặc: gunzip < file.sql.gz | mysql <tên_csdl>)",
    "SET NAMES utf8mb4;",
    "SET time_zone = '+00:00';",
    "SET FOREIGN_KEY_CHECKS = 0;",
    "SET UNIQUE_CHECKS = 0;",
    "",
  ].join("\n") + "\n");

  const [objects] = await pool.query<RowDataPacket[]>("SHOW FULL TABLES");
  const nameKey = Object.keys(objects[0] ?? {}).find((key) => key.startsWith("Tables_in_")) ?? "";
  const tables = objects.filter((row) => row.Table_type === "BASE TABLE").map((row) => String(row[nameKey]));
  const views = objects.filter((row) => row.Table_type === "VIEW").map((row) => String(row[nameKey]));
  let rowCount = 0;

  const core = await pool.getConnection();
  try {
    await core.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await core.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");
    // Cột sinh tự động (generated/persistent) không được INSERT khi khôi phục.
    const [columnRows] = await core.query<RowDataPacket[]>(
      `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND (EXTRA LIKE '%GENERATED%' OR EXTRA LIKE '%PERSISTENT%' OR EXTRA LIKE '%VIRTUAL%')
       ORDER BY TABLE_NAME, ORDINAL_POSITION`,
    );
    const [allColumns] = await core.query<RowDataPacket[]>(
      `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION`,
    );
    const generated = new Set(columnRows.map((row) => `${row.t}.${row.c}`));
    for (const table of tables) {
      const [[create]] = await core.query<RowDataPacket[]>(`SHOW CREATE TABLE \`${table}\``);
      await writer.write(`\n-- Bảng ${table}\nDROP TABLE IF EXISTS \`${table}\`;\n${create["Create Table"]};\n`);
      let batch: string[] = [];
      const columnNames = allColumns
        .filter((row) => row.t === table && !generated.has(`${row.t}.${row.c}`))
        .map((row) => String(row.c));
      const columns = columnNames.map((name) => `\`${name}\``).join(", ");
      const flush = async () => {
        if (!batch.length) return;
        await writer.write(`INSERT INTO \`${table}\` (${columns}) VALUES\n${batch.join(",\n")};\n`);
        batch = [];
      };
      const coreConnection = (core as unknown as { connection: mysql.Connection }).connection;
      const stream = coreConnection.query(`SELECT ${columns} FROM \`${table}\``).stream({ highWaterMark: 200 });
      for await (const row of stream as AsyncIterable<Record<string, unknown>>) {
        batch.push(`(${columnNames.map((name) => sqlValue(row[name])).join(", ")})`);
        rowCount += 1;
        if (batch.length >= 200) await flush();
      }
      await flush();
    }
    for (const view of views) {
      const [[create]] = await core.query<RowDataPacket[]>(`SHOW CREATE VIEW \`${view}\``);
      const sql = String(create["Create View"])
        .replace(/\sDEFINER=`[^`]*`@`[^`]*`/i, "")
        .replace(/\sSQL SECURITY DEFINER/i, "");
      await writer.write(`\n-- View ${view}\nDROP VIEW IF EXISTS \`${view}\`;\n${sql};\n`);
    }
    await core.query("COMMIT");
  } finally {
    core.release();
  }
  await writer.write("\nSET FOREIGN_KEY_CHECKS = 1;\nSET UNIQUE_CHECKS = 1;\n");
  await writer.close();
  return `${tables.length} bảng, ${views.length} view, ${rowCount.toLocaleString("vi-VN")} dòng`;
}

async function snapshotSource(file: string) {
  const commit = deployedCommit() || "main";
  const response = await fetch(`https://codeload.github.com/${sourceRepository()}/tar.gz/${commit}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok || !response.body) throw new Error(`GitHub trả về HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), createWriteStream(file, { mode: 0o600 }));
  return commit === "main" ? "nhánh main (không xác định được commit đang chạy)" : `commit ${commit.slice(0, 7)}`;
}

async function archiveFiles(file: string) {
  const root = storageRoot();
  const tar = new TarGzWriter(file);
  let total = 0;
  const walk = async (dir: string, prefix: string) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(full, name);
      else if (entry.isFile()) {
        const info = await stat(full);
        await tar.addFile(name, full, info.size, info.mtime);
        total += info.size;
      }
    }
  };
  await walk(root, "");
  await tar.close();
  return `${tar.files.toLocaleString("vi-VN")} file (${(total / 1048576).toFixed(1)} MB trước nén)`;
}

const partFiles: Record<BackupPart, string> = {
  database: "database.sql.gz",
  source: "source-code.tar.gz",
  files: "attachments.tar.gz",
};

function newId(kind: "auto" | "manual", now = new Date()) {
  const vn = new Date(now.getTime() + VN_OFFSET_MS).toISOString();
  return `${vn.slice(0, 10).replace(/-/g, "")}-${vn.slice(11, 19).replace(/:/g, "")}-${kind}`;
}

export async function runBackup(options: {
  kind: "auto" | "manual";
  parts: BackupPart[];
  requestedBy?: string;
}): Promise<BackupManifest> {
  const release = await acquireLock();
  if (!release) throw new Error("Đang có một bản sao lưu chạy. Vui lòng đợi xong rồi thử lại.");
  const id = newId(options.kind);
  const dir = path.join(backupRoot(), id);
  const manifest: BackupManifest = {
    id,
    kind: options.kind,
    status: "running",
    createdAt: new Date().toISOString(),
    requestedBy: options.requestedBy,
    commit: deployedCommit() || undefined,
    files: [],
  };
  const save = () => writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await save();
    const runners: Record<BackupPart, (file: string) => Promise<string>> = {
      database: dumpDatabase,
      source: snapshotSource,
      files: archiveFiles,
    };
    for (const part of (["database", "source", "files"] as BackupPart[]).filter((item) => options.parts.includes(item))) {
      const file = partFiles[part];
      const full = path.join(dir, file);
      try {
        const detail = await runners[part](full);
        manifest.files.push({ part, file, bytes: (await stat(full)).size, detail });
      } catch (error) {
        await rm(full, { force: true });
        manifest.files.push({
          part,
          file,
          bytes: 0,
          error: error instanceof Error ? error.message.slice(0, 300) : "Không sao lưu được",
        });
      }
      await save();
    }
    const failed = manifest.files.filter((item) => item.error).length;
    manifest.status = failed === 0 ? "success" : failed === manifest.files.length ? "failed" : "partial";
  } catch (error) {
    manifest.status = "failed";
    manifest.error = error instanceof Error ? error.message.slice(0, 300) : "Sao lưu thất bại";
  } finally {
    manifest.finishedAt = new Date().toISOString();
    await save().catch(() => undefined);
    await release();
  }
  await applyRetention().catch(() => undefined);
  return manifest;
}

/** Chạy sao lưu tự động nếu đã tới lịch mà chưa có bản tự động nào sau mốc đó. */
export async function runScheduledBackupIfDue(now = new Date()) {
  let schedule = await readSchedule();
  if (!schedule.savedAt) {
    // Lần đầu (chưa ai lưu lịch): ghi lịch mặc định và chờ tới mốc kế tiếp,
    // không sao lưu ngay khi vừa deploy.
    await saveSchedule(schedule);
    schedule = await readSchedule();
  }
  if (!schedule.enabled) return { ran: false, reason: "Sao lưu tự động đang tắt" } as const;
  const slot = lastSlot(schedule, now);
  // Vừa đổi lịch: mốc đã qua trước lúc lưu không tính, chờ mốc kế tiếp theo lịch mới.
  if (slot.getTime() < Date.parse(schedule.savedAt ?? "")) {
    return { ran: false, reason: "Chờ tới mốc lịch kế tiếp" } as const;
  }
  const latestAuto = (await listBackups()).find((item) => item.kind === "auto");
  if (latestAuto && Date.parse(latestAuto.createdAt) >= slot.getTime()) {
    return { ran: false, reason: "Đã có bản sao lưu cho lịch này" } as const;
  }
  if (await backupRunning()) return { ran: false, reason: "Đang có bản sao lưu chạy" } as const;
  const manifest = await runBackup({ kind: "auto", parts: schedule.parts, requestedBy: "Lịch tự động" });
  return { ran: true, manifest } as const;
}

export async function diskUsage() {
  const backups = await listBackups();
  return backups.reduce((sum, item) => sum + item.files.reduce((total, file) => total + file.bytes, 0), 0);
}
