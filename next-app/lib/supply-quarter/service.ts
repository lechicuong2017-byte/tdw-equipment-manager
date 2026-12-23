import "server-only";
// Nghiệp vụ "VPP & DCVS theo quý": lưu đề xuất, lưu hoá đơn, đối chiếu đủ/thiếu theo bộ phận.

import JSZip from "jszip";
import { allocate, bestMatch, itemKey, type MatchCandidate } from "@/lib/supply-quarter/matching";
import { n, readArchive, saveArchive, sql, toPurchaseStatus, transaction, uuid, type PurchaseStatus, type SupplyCategory } from "@/lib/supply-quarter/db";
import { buildCostReport, type CostEntry, type CostPeriod } from "@/lib/supply-quarter/cost-report";
import type { ProposalDraft } from "@/lib/supply-quarter/proposal-xlsx";
import { defaultApproved, sumQty } from "@/lib/supply-quarter/proposal-line";
import { parseDepartments } from "@/lib/supply-quarter/matching";

export type Period = { year: number; quarter: number };

export type ProposalLine = {
  id: string;
  proposalId: string;
  category: SupplyCategory;
  lineNo: number;
  name: string;
  key: string;
  unit: string;
  qtyProposed: number;
  qtyStock: number;
  qtyOrder: number;
  departmentsText: string;
  approval: string;
  unitPrice: number;
  estCost: number;
  note: string;
  deviationNote: string;
  /** Mua trong quý / không mua trong quý / chưa được duyệt. */
  purchaseStatus: PurchaseStatus;
  skipReason: string;
  /** qty = số theo bộ phận sau duyệt (dùng để đối chiếu); requested = số bộ phận đề nghị. */
  allocations: { department: string; qty: number; requested: number }[];
};

export type Proposal = {
  id: string;
  year: number;
  quarter: number;
  category: SupplyCategory;
  docNo: string;
  proposedOn: string | null;
  requester: string;
  checker: string;
  approver: string;
  sourceFile: string;
  totalEstimated: number;
  createdAt: string;
  lines: ProposalLine[];
};

export type InvoiceLine = {
  id: string;
  invoiceId: string;
  lineNo: number;
  name: string;
  key: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  vatRate: number | null;
  totalWithVat: number;
  unitPriceWithVat: number;
  proposalLineId: string | null;
  promotional: boolean;
};

export type Invoice = {
  id: string;
  batchId: string;
  fileName: string;
  sellerName: string;
  sellerTaxCode: string;
  invoiceSerial: string;
  invoiceNo: string;
  invoiceDate: string | null;
  totalAmount: number;
  lines: InvoiceLine[];
};

export type Batch = { id: string; year: number; quarter: number; fileCount: number; archiveBytes: number; createdAt: string; createdByName: string; hasArchive: boolean };

// ---------- Đề xuất ----------

export async function listPeriods(): Promise<Period[]> {
  const rows = await sql<{ year: number; quarter: number }>(
    `SELECT year, quarter FROM supply_q_proposals UNION SELECT year, quarter FROM supply_q_invoice_batches ORDER BY year DESC, quarter DESC`,
  );
  return rows.map((row) => ({ year: n(row.year), quarter: n(row.quarter) }));
}

export async function getProposals(year: number, quarter: number): Promise<Proposal[]> {
  const proposals = await sql<Record<string, unknown>>(
    `SELECT * FROM supply_q_proposals WHERE year = ? AND quarter = ? ORDER BY category`,
    [year, quarter],
  );
  if (!proposals.length) return [];
  const ids = proposals.map((row) => String(row.id));
  const lines = await sql<Record<string, unknown>>(
    `SELECT * FROM supply_q_proposal_lines WHERE proposal_id IN (${ids.map(() => "?").join(",")}) ORDER BY line_no`,
    ids,
  );
  const lineIds = lines.map((row) => String(row.id));
  const allocations = lineIds.length
    ? await sql<Record<string, unknown>>(
      `SELECT * FROM supply_q_proposal_allocations WHERE line_id IN (${lineIds.map(() => "?").join(",")})`,
      lineIds,
    )
    : [];
  return proposals.map((row) => ({
    id: String(row.id),
    year: n(row.year),
    quarter: n(row.quarter),
    category: String(row.category) as SupplyCategory,
    docNo: String(row.doc_no ?? ""),
    proposedOn: row.proposed_on ? String(row.proposed_on).slice(0, 10) : null,
    requester: String(row.requester ?? ""),
    checker: String(row.checker ?? ""),
    approver: String(row.approver ?? ""),
    sourceFile: String(row.source_file ?? ""),
    totalEstimated: n(row.total_estimated),
    createdAt: String(row.created_at ?? ""),
    lines: lines.filter((line) => line.proposal_id === row.id).map((line) => ({
      id: String(line.id),
      proposalId: String(line.proposal_id),
      category: String(row.category) as SupplyCategory,
      lineNo: n(line.line_no),
      name: String(line.item_name),
      key: String(line.item_key),
      unit: String(line.unit ?? ""),
      qtyProposed: n(line.qty_proposed),
      qtyStock: n(line.qty_stock),
      qtyOrder: n(line.qty_order),
      departmentsText: String(line.departments_text ?? ""),
      approval: String(line.approval ?? ""),
      unitPrice: n(line.unit_price),
      estCost: n(line.est_cost),
      note: String(line.note ?? ""),
      deviationNote: String(line.deviation_note ?? ""),
      purchaseStatus: toPurchaseStatus(line.purchase_status),
      skipReason: String(line.skip_reason ?? ""),
      allocations: allocations
        .filter((item) => item.line_id === line.id)
        .map((item) => ({
          department: String(item.department),
          qty: n(item.qty),
          requested: item.qty_requested === null || item.qty_requested === undefined ? n(item.qty) : n(item.qty_requested),
        })),
    })),
  }));
}

