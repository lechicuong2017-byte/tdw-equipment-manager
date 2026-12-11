import Link from "next/link";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/app-icon";
import { ConfirmAction } from "@/components/app-modal";
import { PageHeader } from "@/components/page-header";
import { requireAccess } from "@/lib/auth";
import {
  KEEP_BACKUPS,
  backupPartLabels,
  backupRoot,
  backupRunning,
  deployedCommit,
  listBackups,
  nextSlot,
  readSchedule,
  type BackupManifest,
} from "@/lib/backup";
import { removeBackup } from "./actions";
import { AutoRefresh, ScheduleForm, StartBackupForm } from "./backup-forms";

export const metadata = { title: "Sao lưu hệ thống" };
export const dynamic = "force-dynamic";

const dateTime = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const weekdayName = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "long" });

function size(bytes: number) {
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function duration(item: BackupManifest) {
  if (!item.finishedAt) return "";
  const seconds = Math.max(1, Math.round((Date.parse(item.finishedAt) - Date.parse(item.createdAt)) / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)} phút ${seconds % 60} giây` : `${seconds} giây`;
}

const statusView: Record<BackupManifest["status"], { label: string; className: string }> = {
  running: { label: "Đang chạy", className: "bk-status--running" },
  success: { label: "Thành công", className: "bk-status--success" },
  partial: { label: "Thiếu một phần", className: "bk-status--partial" },
  failed: { label: "Thất bại", className: "bk-status--failed" },
};

export default async function BackupsPage() {
  const { access } = await requireAccess();
  if (!access.roles.includes("admin")) redirect("/dashboard");

  const [backups, schedule, running] = await Promise.all([listBackups(), readSchedule(), backupRunning()]);
  const latest = backups.find((item) => item.status !== "running");
  const autoCount = backups.filter((item) => item.kind === "auto").length;
  const manualCount = backups.length - autoCount;
  const totalBytes = backups.reduce((sum, item) => sum + item.files.reduce((total, file) => total + file.bytes, 0), 0);
  const next = nextSlot(schedule);
  const anyRunning = running || backups.some((item) => item.status === "running");
  const commit = deployedCommit();

  return (
    <div className="bk-page">
      <AutoRefresh active={anyRunning} />
      <PageHeader
        eyebrow="HỆ THỐNG"
        title="Sao lưu hệ thống"
        description={`Sao lưu cơ sở dữ liệu, mã nguồn và file đính kèm. Hệ thống giữ ${KEEP_BACKUPS} bản tự động và ${KEEP_BACKUPS} bản thủ công gần nhất, tự xóa các bản cũ hơn.`}
        actions={<Link className="secondary-button" href="/admin/health">Trạng thái hệ thống</Link>}
      />

      <section className="bk-stats">
        <article className="bk-stat">
          <span className="bk-stat-icon tone-green"><AppIcon name="health" size={20} /></span>
          <div>
            <small>Bản gần nhất</small>
            <strong>{latest ? dateTime.format(new Date(latest.createdAt)) : "Chưa có"}</strong>
            {latest ? <span className={`bk-status ${statusView[latest.status].className}`}>{statusView[latest.status].label}</span> : null}
          </div>
        </article>
        <article className="bk-stat">
          <span className="bk-stat-icon tone-blue"><AppIcon name="timeline" size={20} /></span>
          <div>
            <small>Lần tự động tiếp theo</small>
            <strong>{schedule.enabled ? dateTime.format(next) : "Đang tắt"}</strong>
            <span className="bk-stat-note">
              {schedule.enabled
                ? schedule.frequency === "daily" ? "Hằng ngày" : `Hằng tuần, ${weekdayName.format(next)}`
                : "Bật lại trong phần Lịch tự động"}
            </span>
          </div>
        </article>
        <article className="bk-stat">
          <span className="bk-stat-icon tone-amber"><AppIcon name="archive" size={20} /></span>
          <div>
            <small>Đang lưu trữ</small>
            <strong>{size(totalBytes)}</strong>
            <span className="bk-stat-note">Tự động {autoCount}/{KEEP_BACKUPS} · Thủ công {manualCount}/{KEEP_BACKUPS}</span>
            <span className="bk-stat-note bk-path" title={backupRoot()}>{backupRoot()}</span>
          </div>
        </article>
      </section>

      <div className="bk-layout">
        <div className="bk-side">
          <section className="panel bk-card">
            <header>
              <h2>Sao lưu ngay</h2>
              <p>Tạo một bản sao lưu thủ công. Thường mất dưới 1 phút.</p>
            </header>
            <StartBackupForm running={anyRunning} />
          </section>
          <section className="panel bk-card">
            <header>
              <h2>Lịch tự động</h2>
              <p>Chỉ sao lưu các phần được chọn bên dưới, theo lịch đã lưu (bấm “Lưu lịch” sau khi đổi). Nếu lỡ giờ vì máy chủ ngủ, hệ thống chạy bù khi hoạt động lại.</p>
            </header>
            <ScheduleForm schedule={schedule} />
          </section>
        </div>

        <section className="panel bk-card bk-history">
          <header>
            <h2>Các bản sao lưu</h2>
            <p>Bấm vào từng phần để tải về máy. File được nén gzip.</p>
          </header>
          {backups.length ? (
            <ol className="bk-list">
              {backups.map((item, index) => {
                const status = statusView[item.status];
                return (
                  <li className={`bk-item ${item.status === "running" ? "is-running" : ""}`} key={item.id}>
                    <div className="bk-item-head">
                      <div className="bk-item-title">
                        <strong>{dateTime.format(new Date(item.createdAt))}</strong>
                        <span className={`bk-kind ${item.kind === "auto" ? "is-auto" : ""}`}>{item.kind === "auto" ? "Tự động" : "Thủ công"}</span>
                        <span className={`bk-status ${status.className}`}>{status.label}</span>
                        {index === 0 && item.status !== "running" ? <span className="bk-latest">Mới nhất</span> : null}
                      </div>
                      <small>
                        {item.requestedBy ? `${item.requestedBy}` : null}
                        {item.commit ? ` · mã nguồn ${item.commit.slice(0, 7)}` : null}
                        {duration(item) ? ` · ${duration(item)}` : null}
                      </small>
                    </div>
                    <div className="bk-files">
                      {item.files.map((file) => (
                        file.error ? (
                          <div className="bk-file is-error" key={file.file}>
                            <strong>{backupPartLabels[file.part]}</strong>
                            <small>{file.error}</small>
                          </div>
                        ) : (
                          <a className="bk-file" download href={`/api/admin/backups/${item.id}/${file.file}`} key={file.file}>
                            <strong>{backupPartLabels[file.part]}</strong>
                            <small>{size(file.bytes)}{file.detail ? ` · ${file.detail}` : ""}</small>
                            <span className="bk-download">Tải về ↓</span>
                          </a>
                        )
                      ))}
                      {item.status === "running" ? <div className="bk-file is-pending"><strong>Đang xử lý…</strong><small>Trang tự cập nhật</small></div> : null}
                      {item.error ? <div className="bk-file is-error"><strong>Lỗi</strong><small>{item.error}</small></div> : null}
                    </div>
                    {item.status !== "running" ? (
                      <div className="bk-item-actions">
                        <ConfirmAction
                          action={removeBackup}
                          confirmLabel="Xóa bản sao lưu"
                          description={`Xóa vĩnh viễn bản sao lưu lúc ${dateTime.format(new Date(item.createdAt))}? Không thể khôi phục lại.`}
                          fields={{ id: item.id }}
                          title="Xóa bản sao lưu?"
                          triggerClassName="text-button text-danger"
                          triggerLabel="Xóa"
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="bk-empty">Chưa có bản sao lưu nào. Bấm “Sao lưu ngay” để tạo bản đầu tiên.</p>
          )}

          <details className="bk-help">
            <summary>Cách khôi phục khi cần</summary>
            <ul>
              <li><strong>Cơ sở dữ liệu:</strong> hPanel → Databases → phpMyAdmin → chọn CSDL → Import → chọn file <code>database.sql.gz</code>. Dữ liệu hiện tại sẽ bị thay bằng dữ liệu trong bản sao lưu.</li>
              <li><strong>Mã nguồn:</strong> giải nén <code>source-code.tar.gz</code> — đây là đúng phiên bản {commit ? <code>{commit.slice(0, 7)}</code> : "đang chạy"} trên GitHub.</li>
              <li><strong>File đính kèm:</strong> giải nén <code>attachments.tar.gz</code> vào thư mục <code>STORAGE_DIR</code> trên máy chủ (hPanel → File Manager).</li>
              <li>Nên định kỳ tải một bản về máy hoặc Google Drive: bản sao lưu đang nằm cùng máy chủ với ứng dụng.</li>
            </ul>
          </details>
        </section>
      </div>
    </div>
  );
}
