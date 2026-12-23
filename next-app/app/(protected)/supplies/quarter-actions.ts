"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { can, hasModule, requireAccess } from "@/lib/auth";
import { parseProposalWorkbook, type ProposalDraft } from "@/lib/supply-quarter/proposal-xlsx";
import {
  assignInvoiceLine,
  setPurchaseStatus,
  deleteInvoiceLine,
  deleteProposalLine,
  updateInvoiceHeader,
  upsertInvoiceLine,
  upsertProposalLine,
  updateInvoiceLine,
  deleteBatch,
  deleteInvoice,
  deleteProposal,
  findExistingInvoices,
  saveCostEntries,
  saveInvoiceBatch,
  saveProposal,
  setDepartmentSplit,
  setInvoiceLineMatch,
  splitInvoiceLine,
  type InvoiceDraft,
} from "@/lib/supply-quarter/service";

type Result<T = undefined> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

async function requirePermission(kind: "import" | "delete") {
  const { access } = await requireAccess();
  if (!hasModule(access, "supplies")) throw new Error("Bạn không có quyền truy cập phân hệ Văn phòng phẩm.");
  const allowed = kind === "import"
    ? can(access, "supplies.import") || can(access, "supplies.manage")
    : can(access, "supplies.delete") || can(access, "supplies.manage");
  if (!allowed) throw new Error(kind === "import" ? "Bạn chưa được cấp quyền nhập dữ liệu VPP." : "Bạn chưa được cấp quyền xoá dữ liệu VPP.");
  return access;
}

function fail(error: unknown): { ok: false; error: string } {
  if (error instanceof z.ZodError) return { ok: false, error: error.issues.map((issue) => issue.message).join("; ") || "Dữ liệu chưa hợp lệ." };
  return { ok: false, error: error instanceof Error ? error.message : "Có lỗi xảy ra, vui lòng thử lại." };
}

const periodSchema = z.object({ year: z.coerce.number().int().min(2020).max(2100), quarter: z.coerce.number().int().min(1).max(4) });

export async function previewProposal(formData: FormData): Promise<Result<ProposalDraft>> {
  try {
    await requirePermission("import");
    const file = formData.get("file");
    if (!(file instanceof File) || !file.size) return { ok: false, error: "Chưa chọn file xlsx." };
    if (file.size > 10 * 1024 * 1024) return { ok: false, error: "File tối đa 10 MB." };
    if (!/\.xlsx$/i.test(file.name)) return { ok: false, error: "Chỉ nhận file .xlsx." };
    const draft = await parseProposalWorkbook(Buffer.from(await file.arrayBuffer()));
    return { ok: true, data: draft };
  } catch (error) {
    return fail(error);
  }
}

const allocationSchema = z.object({ department: z.string().trim().min(1).max(40), qty: z.number().min(0).max(1e7) });
const proposalLineSchema = z.object({
  lineNo: z.number().int().min(0).max(100000),
  name: z.string().trim().min(1).max(500),
  unit: z.string().max(60),
  qtyProposed: z.number().min(0).max(1e8),
  qtyStock: z.number().min(0).max(1e8),
  qtyOrder: z.number().min(0).max(1e8),
  departmentsText: z.string().max(500),
  allocations: z.array(allocationSchema).max(40),
  approved: z.array(allocationSchema).max(40).optional(),
  approvedText: z.string().max(500).optional(),
  deviationNote: z.string().max(2000).optional().default(""),
  purchaseStatus: z.enum(["buy", "not_buy", "not_approved"]).optional().default("buy"),
  skipReason: z.string().max(500).optional().default(""),
  approval: z.string().max(500),
  unitPrice: z.number().min(0).max(1e12),
  estCost: z.number().min(0).max(1e13),
  note: z.string().max(4000),
  warnings: z.array(z.string()).optional(),
});