export async function saveProposal(input: {
  year: number;
  quarter: number;
  category: SupplyCategory;
  draft: ProposalDraft;
  sourceFile: string;
  userId: string;
}) {
  const { year, quarter, category, draft } = input;
  return transaction(async (exec) => {
    const existing = (await exec(`SELECT id FROM supply_q_proposals WHERE year = ? AND quarter = ? AND category = ?`, [year, quarter, category])) as { id: string }[];
    if (existing.length) {
      // Giữ liên kết hoá đơn ↔ mặt hàng khi nhập lại đề xuất: gỡ tạm, gắn lại theo item_key.
      await exec(
        `UPDATE supply_q_invoice_lines il JOIN supply_q_proposal_lines pl ON pl.id = il.proposal_line_id
         SET il.proposal_line_id = NULL WHERE pl.proposal_id = ?`,
        [existing[0].id],
      );
      await exec(`DELETE FROM supply_q_proposals WHERE id = ?`, [existing[0].id]);
    }
    const proposalId = uuid();
    await exec(
      `INSERT INTO supply_q_proposals (id, year, quarter, category, doc_no, proposed_on, requester, checker, approver, source_file, total_estimated, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [proposalId, year, quarter, category, draft.docNo || null, draft.proposedOn, draft.requester || null, draft.checker || null,
        draft.approver || null, input.sourceFile.slice(0, 250), draft.totalEstimated, input.userId],
    );
    for (const line of draft.lines) {
      const lineId = uuid();
      await exec(
        `INSERT INTO supply_q_proposal_lines (id, proposal_id, line_no, item_name, item_key, unit, qty_proposed, qty_stock, qty_order, departments_text, approval, unit_price, est_cost, note, deviation_note, purchase_status, skip_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [lineId, proposalId, line.lineNo, line.name.slice(0, 500), itemKey(line.name), line.unit.slice(0, 60), line.qtyProposed, line.qtyStock,
          line.qtyOrder, line.departmentsText.slice(0, 500), line.approval.slice(0, 500), line.unitPrice, line.estCost, line.note || null,
          line.deviationNote?.trim().slice(0, 2000) || null,
          line.purchaseStatus && line.purchaseStatus !== "buy" ? line.purchaseStatus : null, line.skipReason?.trim().slice(0, 500) || null],
      );
      // Gộp đề nghị + số sau duyệt theo bộ phận. Không lệch → số duyệt = số đề nghị.
      const approved = line.approved?.length ? line.approved : line.allocations;
      const departments = new Map<string, { qty: number; requested: number }>();
      for (const item of line.allocations) {
        const key = item.department.slice(0, 40);
        const entry = departments.get(key) ?? { qty: 0, requested: 0 };
        entry.requested += item.qty;
        departments.set(key, entry);
      }
      for (const item of approved) {
        const key = item.department.slice(0, 40);
        const entry = departments.get(key) ?? { qty: 0, requested: 0 };
        entry.qty += item.qty;
        departments.set(key, entry);
      }
      for (const [department, value] of departments) {
        await exec(
          `INSERT INTO supply_q_proposal_allocations (line_id, department, qty, qty_requested) VALUES (?, ?, ?, ?)`,
          [lineId, department, value.qty, value.requested],
        );
      }
    }
    await exec(
      `UPDATE supply_q_invoice_lines il
       JOIN supply_q_proposal_lines pl ON pl.item_key = il.item_key AND pl.proposal_id = ?
       SET il.proposal_line_id = pl.id
       WHERE il.year = ? AND il.quarter = ? AND il.proposal_line_id IS NULL`,
      [proposalId, year, quarter],
    );
    return { proposalId, replaced: existing.length > 0 };
  });
}

export async function deleteProposal(id: string) {
  await transaction(async (exec) => {
    await exec(
      `UPDATE supply_q_invoice_lines il JOIN supply_q_proposal_lines pl ON pl.id = il.proposal_line_id
       SET il.proposal_line_id = NULL WHERE pl.proposal_id = ?`,
      [id],
    );
    await exec(`DELETE FROM supply_q_proposals WHERE id = ?`, [id]);
  });
}

// ---------- Hoá đơn ----------

export type InvoiceDraft = {
  fileName: string;
  sellerName: string;
  sellerTaxCode: string;
  invoiceSerial: string;
  invoiceNo: string;
  invoiceDate: string;
  totalBeforeVat: number | null;
  vatAmount: number | null;
  totalAmount: number | null;
  lines: {
    lineNo: number;
    name: string;
    unit: string;
    quantity: number;
    unitPrice: number;
    amount: number;
    vatRate: number | null;
    totalWithVat: number;
    unitPriceWithVat: number;
    promotional: boolean;
    proposalLineId: string | null;
  }[];
};

export async function matchCandidates(year: number, quarter: number) {
  const proposals = await getProposals(year, quarter);
  const candidates: (MatchCandidate & { unit: string; qtyOrder: number; unitPrice: number })[] = proposals.flatMap((proposal) =>
    // Mặt hàng không mua / chưa duyệt: vẫn ghép được nhưng không còn "cần" để gợi ý chia hàng vào.
    proposal.lines.map((line) => ({ id: line.id, name: line.name, key: line.key, category: proposal.category, unit: line.unit, qtyOrder: line.purchaseStatus === "buy" ? line.qtyOrder : 0, unitPrice: line.unitPrice })));
  const aliasRows = await sql<{ alias_key: string; item_key: string }>(`SELECT alias_key, item_key FROM supply_q_aliases`);
  return { candidates, aliases: Object.fromEntries(aliasRows.map((row) => [row.alias_key, row.item_key])) };
}

export async function findExistingInvoices(keys: { sellerTaxCode: string; invoiceSerial: string; invoiceNo: string }[]) {
  const valid = keys.filter((key) => key.invoiceNo);
  if (!valid.length) return [];
  const rows = await sql<Record<string, unknown>>(
    `SELECT i.seller_tax_code, i.invoice_serial, i.invoice_no, i.year, i.quarter FROM supply_q_invoices i
     WHERE ${valid.map(() => "(COALESCE(i.seller_tax_code,'') = ? AND COALESCE(i.invoice_serial,'') = ? AND i.invoice_no = ?)").join(" OR ")}`,
    valid.flatMap((key) => [key.sellerTaxCode || "", key.invoiceSerial || "", key.invoiceNo]),
  );
  return rows.map((row) => ({
    key: `${row.seller_tax_code ?? ""}|${row.invoice_serial ?? ""}|${row.invoice_no}`,
    period: `Q${row.quarter}/${row.year}`,
  }));
}

