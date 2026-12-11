// Chạy khi máy chủ Node khởi động: kiểm tra lịch sao lưu tự động mỗi 10 phút.
// Cron trên hPanel (/api/jobs/backup) là lớp dự phòng khi ứng dụng đang ngủ.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.BACKUP_SCHEDULER === "off") return;
  const globalState = globalThis as typeof globalThis & { __tdwBackupTimer?: NodeJS.Timeout };
  if (globalState.__tdwBackupTimer) return;
  const tick = async () => {
    try {
      const { runScheduledBackupIfDue } = await import("@/lib/backup");
      const result = await runScheduledBackupIfDue();
      if (result.ran) console.log(`[backup] ${result.manifest.id}: ${result.manifest.status}`);
    } catch (error) {
      console.error("[backup] lỗi lịch sao lưu:", error instanceof Error ? error.message : error);
    }
  };
  globalState.__tdwBackupTimer = setInterval(tick, 10 * 60 * 1000);
  globalState.__tdwBackupTimer.unref?.();
  setTimeout(tick, 60 * 1000).unref?.();
}
