"use server";

import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/auth";
import { loadNotifications, markNotificationsRead } from "@/lib/notifications";

export async function markNotificationRead(keys: string[]) {
  const { access } = await requireAccess();
  if (!Array.isArray(keys)) return;
  await markNotificationsRead(access.user_id, keys.map(String));
  revalidatePath("/", "layout");
}

/** Đánh dấu đã đọc toàn bộ thông báo hiện có (tính lại phía máy chủ, không tin danh sách từ trình duyệt). */
export async function markAllNotificationsRead() {
  const { supabase, access } = await requireAccess();
  const items = await loadNotifications(supabase, access);
  await markNotificationsRead(access.user_id, items.filter((item) => !item.read).map((item) => item.key));
  revalidatePath("/", "layout");
}