export async function saveInvoiceBatch(input: {
  year: number;
  quarter: number;
  invoices: InvoiceDraft[];
  files: { name: string; bytes: Buffer }[];
  userId: string;
  userName: string;
}) {
  const batchId = uuid();
  const zip = new JSZip();
  const used = new Set<string>();
  for (const file of input.files) {
    let name = file.name.replace(/[\\/:*?"<>|]+/g, "_").slice(-150) || "hoa-don.pdf";
    while (used.has(name)) name = `1-${name}`;
    used.add(name);
    zip.file(name, file.bytes);
  }
  const archive = input.files.length ? await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } }) : null;
  const archiveFile = archive ? await saveArchive(input.year, input.quarter, batchId, archive) : null;
  const proposals = await getProposals(input.year, input.quarter);
  const lineById = new Map(proposals.flatMap((proposal) => proposal.lines.map((line) => [line.id, line] as const)));

  await transaction(async (exec) => {
    await exec(
      `INSERT INTO supply_q_invoice_batches (id, year, quarter, archive_file, archive_bytes, file_count, created_by, created_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [batchId, input.year, input.quarter, archiveFile, archive?.length ?? 0, input.files.length, input.userId, input.userName.slice(0, 160)],
    );
    for (const invoice of input.invoices) {
      const invoiceId = uuid();
      await exec(
        `INSERT INTO supply_q_invoices (id, batch_id, year, quarter, file_name, seller_name, seller_tax_code, invoice_serial, invoice_no, invoice_date, total_before_vat, vat_amount, total_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [invoiceId, batchId, input.year, input.quarter, invoice.fileName.slice(0, 250), invoice.sellerName.slice(0, 250) || null,
          invoice.sellerTaxCode.slice(0, 20) || null, invoice.invoiceSerial.slice(0, 20) || null, invoice.invoiceNo.slice(0, 20) || null,
          /^\d{4}-\d{2}-\d{2}$/.test(invoice.invoiceDate) ? invoice.invoiceDate : null, invoice.totalBeforeVat, invoice.vatAmount, invoice.totalAmount],
      );
      for (const line of invoice.lines) {
        const matched = line.proposalLineId ? lineById.get(line.proposalLineId) : undefined;
        const key = matched?.key ?? itemKey(line.name);
        await exec(
          `INSERT INTO supply_q_invoice_lines (id, invoice_id, year, quarter, line_no, item_name, item_key, unit, quantity, unit_price, amount, vat_rate, total_with_vat, unit_price_with_vat, proposal_line_id, promotional)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [uuid(), invoiceId, input.year, input.quarter, line.lineNo, line.name.slice(0, 500), key, line.unit.slice(0, 60), line.quantity,
            line.unitPrice, line.amount, line.vatRate, line.totalWithVat, line.unitPriceWithVat, matched ? matched.id : null, line.promotional ? 1 : 0],
        );
        if (matched && itemKey(line.name) !== matched.key) {
          await exec(
            `INSERT INTO supply_q_aliases (alias_key, item_key, item_name) VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE item_key = VALUES(item_key), item_name = VALUES(item_name)`,
            [itemKey(line.name), matched.key, matched.name.slice(0, 500)],
          );
        }
      }
    }
  });
  return { batchId };
}

export async function setInvoiceLineMatch(lineId: string, proposalLineId: string | null) {
  const [line] = await sql<Record<string, unknown>>(`SELECT * FROM supply_q_invoice_lines WHERE id = ?`, [lineId]);
  if (!line) throw new Error("Không tìm thấy dòng hoá đơn.");
  if (!proposalLineId) {
    await sql(`UPDATE supply_q_invoice_lines SET proposal_line_id = NULL, item_key = ? WHERE id = ?`, [itemKey(String(line.item_name)), lineId]);
    await sql(`DELETE FROM supply_q_aliases WHERE alias_key = ?`, [itemKey(String(line.item_name))]);
    return;
  }
  const [target] = await sql<Record<string, unknown>>(
    `SELECT pl.id, pl.item_key, pl.item_name, p.year, p.quarter FROM supply_q_proposal_lines pl JOIN supply_q_proposals p ON p.id = pl.proposal_id WHERE pl.id = ?`,
    [proposalLineId],
  );
  if (!target) throw new Error("Không tìm thấy mặt hàng đề xuất.");
  if (n(target.year) !== n(line.year) || n(target.quarter) !== n(line.quarter)) throw new Error("Mặt hàng đề xuất thuộc quý khác.");
  await sql(`UPDATE supply_q_invoice_lines SET proposal_line_id = ?, item_key = ? WHERE id = ?`, [target.id, target.item_key, lineId]);
  if (itemKey(String(line.item_name)) !== target.item_key) {
    await sql(
      `INSERT INTO supply_q_aliases (alias_key, item_key, item_name) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE item_key = VALUES(item_key), item_name = VALUES(item_name)`,
      [itemKey(String(line.item_name)), target.item_key, target.item_name],
    );
  }
}

/** Tách một dòng hoá đơn thành hai (vd. 21 khăn = 11 khăn lau bàn + 10 khăn lau tủ điện) để ghép riêng. */
export async function splitInvoiceLine(lineId: string, quantity: number) {
  const newId = uuid();
  await transaction(async (exec) => {
    const [line] = (await exec(`SELECT * FROM supply_q_invoice_lines WHERE id = ? FOR UPDATE`, [lineId])) as Record<string, unknown>[];
    if (!line) throw new Error("Không tìm thấy dòng hoá đơn.");
    const total = n(line.quantity);
    if (!(quantity > 0 && quantity < total)) throw new Error(`Số lượng tách phải lớn hơn 0 và nhỏ hơn ${total}.`);
    const ratio = quantity / total;
    const part = (value: unknown) => Math.round(n(value) * ratio);
    await exec(
      `INSERT INTO supply_q_invoice_lines (id, invoice_id, year, quarter, line_no, item_name, item_key, unit, quantity, unit_price, amount, vat_rate, total_with_vat, unit_price_with_vat, proposal_line_id, promotional)
       SELECT ?, invoice_id, year, quarter, line_no, item_name, ?, unit, ?, unit_price, ?, vat_rate, ?, unit_price_with_vat, NULL, promotional FROM supply_q_invoice_lines WHERE id = ?`,
      [newId, itemKey(String(line.item_name)), quantity, part(line.amount), part(line.total_with_vat), lineId],
    );
    await exec(
      `UPDATE supply_q_invoice_lines SET quantity = quantity - ?, amount = amount - ?, total_with_vat = total_with_vat - ? WHERE id = ?`,
      [quantity, part(line.amount), part(line.total_with_vat), lineId],
    );
  });
  return newId;
}

/**
 * Ghép (một phần) dòng hoá đơn vào mặt hàng đề xuất: lấy đủ cả dòng thì ghép thẳng (và hệ thống nhớ tên),
 * lấy một phần thì tách phần đó ra dòng mới và ghép dòng mới — phần còn lại giữ nguyên chỗ cũ.
 */
export async function assignInvoiceLine(lineId: string, proposalLineId: string, quantity: number) {
  const [line] = await sql<Record<string, unknown>>(`SELECT * FROM supply_q_invoice_lines WHERE id = ?`, [lineId]);
  if (!line) throw new Error("Không tìm thấy dòng hoá đơn.");
  const total = n(line.quantity);
  if (!(quantity > 0) || quantity > total + 1e-9) throw new Error(`Số lượng phải từ 0 đến ${total}.`);
  if (quantity >= total - 1e-9) {
    await setInvoiceLineMatch(lineId, proposalLineId);
    return;
  }
  const [target] = await sql<Record<string, unknown>>(
    `SELECT pl.id, pl.item_key, p.year, p.quarter FROM supply_q_proposal_lines pl JOIN supply_q_proposals p ON p.id = pl.proposal_id WHERE pl.id = ?`,
    [proposalLineId],
  );
  if (!target) throw new Error("Không tìm thấy mặt hàng đề xuất.");
  if (n(target.year) !== n(line.year) || n(target.quarter) !== n(line.quarter)) throw new Error("Mặt hàng đề xuất thuộc quý khác.");
  const newId = await splitInvoiceLine(lineId, quantity);
  await sql(`UPDATE supply_q_invoice_lines SET proposal_line_id = ?, item_key = ? WHERE id = ?`, [target.id, target.item_key, newId]);
}

/** Sửa số lượng / đơn giá (gồm thuế) của dòng hoá đơn đã lưu khi PDF đọc sai. */
export async function updateInvoiceLine(lineId: string, quantity: number, unitPriceWithVat: number) {
  const [line] = await sql<Record<string, unknown>>(`SELECT * FROM supply_q_invoice_lines WHERE id = ?`, [lineId]);
  if (!line) throw new Error("Không tìm thấy dòng hoá đơn.");
  const vat = line.vat_rate === null || line.vat_rate === undefined ? 0 : n(line.vat_rate);
  const totalWithVat = Math.round(quantity * unitPriceWithVat);
  const amount = vat ? Math.round(totalWithVat / (1 + vat)) : totalWithVat;
  const unitPrice = quantity ? Math.round((amount / quantity) * 100) / 100 : 0;
  await sql(
    `UPDATE supply_q_invoice_lines SET quantity = ?, unit_price_with_vat = ?, total_with_vat = ?, amount = ?, unit_price = ? WHERE id = ?`,
    [quantity, unitPriceWithVat, totalWithVat, amount, unitPrice, lineId],
  );
}

export async function deleteBatch(batchId: string) {
  await sql(`DELETE FROM supply_q_invoice_batches WHERE id = ?`, [batchId]);
}

export async function deleteInvoice(invoiceId: string) {
  await sql(`DELETE FROM supply_q_invoices WHERE id = ?`, [invoiceId]);
}

export async function getBatchArchive(batchId: string) {
  const [batch] = await sql<Record<string, unknown>>(`SELECT * FROM supply_q_invoice_batches WHERE id = ?`, [batchId]);
  if (!batch?.archive_file) return null;
  return { bytes: await readArchive(String(batch.archive_file)), name: `hoa-don-Q${batch.quarter}-${batch.year}-${String(batch.id).slice(0, 8)}.zip` };
}

export async function getInvoices(year: number, quarter: number): Promise<{ batches: Batch[]; invoices: Invoice[] }> {
  const batches = await sql<Record<string, unknown>>(
    `SELECT * FROM supply_q_invoice_batches WHERE year = ? AND quarter = ? ORDER BY created_at DESC`,
    [year, quarter],
  );
  const invoices = await sql<Record<string, unknown>>(
    `SELECT * FROM supply_q_invoices WHERE year = ? AND quarter = ? ORDER BY invoice_date, seller_name, invoice_no`,
    [year, quarter],
  );
  const lines = await sql<Record<string, unknown>>(
    `SELECT * FROM supply_q_invoice_lines WHERE year = ? AND quarter = ? ORDER BY line_no`,
    [year, quarter],
  );
  return {
    batches: batches.map((row) => ({
      id: String(row.id),
      year: n(row.year),
      quarter: n(row.quarter),
      fileCount: n(row.file_count),
      archiveBytes: n(row.archive_bytes),
      createdAt: String(row.created_at ?? ""),
      createdByName: String(row.created_by_name ?? ""),
      hasArchive: Boolean(row.archive_file),
    })),
    invoices: invoices.map((row) => ({
      id: String(row.id),
      batchId: String(row.batch_id),
      fileName: String(row.file_name ?? ""),
      sellerName: String(row.seller_name ?? ""),
      sellerTaxCode: String(row.seller_tax_code ?? ""),
      invoiceSerial: String(row.invoice_serial ?? ""),
      invoiceNo: String(row.invoice_no ?? ""),
      invoiceDate: row.invoice_date ? String(row.invoice_date).slice(0, 10) : null,
      totalAmount: n(row.total_amount),
      lines: lines.filter((line) => line.invoice_id === row.id).map((line) => ({
        id: String(line.id),
        invoiceId: String(line.invoice_id),
        lineNo: n(line.line_no),
        name: String(line.item_name),
        key: String(line.item_key),
        unit: String(line.unit ?? ""),
        quantity: n(line.quantity),
        unitPrice: n(line.unit_price),
        amount: n(line.amount),
        vatRate: line.vat_rate === null ? null : n(line.vat_rate),
        totalWithVat: n(line.total_with_vat),
        unitPriceWithVat: n(line.unit_price_with_vat),
        proposalLineId: line.proposal_line_id ? String(line.proposal_line_id) : null,
        promotional: Boolean(n(line.promotional)),
      })),
    })),
  };
}

// ---------- Đối chiếu ----------

export type ItemStatus = "enough" | "short" | "over" | "none" | "not_buy" | "not_approved";
export const isSkipped = (status: ItemStatus | "extra") => status === "not_buy" || status === "not_approved";
export const statusLabels: Record<ItemStatus | "extra", string> = {
  enough: "Đủ",
  short: "Thiếu",
  over: "Vượt",
  none: "Chưa mua",
  not_buy: "Không mua quý này",
  not_approved: "Chưa duyệt",
  extra: "Ngoài đề xuất",
};

export type Reconciliation = {
  rows: {
    line: ProposalLine;
    bought: number;
    spent: number;
    avgPrice: number | null;
    sellers: string[];
    status: ItemStatus;
    departments: { department: string; requested: number; target: number; bought: number; status: ItemStatus }[];
  }[];
  extras: (InvoiceLine & { invoice: Invoice })[];
  departments: { department: string; items: number; target: number; bought: number; short: number; enoughItems: number; estCost: number; spent: number }[];
  totals: { estimated: number; skipped: number; skippedEstimated: number; spent: number; items: number; enough: number; short: number; over: number; none: number; extraSpent: number; invoiceTotal: number };
};

function statusOf(target: number, bought: number): ItemStatus {
  if (bought <= 0) return target > 0 ? "none" : "enough";
  if (bought + 1e-9 < target) return "short";
  if (bought > target + 1e-9) return "over";
  return "enough";
}

export async function reconcile(year: number, quarter: number): Promise<Reconciliation> {
  const [proposals, { invoices }] = await Promise.all([getProposals(year, quarter), getInvoices(year, quarter)]);
  const overrides = await sql<Record<string, unknown>>(
    `SELECT o.* FROM supply_q_dept_overrides o JOIN supply_q_proposal_lines pl ON pl.id = o.proposal_line_id
     JOIN supply_q_proposals p ON p.id = pl.proposal_id WHERE p.year = ? AND p.quarter = ?`,
    [year, quarter],
  );
  const invoiceLines = invoices.flatMap((invoice) => invoice.lines.filter((line) => !line.promotional).map((line) => ({ ...line, invoice })));
  const rows = proposals.flatMap((proposal) => proposal.lines).map((line) => {
    const matched = invoiceLines.filter((item) => item.proposalLineId === line.id);
    const bought = matched.reduce((sum, item) => sum + item.quantity, 0);
    const spent = matched.reduce((sum, item) => sum + item.totalWithVat, 0);
    // Đối chiếu theo số sau duyệt; bộ phận bị duyệt về 0 vẫn hiện (đề nghị > 0) nhưng không tính thiếu.
    const targets = line.allocations.length
      ? line.allocations.filter((item) => item.qty > 0 || item.requested > 0)
      : [{ department: "Chung", qty: line.qtyOrder, requested: line.qtyOrder }];
    const manual = overrides.filter((item) => item.proposal_line_id === line.id);
    const split = manual.length
      ? targets.map((target) => ({ department: target.department, qty: n(manual.find((item) => item.department === target.department)?.qty_bought) }))
      : allocate(bought, targets);
    // Đánh dấu không mua / chưa duyệt mà cũng không có hoá đơn → không tính thiếu. Đã lỡ mua thì đối chiếu bình thường.
    const skipped: ItemStatus | null = line.purchaseStatus !== "buy" && bought <= 0 ? line.purchaseStatus : null;
    return {
      line,
      bought,
      spent,
      avgPrice: bought > 0 ? Math.round(spent / bought) : null,
      sellers: [...new Set(matched.map((item) => item.invoice.sellerName).filter(Boolean))],
      status: skipped ?? statusOf(line.qtyOrder, bought),
      departments: targets.map((target) => {
        const got = split.find((item) => item.department === target.department)?.qty ?? 0;
        return { department: target.department, requested: target.requested, target: target.qty, bought: got, status: skipped ?? statusOf(target.qty, got) };
      }),
    };
  });
  const extras = invoiceLines.filter((item) => !item.proposalLineId);
  const deptMap = new Map<string, Reconciliation["departments"][number]>();
  for (const row of rows) {
    if (isSkipped(row.status)) continue;
    for (const dept of row.departments) {
      if (dept.target <= 0 && dept.bought <= 0) continue; // bộ phận bị duyệt về 0
      const entry = deptMap.get(dept.department) ?? { department: dept.department, items: 0, target: 0, bought: 0, short: 0, enoughItems: 0, estCost: 0, spent: 0 };
      entry.items += 1;
      entry.target += dept.target;
      entry.bought += Math.min(dept.bought, dept.target);
      if (dept.status === "short" || dept.status === "none") entry.short += 1;
      else entry.enoughItems += 1;
      entry.estCost += row.line.unitPrice * dept.target;
      entry.spent += row.avgPrice !== null ? row.avgPrice * dept.bought : 0;
      deptMap.set(dept.department, entry);
    }
  }
  return {
    rows,
    extras,
    departments: [...deptMap.values()].sort((a, b) => b.estCost - a.estCost),
    totals: {
      estimated: rows.filter((row) => !isSkipped(row.status)).reduce((sum, row) => sum + row.line.estCost, 0),
      skipped: rows.filter((row) => isSkipped(row.status)).length,
      skippedEstimated: rows.filter((row) => isSkipped(row.status)).reduce((sum, row) => sum + row.line.estCost, 0),
      spent: invoiceLines.reduce((sum, item) => sum + item.totalWithVat, 0),
      items: rows.length,
      enough: rows.filter((row) => row.status === "enough").length,
      short: rows.filter((row) => row.status === "short").length,
      over: rows.filter((row) => row.status === "over").length,
      none: rows.filter((row) => row.status === "none").length,
      extraSpent: extras.reduce((sum, item) => sum + item.totalWithVat, 0),
      invoiceTotal: invoices.reduce((sum, invoice) => sum + invoice.totalAmount, 0),
    },
  };
}

export async function setDepartmentSplit(proposalLineId: string, split: { department: string; qty: number }[] | null) {
  await sql(`DELETE FROM supply_q_dept_overrides WHERE proposal_line_id = ?`, [proposalLineId]);
  if (!split) return;
  for (const item of split) {
    await sql(`INSERT INTO supply_q_dept_overrides (proposal_line_id, department, qty_bought) VALUES (?, ?, ?)`, [proposalLineId, item.department.slice(0, 40), Math.max(0, item.qty)]);
  }
}

// ---------- So sánh giá ----------

export type PricePoint = { key: string; name: string; date: string; year: number; quarter: number; price: number; quantity: number; seller: string; category: string | null };

export async function pricePoints(): Promise<PricePoint[]> {
  const rows = await sql<Record<string, unknown>>(
    `SELECT il.item_key, il.item_name, il.unit_price_with_vat, il.quantity, il.year, il.quarter, i.invoice_date, i.seller_name,
            (SELECT p.category FROM supply_q_proposal_lines pl JOIN supply_q_proposals p ON p.id = pl.proposal_id WHERE pl.id = il.proposal_line_id) AS category,
            (SELECT pl2.item_name FROM supply_q_proposal_lines pl2 JOIN supply_q_proposals p2 ON p2.id = pl2.proposal_id
              WHERE pl2.item_key = il.item_key ORDER BY p2.year DESC, p2.quarter DESC LIMIT 1) AS display_name,
            (SELECT a.item_name FROM supply_q_aliases a WHERE a.item_key = il.item_key LIMIT 1) AS alias_name
     FROM supply_q_invoice_lines il JOIN supply_q_invoices i ON i.id = il.invoice_id
     WHERE il.promotional = 0 AND il.unit_price_with_vat > 0
     ORDER BY i.invoice_date`,
  );
  return rows.map((row) => ({
    key: String(row.item_key),
    name: String(row.display_name || row.alias_name || row.item_name),
    date: row.invoice_date ? String(row.invoice_date).slice(0, 10) : `${row.year}-${String((n(row.quarter) - 1) * 3 + 1).padStart(2, "0")}-01`,
    year: n(row.year),
    quarter: n(row.quarter),
    price: n(row.unit_price_with_vat),
    quantity: n(row.quantity),
    seller: String(row.seller_name ?? ""),
    category: row.category ? String(row.category) : null,
  }));
}

export async function estimatedPrices(): Promise<{ key: string; year: number; quarter: number; price: number }[]> {
  const rows = await sql<Record<string, unknown>>(
    `SELECT pl.item_key, p.year, p.quarter, pl.unit_price FROM supply_q_proposal_lines pl JOIN supply_q_proposals p ON p.id = pl.proposal_id WHERE pl.unit_price > 0`,
  );
  return rows.map((row) => ({ key: String(row.item_key), year: n(row.year), quarter: n(row.quarter), price: n(row.unit_price) }));
}

export function suggestMatches(names: string[], candidates: MatchCandidate[], aliases: Record<string, string>) {
  const aliasMap = new Map(Object.entries(aliases));
  return names.map((name) => bestMatch(name, candidates, aliasMap));
}

// ---------- Tổng hợp số lượng & tiền theo mặt hàng (quý / năm) ----------

export type ItemSummary = {
  key: string;
  name: string;
  category: SupplyCategory | null;
  unit: string;
  proposedQty: number;
  estimated: number;
  boughtQty: number;
  spent: number;
  avgPrice: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  invoices: number;
  sellers: string[];
  /** Theo quý (chỉ khi xem cả năm): số lượng và tiền đã mua. */
  byQuarter: Record<number, { qty: number; spent: number }>;
};

export async function itemSummary(year: number, quarters: number[]): Promise<ItemSummary[]> {
  const marks = quarters.map(() => "?").join(",");
  const [bought, proposed] = await Promise.all([
    sql<Record<string, unknown>>(
      `SELECT COALESCE(pl.item_key, il.item_key) AS k, pl.item_name AS proposal_name, p.category, pl.unit AS proposal_unit,
              il.item_name, il.unit, il.quarter, il.quantity, il.total_with_vat, il.unit_price_with_vat, il.promotional,
              il.invoice_id, i.seller_name
       FROM supply_q_invoice_lines il
       JOIN supply_q_invoices i ON i.id = il.invoice_id
       LEFT JOIN supply_q_proposal_lines pl ON pl.id = il.proposal_line_id
       LEFT JOIN supply_q_proposals p ON p.id = pl.proposal_id
       WHERE il.year = ? AND il.quarter IN (${marks})`,
      [year, ...quarters],
    ),
    sql<Record<string, unknown>>(
      `SELECT pl.item_key AS k, pl.item_name, pl.unit, p.category, pl.qty_order, pl.est_cost
       FROM supply_q_proposal_lines pl JOIN supply_q_proposals p ON p.id = pl.proposal_id
       WHERE p.year = ? AND p.quarter IN (${marks}) AND pl.purchase_status IS NULL`,
      [year, ...quarters],
    ),
  ]);
  const map = new Map<string, ItemSummary & { invoiceIds: Set<string>; weighted: number; priced: number }>();
  const entry = (key: string, name: string, unit: string, category: unknown) => {
    let item = map.get(key);
    if (!item) {
      item = {
        key, name, unit, category: category ? (String(category) as SupplyCategory) : null,
        proposedQty: 0, estimated: 0, boughtQty: 0, spent: 0, avgPrice: null, minPrice: null, maxPrice: null,
        invoices: 0, sellers: [], byQuarter: {}, invoiceIds: new Set(), weighted: 0, priced: 0,
      };
      map.set(key, item);
    }
    if (!item.category && category) item.category = String(category) as SupplyCategory;
    return item;
  };
  for (const row of proposed) {
    const item = entry(String(row.k), String(row.item_name), String(row.unit ?? ""), row.category);
    item.name = String(row.item_name);
    item.proposedQty += n(row.qty_order);
    item.estimated += n(row.est_cost);
  }
  for (const row of bought) {
    const item = entry(String(row.k), String(row.proposal_name || row.item_name), String(row.proposal_unit || row.unit || ""), row.category);
    const promotional = Number(row.promotional) === 1;
    const qty = n(row.quantity);
    const total = n(row.total_with_vat);
    const quarter = n(row.quarter);
    item.invoiceIds.add(String(row.invoice_id));
    if (row.seller_name && !item.sellers.includes(String(row.seller_name))) item.sellers.push(String(row.seller_name));
    item.spent += total;
    const bucket = (item.byQuarter[quarter] ??= { qty: 0, spent: 0 });
    bucket.spent += total;
    if (promotional) continue; // hàng khuyến mãi: không tính số lượng mua & giá
    item.boughtQty += qty;
    bucket.qty += qty;
    const price = n(row.unit_price_with_vat);
    if (price > 0) {
      item.weighted += price * qty;
      item.priced += qty;
      item.minPrice = item.minPrice === null ? price : Math.min(item.minPrice, price);
      item.maxPrice = item.maxPrice === null ? price : Math.max(item.maxPrice, price);
    }
  }
  return [...map.values()]
    .map(({ invoiceIds, weighted, priced, ...item }) => ({
      ...item,
      invoices: invoiceIds.size,
      avgPrice: priced > 0 ? Math.round(weighted / priced) : null,
    }))
    .sort((a, b) => b.spent - a.spent || b.estimated - a.estimated || a.name.localeCompare(b.name, "vi"));
}

// ---------- Tổng chi phí theo quý / năm ----------

export async function getCostReport(period: CostPeriod) {
  const [invoices, entries] = await Promise.all([
    // Loại hàng: theo mặt hàng đã ghép; mua ngoài đề xuất thì theo đề xuất gần nhất có cùng mặt hàng.
    sql<Record<string, unknown>>(
      `SELECT t.year, t.quarter,
              SUM(CASE WHEN t.category = 'VPP' THEN t.total_with_vat ELSE 0 END) AS vpp,
              SUM(CASE WHEN t.category = 'DCVS' THEN t.total_with_vat ELSE 0 END) AS dcvs,
              SUM(CASE WHEN t.category IS NULL THEN t.total_with_vat ELSE 0 END) AS unclassified
       FROM (
         SELECT il.year, il.quarter, il.total_with_vat, COALESCE(
           (SELECT p.category FROM supply_q_proposal_lines pl JOIN supply_q_proposals p ON p.id = pl.proposal_id WHERE pl.id = il.proposal_line_id),
           (SELECT p2.category FROM supply_q_proposal_lines pl2 JOIN supply_q_proposals p2 ON p2.id = pl2.proposal_id
             WHERE pl2.item_key = il.item_key ORDER BY p2.year DESC, p2.quarter DESC, p2.category LIMIT 1)
         ) AS category
         FROM supply_q_invoice_lines il
         WHERE il.promotional = 0 AND il.year BETWEEN ? AND ?
       ) t GROUP BY t.year, t.quarter`,
      [period.from, period.to],
    ),
    sql<Record<string, unknown>>(`SELECT * FROM supply_q_cost_entries WHERE year BETWEEN ? AND ?`, [period.from, period.to]),
  ]);
  const amount = (value: unknown) => (value === null || value === undefined ? null : n(value));
  return buildCostReport(
    period,
    invoices.map((row) => ({ year: n(row.year), quarter: n(row.quarter), vpp: n(row.vpp), dcvs: n(row.dcvs), unclassified: n(row.unclassified) })),
    entries.map((row) => ({ year: n(row.year), quarter: n(row.quarter), vpp: amount(row.vpp_amount), dcvs: amount(row.dcvs_amount), note: String(row.note ?? "") })),
  );
}

export async function saveCostEntries(entries: CostEntry[], userId: string) {
  await transaction(async (exec) => {
    for (const entry of entries) {
      if (entry.vpp === null && entry.dcvs === null && !entry.note) {
        await exec(`DELETE FROM supply_q_cost_entries WHERE year = ? AND quarter = ?`, [entry.year, entry.quarter]);
        continue;
      }
      await exec(
        `INSERT INTO supply_q_cost_entries (year, quarter, vpp_amount, dcvs_amount, note, updated_by) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE vpp_amount = VALUES(vpp_amount), dcvs_amount = VALUES(dcvs_amount), note = VALUES(note), updated_by = VALUES(updated_by)`,
        [entry.year, entry.quarter, entry.vpp, entry.dcvs, entry.note || null, userId],
      );
    }
  });
}

// ---------- Sửa từng dòng sau khi đã lưu ----------

export type ProposalLineInput = {
  lineNo: number;
  name: string;
  unit: string;
  qtyProposed: number;
  qtyStock: number;
  qtyOrder: number;
  departmentsText: string;
  approvedText: string;
  unitPrice: number;
  approval: string;
  note: string;
  deviationNote: string;
  purchaseStatus: PurchaseStatus;
  skipReason: string;
};

async function recomputeProposalTotal(exec: (statement: string, params?: unknown[]) => Promise<unknown>, proposalId: string) {
  await exec(
    `UPDATE supply_q_proposals SET total_estimated = (SELECT COALESCE(SUM(est_cost), 0) FROM supply_q_proposal_lines WHERE proposal_id = ?) WHERE id = ?`,
    [proposalId, proposalId],
  );
}

/** Thêm (lineId = null) hoặc sửa một dòng đề xuất đã lưu. Liên kết hoá đơn giữ nguyên theo id dòng. */
export async function upsertProposalLine(proposalId: string, lineId: string | null, input: ProposalLineInput) {
  const requested = parseDepartments(input.departmentsText);
  const deviates = requested.length > 0 && Math.abs(sumQty(requested) - input.qtyOrder) > 0.001;
  const typed = parseDepartments(input.approvedText);
  const approved = deviates ? (typed.length ? typed : defaultApproved(requested, input.qtyOrder)) : requested;
  if (input.purchaseStatus === "buy" && deviates && Math.abs(sumQty(approved) - input.qtyOrder) > 0.001) {
    throw new Error(`Số sau duyệt theo bộ phận đang cộng ${sumQty(approved)}, cần bằng số duyệt mua ${input.qtyOrder}.`);
  }
  const key = itemKey(input.name);
  const estCost = Math.round(input.unitPrice * input.qtyOrder);
  return transaction(async (exec) => {
    const [proposal] = (await exec(`SELECT id FROM supply_q_proposals WHERE id = ?`, [proposalId])) as { id: string }[];
    if (!proposal) throw new Error("Không tìm thấy phiếu đề xuất.");
    const id = lineId ?? uuid();
    if (lineId) {
      const [existing] = (await exec(`SELECT id FROM supply_q_proposal_lines WHERE id = ? AND proposal_id = ?`, [lineId, proposalId])) as { id: string }[];
      if (!existing) throw new Error("Không tìm thấy dòng đề xuất.");
      await exec(
        `UPDATE supply_q_proposal_lines SET line_no = ?, item_name = ?, item_key = ?, unit = ?, qty_proposed = ?, qty_stock = ?, qty_order = ?,
           departments_text = ?, approval = ?, unit_price = ?, est_cost = ?, note = ?, deviation_note = ?, purchase_status = ?, skip_reason = ? WHERE id = ?`,
        [input.lineNo, input.name.slice(0, 500), key, input.unit.slice(0, 60), input.qtyProposed, input.qtyStock, input.qtyOrder,
          input.departmentsText.slice(0, 500), input.approval.slice(0, 500), input.unitPrice, estCost, input.note || null,
          deviates ? input.deviationNote.trim().slice(0, 2000) || null : null,
          input.purchaseStatus === "buy" ? null : input.purchaseStatus, input.purchaseStatus === "buy" ? null : input.skipReason.trim().slice(0, 500) || null, lineId],
      );
      // Hoá đơn đã ghép theo dòng này đi theo tên mới (dùng cho so sánh giá).
      await exec(`UPDATE supply_q_invoice_lines SET item_key = ? WHERE proposal_line_id = ?`, [key, lineId]);
      await exec(`DELETE FROM supply_q_proposal_allocations WHERE line_id = ?`, [lineId]);
      await exec(`DELETE FROM supply_q_dept_overrides WHERE proposal_line_id = ?`, [lineId]);
    } else {
      await exec(
        `INSERT INTO supply_q_proposal_lines (id, proposal_id, line_no, item_name, item_key, unit, qty_proposed, qty_stock, qty_order, departments_text, approval, unit_price, est_cost, note, deviation_note, purchase_status, skip_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, proposalId, input.lineNo, input.name.slice(0, 500), key, input.unit.slice(0, 60), input.qtyProposed, input.qtyStock, input.qtyOrder,
          input.departmentsText.slice(0, 500), input.approval.slice(0, 500), input.unitPrice, estCost, input.note || null,
          deviates ? input.deviationNote.trim().slice(0, 2000) || null : null,
          input.purchaseStatus === "buy" ? null : input.purchaseStatus, input.purchaseStatus === "buy" ? null : input.skipReason.trim().slice(0, 500) || null],
      );
    }
    const departments = new Map<string, { qty: number; requested: number }>();
    for (const item of requested) departments.set(item.department.slice(0, 40), { qty: 0, requested: item.qty });
    for (const item of approved) {
      const entry = departments.get(item.department.slice(0, 40)) ?? { qty: 0, requested: 0 };
      entry.qty += item.qty;
      departments.set(item.department.slice(0, 40), entry);
    }
    for (const [department, value] of departments) {
      await exec(`INSERT INTO supply_q_proposal_allocations (line_id, department, qty, qty_requested) VALUES (?, ?, ?, ?)`, [id, department, value.qty, value.requested]);
    }
    await recomputeProposalTotal(exec, proposalId);
    return id;
  });
}

