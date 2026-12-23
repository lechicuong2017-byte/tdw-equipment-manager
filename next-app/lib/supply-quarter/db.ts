import "server-only";
// Lưu trữ cho "VPP & DCVS theo quý": đề xuất (từ file xlsx tổng hợp), hoá đơn mua thực tế
// (từ PDF), bảng ghép tên mặt hàng. Bảng được tạo tự động lần đầu dùng (không cần migration).

import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RowDataPacket } from "mysql2";
import { getPool, query } from "@/lib/db/pool";
import { storageRoot } from "@/lib/db/storage";

export type SupplyCategory = "VPP" | "DCVS";
export const categoryLabels: Record<SupplyCategory, string> = { VPP: "Văn phòng phẩm", DCVS: "Dụng cụ vệ sinh" };

const DDL = [
  `CREATE TABLE IF NOT EXISTS supply_q_proposals (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    year SMALLINT NOT NULL,
    quarter TINYINT NOT NULL,
    category VARCHAR(8) NOT NULL,
    doc_no VARCHAR(60) NULL,
    proposed_on DATE NULL,
    requester VARCHAR(160) NULL,
    checker VARCHAR(160) NULL,
    approver VARCHAR(160) NULL,
    source_file VARCHAR(255) NULL,
    total_estimated DECIMAL(18,2) NOT NULL DEFAULT 0,
    created_by VARCHAR(36) NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_supply_q_proposal (year, quarter, category)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS supply_q_proposal_lines (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    proposal_id VARCHAR(36) NOT NULL,
    line_no INT NOT NULL,
    item_name VARCHAR(500) NOT NULL,
    item_key VARCHAR(255) NOT NULL,
    unit VARCHAR(60) NULL,
    qty_proposed DECIMAL(14,2) NOT NULL DEFAULT 0,
    qty_stock DECIMAL(14,2) NOT NULL DEFAULT 0,
    qty_order DECIMAL(14,2) NOT NULL DEFAULT 0,
    departments_text VARCHAR(500) NULL,
    approval VARCHAR(500) NULL,
    unit_price DECIMAL(18,2) NOT NULL DEFAULT 0,
    est_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
    note TEXT NULL,
    KEY idx_sqpl_proposal (proposal_id),
    KEY idx_sqpl_item (item_key),
    CONSTRAINT fk_sqpl_proposal FOREIGN KEY (proposal_id) REFERENCES supply_q_proposals(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS supply_q_proposal_allocations (
    line_id VARCHAR(36) NOT NULL,
    department VARCHAR(40) NOT NULL,
    qty DECIMAL(14,2) NOT NULL DEFAULT 0,
    PRIMARY KEY (line_id, department),
    CONSTRAINT fk_sqpa_line FOREIGN KEY (line_id) REFERENCES supply_q_proposal_lines(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS supply_q_invoice_batches (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    year SMALLINT NOT NULL,
    quarter TINYINT NOT NULL,
    archive_file VARCHAR(255) NULL,
    archive_bytes BIGINT NOT NULL DEFAULT 0,
    file_count INT NOT NULL DEFAULT 0,
    created_by VARCHAR(36) NULL,
    created_by_name VARCHAR(160) NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    KEY idx_sqib_period (year, quarter)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS supply_q_invoices (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    batch_id VARCHAR(36) NOT NULL,
    year SMALLINT NOT NULL,
    quarter TINYINT NOT NULL,
    file_name VARCHAR(255) NULL,
    seller_name VARCHAR(255) NULL,
    seller_tax_code VARCHAR(20) NULL,
    invoice_serial VARCHAR(20) NULL,
    invoice_no VARCHAR(20) NULL,
    invoice_date DATE NULL,
    total_before_vat DECIMAL(18,2) NULL,
    vat_amount DECIMAL(18,2) NULL,
    total_amount DECIMAL(18,2) NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    KEY idx_sqi_period (year, quarter),
    KEY idx_sqi_number (seller_tax_code, invoice_serial, invoice_no),
    CONSTRAINT fk_sqi_batch FOREIGN KEY (batch_id) REFERENCES supply_q_invoice_batches(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS supply_q_invoice_lines (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    invoice_id VARCHAR(36) NOT NULL,
    year SMALLINT NOT NULL,
    quarter TINYINT NOT NULL,
    line_no INT NOT NULL DEFAULT 0,
    item_name VARCHAR(500) NOT NULL,
    item_key VARCHAR(255) NOT NULL,
    unit VARCHAR(60) NULL,
    quantity DECIMAL(14,2) NOT NULL DEFAULT 0,
    unit_price DECIMAL(18,2) NOT NULL DEFAULT 0,
    amount DECIMAL(18,2) NOT NULL DEFAULT 0,
    vat_rate DECIMAL(5,4) NULL,
    total_with_vat DECIMAL(18,2) NOT NULL DEFAULT 0,
    unit_price_with_vat DECIMAL(18,2) NOT NULL DEFAULT 0,
    proposal_line_id VARCHAR(36) NULL,
    promotional TINYINT(1) NOT NULL DEFAULT 0,
    KEY idx_sqil_period (year, quarter),
    KEY idx_sqil_item (item_key),
    KEY idx_sqil_proposal_line (proposal_line_id),
    CONSTRAINT fk_sqil_invoice FOREIGN KEY (invoice_id) REFERENCES supply_q_invoices(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS supply_q_aliases (
    alias_key VARCHAR(255) NOT NULL PRIMARY KEY,
    item_key VARCHAR(255) NOT NULL,
    item_name VARCHAR(500) NOT NULL,
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS supply_q_dept_overrides (
    proposal_line_id VARCHAR(36) NOT NULL,
    department VARCHAR(40) NOT NULL,
    qty_bought DECIMAL(14,2) NOT NULL DEFAULT 0,
    PRIMARY KEY (proposal_line_id, department)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  // Báo cáo tổng chi phí: ghi chú từng quý, và số tiền nhập tay cho quý không có hoá đơn (NULL = theo hoá đơn).
  `CREATE TABLE IF NOT EXISTS supply_q_cost_entries (
    year SMALLINT NOT NULL,
    quarter TINYINT NOT NULL,
    vpp_amount DECIMAL(18,2) NULL,
    dcvs_amount DECIMAL(18,2) NULL,
    note VARCHAR(500) NULL,
    updated_by VARCHAR(36) NULL,
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    PRIMARY KEY (year, quarter)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  // 12/2026: ghi chú lệch giữa tổng bộ phận đề nghị và số TGĐ duyệt.
  `ALTER TABLE supply_q_proposal_lines ADD COLUMN IF NOT EXISTS deviation_note TEXT NULL`,
  `ALTER TABLE supply_q_proposal_allocations ADD COLUMN IF NOT EXISTS qty_requested DECIMAL(14,2) NULL`,
  // Dòng đề xuất không mua trong quý / chưa được duyệt — không tính thiếu, không cộng dự kiến.
  `ALTER TABLE supply_q_proposal_lines ADD COLUMN IF NOT EXISTS purchase_status VARCHAR(20) NULL`,
  `ALTER TABLE supply_q_proposal_lines ADD COLUMN IF NOT EXISTS skip_reason VARCHAR(500) NULL`,
];

let ready: Promise<void> | null = null;
export type PurchaseStatus = "buy" | "not_buy" | "not_approved";
export const purchaseStatusLabels: Record<PurchaseStatus, string> = {
  buy: "Mua trong quý",
  not_buy: "Không mua trong quý",
  not_approved: "Chưa được duyệt",
};
export const toPurchaseStatus = (value: unknown): PurchaseStatus => (value === "not_buy" || value === "not_approved" ? value : "buy");

export function ensureSupplyQuarterTables() {
  ready ??= (async () => {
    for (const statement of DDL) await query(getPool(), statement);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

export const n = (value: unknown) => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

export async function sql<T = RowDataPacket>(statement: string, params: unknown[] = []) {
  await ensureSupplyQuarterTables();
  return query<T>(getPool(), statement, params);
}

/** Chạy nhiều câu lệnh trong một giao dịch. */
export async function transaction<T>(work: (exec: (statement: string, params?: unknown[]) => Promise<unknown>) => Promise<T>) {
  await ensureSupplyQuarterTables();
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(async (statement, params = []) => (await connection.query(statement, params))[0]);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

export const uuid = () => randomUUID();

// ---------- File nén hoá đơn ----------

function archiveDir() {
  return path.join(storageRoot(), "supply-invoices");
}

export async function saveArchive(year: number, quarter: number, batchId: string, bytes: Buffer) {
  const relative = `${year}-Q${quarter}/${batchId}.zip`;
  const full = path.join(archiveDir(), relative);
  if (!full.startsWith(archiveDir())) throw new Error("Đường dẫn không hợp lệ");
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, bytes, { mode: 0o600 });
  return relative;
}

export async function readArchive(relative: string) {
  const full = path.resolve(archiveDir(), relative);
  if (!full.startsWith(archiveDir() + path.sep)) throw new Error("Đường dẫn không hợp lệ");
  return readFile(full);
}