export async function saveProposalAction(payload: unknown): Promise<Result<{ replaced: boolean }>> {
  try {
    const access = await requirePermission("import");
    const parsed = z.object({
      year: z.number().int().min(2020).max(2100),
      quarter: z.number().int().min(1).max(4),
      category: z.enum(["VPP", "DCVS"]),
      fileName: z.string().max(255),
      draft: z.object({
        docNo: z.string().max(60),
        proposedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
        requester: z.string().max(160),
        checker: z.string().max(160),
        approver: z.string().max(160),
        totalEstimated: z.number().min(0).max(1e14),
        lines: z.array(proposalLineSchema).min(1).max(1000),
      }).passthrough(),
    }).safeParse(payload);
    if (!parsed.success) return { ok: false, error: "Dữ liệu đề xuất không hợp lệ, vui lòng tải lại file." };
    const { year, quarter, category, draft, fileName } = parsed.data;
    const result = await saveProposal({
      year,
      quarter,
      category,
      draft: { ...(draft as unknown as ProposalDraft), totalEstimated: draft.totalEstimated || draft.lines.reduce((sum, line) => sum + line.estCost, 0) },
      sourceFile: fileName,
      userId: access.user_id,
    });
    revalidatePath("/supplies");
    return { ok: true, data: { replaced: result.replaced }, message: result.replaced ? "Đã thay đề xuất cũ của quý này." : "Đã lưu đề xuất." };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteProposalAction(formData: FormData): Promise<{ error?: string; success?: string }> {
  try {
    await requirePermission("delete");
    const id = z.string().uuid().parse(formData.get("id"));
    await deleteProposal(id);
    revalidatePath("/supplies");
    return { success: "Đã xoá đề xuất." };
  } catch (error) {
    return { error: fail(error).error };
  }
}

export async function checkExistingInvoices(keys: { sellerTaxCode: string; invoiceSerial: string; invoiceNo: string }[]) {
  try {
    await requirePermission("import");
    return { ok: true as const, data: await findExistingInvoices(keys.slice(0, 50)) };
  } catch (error) {
    return fail(error);
  }
}

const invoiceLineSchema = z.object({
  lineNo: z.number().int().min(0).max(10000),
  name: z.string().trim().min(1).max(500),
  unit: z.string().max(60),
  quantity: z.number().min(0).max(1e8),
  unitPrice: z.number().min(0).max(1e12),
  amount: z.number().min(0).max(1e13),
  vatRate: z.number().min(0).max(1).nullable(),
  totalWithVat: z.number().min(0).max(1e13),
  unitPriceWithVat: z.number().min(0).max(1e12),
  promotional: z.boolean(),
  proposalLineId: z.string().uuid().nullable(),
});
const invoiceSchema = z.object({
  fileName: z.string().max(255),
  sellerName: z.string().max(255),
  sellerTaxCode: z.string().max(20),
  invoiceSerial: z.string().max(20),
  invoiceNo: z.string().max(20),
  invoiceDate: z.string().max(10),
  totalBeforeVat: z.number().nullable(),
  vatAmount: z.number().nullable(),
  totalAmount: z.number().nullable(),
  lines: z.array(invoiceLineSchema).max(500),
});

export async function saveInvoicesAction(formData: FormData): Promise<Result<{ batchId: string }>> {
  try {
    const access = await requirePermission("import");
    const period = periodSchema.parse({ year: formData.get("year"), quarter: formData.get("quarter") });
    const invoices = z.array(invoiceSchema).min(1).max(10).parse(JSON.parse(String(formData.get("payload") || "[]"))) as InvoiceDraft[];
    const files = formData.getAll("files").filter((file): file is File => file instanceof File && file.size > 0);
    if (files.length > 10) return { ok: false, error: "Tối đa 10 file mỗi lần." };
    for (const file of files) {
      if (file.size > 15 * 1024 * 1024) return { ok: false, error: `File ${file.name} lớn hơn 15 MB.` };
      if (!/\.pdf$/i.test(file.name)) return { ok: false, error: `File ${file.name} không phải PDF.` };
    }
    const keys = invoices.map((invoice) => ({ sellerTaxCode: invoice.sellerTaxCode, invoiceSerial: invoice.invoiceSerial, invoiceNo: invoice.invoiceNo }));
    const existing = await findExistingInvoices(keys);
    if (existing.length) {
      return { ok: false, error: `Hoá đơn đã được ghi nhận trước đó (${existing.map((item) => `${item.key.split("|").slice(1).join(" #")} – ${item.period}`).join(", ")}). Bỏ hoá đơn đó ra rồi lưu lại.` };
    }
    const result = await saveInvoiceBatch({
      year: period.year,
      quarter: period.quarter,
      invoices,
      files: await Promise.all(files.map(async (file) => ({ name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }))),
      userId: access.user_id,
      userName: access.full_name || access.email || "",
    });
    revalidatePath("/supplies");
    return { ok: true, data: result, message: `Đã ghi nhận ${invoices.length} hoá đơn.` };
  } catch (error) {
    return fail(error);
  }
}

export async function setLineMatchAction(lineId: string, proposalLineId: string | null): Promise<Result> {
  try {
    await requirePermission("import");
    await setInvoiceLineMatch(z.string().uuid().parse(lineId), proposalLineId ? z.string().uuid().parse(proposalLineId) : null);
    revalidatePath("/supplies");
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function setDepartmentSplitAction(proposalLineId: string, split: { department: string; qty: number }[] | null): Promise<Result> {
  try {
    await requirePermission("import");
    const parsed = split ? z.array(allocationSchema).max(40).parse(split) : null;
    await setDepartmentSplit(z.string().uuid().parse(proposalLineId), parsed);
    revalidatePath("/supplies");
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteBatchAction(formData: FormData): Promise<{ error?: string; success?: string }> {
  try {
    await requirePermission("delete");
    await deleteBatch(z.string().uuid().parse(formData.get("id")));
    revalidatePath("/supplies");
    return { success: "Đã xoá lượt nhập hoá đơn." };
  } catch (error) {
    return { error: fail(error).error };
  }
}

export async function deleteInvoiceAction(formData: FormData): Promise<{ error?: string; success?: string }> {
  try {
    await requirePermission("delete");
    await deleteInvoice(z.string().uuid().parse(formData.get("id")));
    revalidatePath("/supplies");
    return { success: "Đã xoá hoá đơn." };
  } catch (error) {
    return { error: fail(error).error };
  }
}

export async function splitLineAction(lineId: string, quantity: number): Promise<Result> {
  try {
    await requirePermission("import");
    await splitInvoiceLine(z.string().uuid().parse(lineId), z.number().positive().max(1e8).parse(quantity));
    revalidatePath("/supplies");
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function assignLineAction(lineId: string, proposalLineId: string, quantity: number): Promise<Result> {
  try {
    await requirePermission("import");
    await assignInvoiceLine(z.string().uuid().parse(lineId), z.string().uuid().parse(proposalLineId), z.number().positive().max(1e8).parse(quantity));
    revalidatePath("/supplies");
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function updateLineAction(lineId: string, quantity: number, unitPriceWithVat: number): Promise<Result> {
  try {
    await requirePermission("import");
    await updateInvoiceLine(
      z.string().uuid().parse(lineId),
      z.number().positive().max(1e8).parse(quantity),
      z.number().min(0).max(1e12).parse(unitPriceWithVat),
    );
    revalidatePath("/supplies");
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

const proposalLineInput = z.object({
  lineNo: z.coerce.number().int().min(0).max(100000),
  name: z.string().trim().min(1, "Nhập tên hàng").max(500),
  unit: z.string().trim().max(60),
  qtyProposed: z.coerce.number().min(0).max(1e8),
  qtyStock: z.coerce.number().min(0).max(1e8),
  qtyOrder: z.coerce.number().min(0).max(1e8),
  departmentsText: z.string().max(500),
  approvedText: z.string().max(500),
  unitPrice: z.coerce.number().min(0).max(1e12),
  approval: z.string().max(500),
  note: z.string().max(4000),
  deviationNote: z.string().max(2000),
  purchaseStatus: z.enum(["buy", "not_buy", "not_approved"]).default("buy"),
  skipReason: z.string().max(500).default(""),
});

export async function saveProposalLineAction(proposalId: string, lineId: string | null, input: unknown): Promise<Result> {
  try {
    await requirePermission("import");
    await upsertProposalLine(z.string().uuid().parse(proposalId), lineId ? z.string().uuid().parse(lineId) : null, proposalLineInput.parse(input));
    revalidatePath("/supplies");
    return { ok: true, message: lineId ? "Đã cập nhật dòng đề xuất." : "Đã thêm dòng đề xuất." };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteProposalLineAction(lineId: string): Promise<Result> {
  try {
    await requirePermission("delete");
    await deleteProposalLine(z.string().uuid().parse(lineId));
    revalidatePath("/supplies");
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

const invoiceLineInput = z.object({
  name: z.string().trim().min(1, "Nhập tên hàng").max(500),
  unit: z.string().trim().max(60),
  quantity: z.coerce.number().positive("Số lượng phải lớn hơn 0").max(1e8),
  unitPriceWithVat: z.coerce.number().min(0).max(1e12),
  vatRate: z.number().min(0).max(1).nullable(),
  promotional: z.boolean(),
  proposalLineId: z.string().uuid().nullable(),
});

export async function saveInvoiceLineAction(invoiceId: string, lineId: string | null, input: unknown): Promise<Result> {
  try {
    await requirePermission("import");
    await upsertInvoiceLine(z.string().uuid().parse(invoiceId), lineId ? z.string().uuid().parse(lineId) : null, invoiceLineInput.parse(input));
    revalidatePath("/supplies");
    return { ok: true, message: lineId ? "Đã cập nhật dòng hoá đơn." : "Đã thêm dòng hoá đơn." };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteInvoiceLineAction(lineId: string): Promise<Result> {
  try {
    await requirePermission("delete");
    await deleteInvoiceLine(z.string().uuid().parse(lineId));
    revalidatePath("/supplies");
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

const invoiceHeaderInput = z.object({
  sellerName: z.string().trim().max(255),
  sellerTaxCode: z.string().trim().max(20),
  invoiceSerial: z.string().trim().max(20),
  invoiceNo: z.string().trim().max(20),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  totalAmount: z.number().min(0).max(1e13).nullable(),
});

export async function saveInvoiceHeaderAction(invoiceId: string, input: unknown): Promise<Result> {
  try {
    await requirePermission("import");
    await updateInvoiceHeader(z.string().uuid().parse(invoiceId), invoiceHeaderInput.parse(input));
    revalidatePath("/supplies");
    return { ok: true, message: "Đã cập nhật hoá đơn." };
  } catch (error) {
    return fail(error);
  }
}

export async function setPurchaseStatusAction(lineId: string, status: string, reason: string): Promise<Result> {
  try {
    await requirePermission("import");
    await setPurchaseStatus(z.string().uuid().parse(lineId), z.enum(["buy", "not_buy", "not_approved"]).parse(status), z.string().max(500).parse(reason ?? ""));
    revalidatePath("/supplies");
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

const costEntryInput = periodSchema.extend({
  vpp: z.number().int().min(0).max(1e12).nullable(),
  dcvs: z.number().int().min(0).max(1e12).nullable(),
  note: z.string().trim().max(500),
});

/** Lưu ghi chú và số tiền nhập tay cho báo cáo tổng chi phí. */
export async function saveCostEntriesAction(input: unknown): Promise<Result> {
  try {
    const access = await requirePermission("import");
    await saveCostEntries(z.array(costEntryInput).min(1).max(40).parse(input), access.user_id);
    revalidatePath("/supplies");
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}