/** Xoá một dòng đề xuất; dòng hoá đơn đã ghép với nó chuyển thành "ngoài đề xuất". */
export async function deleteProposalLine(lineId: string) {
  await transaction(async (exec) => {
    const [line] = (await exec(`SELECT proposal_id FROM supply_q_proposal_lines WHERE id = ?`, [lineId])) as { proposal_id: string }[];
    if (!line) throw new Error("Không tìm thấy dòng đề xuất.");
    const linked = (await exec(`SELECT id, item_name FROM supply_q_invoice_lines WHERE proposal_line_id = ?`, [lineId])) as { id: string; item_name: string }[];
    for (const item of linked) {
      await exec(`UPDATE supply_q_invoice_lines SET proposal_line_id = NULL, item_key = ? WHERE id = ?`, [itemKey(item.item_name), item.id]);
    }
    await exec(`DELETE FROM supply_q_dept_overrides WHERE proposal_line_id = ?`, [lineId]);
    await exec(`DELETE FROM supply_q_proposal_lines WHERE id = ?`, [lineId]);
    await recomputeProposalTotal(exec, line.proposal_id);
  });
}

export type InvoiceLineInput = {
  name: string;
  unit: string;
  quantity: number;
  unitPriceWithVat: number;
  vatRate: number | null;
  promotional: boolean;
  proposalLineId: string | null;
};

