"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAccess } from "@/lib/auth";
import {
  backupRunning,
  deleteBackup,
  runBackup,
  saveSchedule,
  type BackupPart,
} from "@/lib/backup";

type Result = { error?: string; success?: string };
const partSchema = z.enum(["database", "source", "files"]);

async function requireAdmin() {
  const { access } = await requireAccess();
  if (!access.roles.includes("admin")) throw new Error("Chỉ quản trị viên được quản lý sao lưu.");
  return access;
}

export async function startBackup(_prev: Result, formData: FormData): Promise<Result> {
  let access;
  try {
    access = await requireAdmin();
  } catch (error) {
    return { error: (error as Error).message };
  }
  const parts = formData.getAll("parts").map(String).filter((item) => partSchema.safeParse(item).success) as BackupPart[];
  if (!parts.length) return { error: "Chọn ít nhất một phần cần sao lưu." };
  if (await backupRunning()) return { error: "Đang có một bản sao lưu chạy, vui lòng đợi." };
  // Chạy nền để không bị giới hạn thời gian của yêu cầu; trang tự làm mới để theo dõi.
  void runBackup({ kind: "manual", parts, requestedBy: access.full_name || access.email || "Quản trị viên" })
    .catch((error) => console.error("[backup] thủ công lỗi:", error))
    .finally(() => revalidatePath("/admin/backups"));
  await new Promise((resolve) => setTimeout(resolve, 400));
  revalidatePath("/admin/backups");
  return { success: "Đã bắt đầu sao lưu. Trang sẽ tự cập nhật khi xong." };
}

export async function updateSchedule(_prev: Result, formData: FormData): Promise<Result> {
  try {
    await requireAdmin();
  } catch (error) {
    return { error: (error as Error).message };
  }
  const parsed = z.object({
    enabled: z.enum(["on"]).optional(),
    frequency: z.enum(["daily", "weekly"]),
    hour: z.coerce.number().int().min(0).max(23),
    weekday: z.coerce.number().int().min(0).max(6),
  }).safeParse({
    enabled: formData.get("enabled") ?? undefined,
    frequency: formData.get("frequency"),
    hour: formData.get("hour"),
    weekday: formData.get("weekday") ?? 0,
  });
  if (!parsed.success) return { error: "Lịch sao lưu không hợp lệ." };
  const parts = formData.getAll("parts").map(String).filter((item) => partSchema.safeParse(item).success) as BackupPart[];
  if (!parts.length) return { error: "Chọn ít nhất một phần cần sao lưu tự động." };
  await saveSchedule({
    enabled: parsed.data.enabled === "on",
    frequency: parsed.data.frequency,
    hour: parsed.data.hour,
    weekday: parsed.data.weekday,
    parts,
  });
  revalidatePath("/admin/backups");
  return { success: "Đã lưu lịch sao lưu tự động." };
}

export async function removeBackup(formData: FormData): Promise<Result> {
  try {
    await requireAdmin();
    await deleteBackup(String(formData.get("id") || ""));
  } catch (error) {
    return { error: (error as Error).message };
  }
  revalidatePath("/admin/backups");
  return { success: "Đã xóa bản sao lưu." };
}