/** Thêm hoặc sửa một dòng hàng của hoá đơn đã lưu. */
export async function upsertInvoiceLine(invoiceId: string, lineId: string | null, input: InvoiceLineInput) {
  const [invoice] = await sql<Record<string, unknown>>(`SELECT id, year, quarter FROM supply_q_invoices WHERE id = ?`, [invoiceId]);
  if (!invoice) throw new Error("Không tìm thấy hoá đơn.");
  let key = itemKey(input.name);
  if (input.proposalLineId && !input.promotional) {
    const [target] = await sql<Record<string, unknown>>(
      `SELECT pl.item_key, p.year, p.quarter FROM supply_q_proposal_lines pl JOIN supply_q_proposals p ON p.id = pl.proposal_id WHERE pl.id = ?`,
      [input.proposalLineId],
    );
    if (!target) throw new Error("Không tìm thấy mặt hàng đề xuất.");
    if (n(target.year) !== n(invoice.year) || n(target.quarter) !== n(invoice.quarter)) throw new Error("Mặt hàng đề xuất thuộc quý khác.");
    key = String(target.item_key);
  }
  const price = input.promotional ? 0 : input.unitPriceWithVat;
  const totalWithVat = Math.round(input.quantity * price);
  const vat = input.vatRate ?? 0;
  const amount = vat ? Math.round(totalWithVat / (1 + vat)) : totalWithVat;
  const unitPrice = input.quantity ? Math.round((amount / input.quantity) * 100) / 100 : 0;
  const values = [input.name.slice(0, 500), key, input.unit.slice(0, 60), input.quantity, unitPrice, amount, input.vatRate, totalWithVat, price,
    input.promotional ? null : input.proposalLineId, input.promotional ? 1 : 0];
  if (lineId) {
    const [line] = await sql<Record<string, unknown>>(`SELECT id FROM supply_q_invoice_lines WHERE id = ? AND invoice_id = ?`, [lineId, invoiceId]);
    if (!line) throw new Error("Không tìm thấy dòng hoá đơn.");
    await sql(
      `UPDATE supply_q_invoice_lines SET item_name = ?, item_key = ?, unit = ?, quantity = ?, unit_price = ?, amount = ?, vat_rate = ?, total_with_vat = ?,
         unit_price_with_vat = ?, proposal_line_id = ?, promotional = ? WHERE id = ?`,
      [...values, lineId],
    );
    return lineId;
  }
  const [{ next }] = await sql<{ next: number }>(`SELECT COALESCE(MAX(line_no), 0) + 1 AS next FROM supply_q_invoice_lines WHERE invoice_id = ?`, [invoiceId]);
  const id = uuid();
  await sql(
    `INSERT INTO supply_q_invoice_lines (item_name, item_key, unit, quantity, unit_price, amount, vat_rate, total_with_vat, unit_price_with_vat, proposal_line_id, promotional, id, invoice_id, year, quarter, line_no)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [...values, id, invoiceId, n(invoice.year), n(invoice.quarter), n(next)],
  );
  return id;
}

export async function deleteInvoiceLine(lineId: string) {
  await sql(`DELETE FROM supply_q_invoice_lines WHERE id = ?`, [lineId]);
}

export type InvoiceHeaderInput = {
  sellerName: string;
  sellerTaxCode: string;
  invoiceSerial: string;
  invoiceNo: string;
  invoiceDate: string | null;
  totalAmount: number | null;
};

export async function updateInvoiceHeader(invoiceId: string, input: InvoiceHeaderInput) {
  await sql(
    `UPDATE supply_q_invoices SET seller_name = ?, seller_tax_code = ?, invoice_serial = ?, invoice_no = ?, invoice_date = ?, total_amount = ? WHERE id = ?`,
    [input.sellerName.slice(0, 255) || null, input.sellerTaxCode.slice(0, 20) || null, input.invoiceSerial.slice(0, 20) || null,
      input.invoiceNo.slice(0, 20) || null, input.invoiceDate, input.totalAmount, invoiceId],
  );
}

/** Đổi nhanh tình trạng mua của một dòng đề xuất. */
export async function setPurchaseStatus(lineId: string, status: PurchaseStatus, reason: string) {
  await sql(`UPDATE supply_q_proposal_lines SET purchase_status = ?, skip_reason = ? WHERE id = ?`,
    [status === "buy" ? null : status, status === "buy" ? null : reason.trim().slice(0, 500) || null, lineId]);
}
