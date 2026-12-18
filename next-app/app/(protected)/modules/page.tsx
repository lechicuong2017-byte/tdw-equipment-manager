import Link from "next/link";
import { AppIcon } from "@/components/app-icon";
import { NotificationBell } from "@/components/notification-bell";
import { hasModule, requireAccess } from "@/lib/auth";
import { loadNotifications, notificationModuleLabels } from "@/lib/notifications";
import "@/app/it-costs.css";

export const metadata = { title: "Chọn phân hệ" };
export const dynamic = "force-dynamic";

const notificationModuleByHref: Record<string, string> = {
  "/dashboard": "equipment",
  "/vehicles": "vehicles",
  "/supplies": "supplies",
  "/it-costs": "it_costs",
};

export default async function ModulesPage() {
  const { supabase, access } = await requireAccess();
  const notifications = await loadNotifications(supabase, access);
  const unreadByModule = new Map<string, number>();
  for (const item of notifications) {
    if (!item.read) unreadByModule.set(item.module, (unreadByModule.get(item.module) ?? 0) + 1);
  }
  const modules = [
    { href: "/surveys", icon: "inspection" as const, eyebrow: "LẮNG NGHE & KẾT NỐI", title: "Khảo sát công ty", description: "Tạo câu hỏi, chia sẻ khảo sát với nhân viên và tổng hợp kết quả bằng Excel.", available: hasModule(access, "surveys"), tone: "violet" },
    {
      href: "/dashboard",
      icon: "device" as const,
      eyebrow: "TÀI SẢN",
      title: "Quản lý thiết bị",
      description: "Thiết bị, linh kiện, bảo trì, luân chuyển, phần mềm và báo cáo.",
      available: hasModule(access, "equipment"),
      tone: "blue",
    },
    {
      href: "/vehicles",
      icon: "vehicle" as const,
      eyebrow: "PHƯƠNG TIỆN",
      title: "Quản lý xe",
      description: "Hồ sơ xe, đăng kiểm, bảo dưỡng sửa chữa, nhiên liệu và nhắc hạn.",
      available: hasModule(access, "vehicles"),
      tone: "green",
    },
    {
      href: "/supplies",
      icon: "supplies" as const,
      eyebrow: "HÀNH CHÍNH",
      title: "Văn phòng phẩm & vệ sinh",
      description: "Danh mục hàng hóa, phiếu yêu cầu, mua sắm theo kỳ và báo cáo chi phí.",
      available: hasModule(access, "supplies"),
      tone: "amber",
    },
    { href: "/telecom", icon: "telecom" as const, eyebrow: "DỊCH VỤ", title: "Chi phí viễn thông", description: "Tuyến ống & ICCPs, điện thoại bàn, điện thoại TGĐ. Tổng hợp thanh toán và báo cáo tháng/năm.", available: hasModule(access,"telecom"), tone: "cyan" },
    { href: "/it-costs", icon: "server" as const, eyebrow: "CÔNG NGHỆ THÔNG TIN", title: "Chi phí công nghệ thông tin", description: "Tên miền, hosting, SSL, Internet và máy chủ. Quản lý chứng từ, gia hạn và báo cáo chi phí năm.", available: hasModule(access, "it_costs"), tone: "magenta" },
  ];

  return (
    <section className="module-picker-page">
      <div className="module-picker-toolbar">
        <NotificationBell items={notifications} moduleLabels={notificationModuleLabels} />
      </div>
      <div className="module-picker-heading">
        <p className="eyebrow">TDW MANAGEMENT</p>
        <h1>Chọn phân hệ làm việc</h1>
        <p className="muted">Chỉ các phân hệ bạn được cấp quyền mới xuất hiện tại đây.</p>
      </div>
      <div className="module-picker-grid">
        {modules.map((module) => module.available ? (
          <Link className={`module-picker-card module-picker-${module.tone}`} href={module.href} key={module.href}>
            <span className="module-picker-icon"><AppIcon name={module.icon} size={34} /></span>
            {unreadByModule.get(notificationModuleByHref[module.href] ?? "") ? (
              <span className="module-picker-alert" title="Thông báo chưa đọc">
                {unreadByModule.get(notificationModuleByHref[module.href] ?? "")} thông báo
              </span>
            ) : null}
            <p className="eyebrow">{module.eyebrow}</p>
            <h2>{module.title}</h2>
            <p>{module.description}</p>
            <strong>Mở phân hệ <span aria-hidden="true">→</span></strong>
          </Link>
        ) : null)}
        <Link
          aria-label="Mở cài đặt tài khoản và mật khẩu"
          className="module-picker-card module-picker-cyan"
          href="/account"
        >
          <span className="module-picker-icon"><AppIcon name="settings" size={34} /></span>
          <p className="eyebrow">TÀI KHOẢN CỦA TÔI</p>
          <h2>Cài đặt & mật khẩu</h2>
          <p>Tự đổi mật khẩu hoặc gửi email đặt lại mật khẩu cho tài khoản đang đăng nhập.</p>
          <strong>Mở cài đặt <span aria-hidden="true">→</span></strong>
        </Link>
        {access.roles.includes("admin") ? (
          <Link
            aria-label="Mở quản trị người dùng và quyền phân hệ"
            className="module-picker-card module-picker-violet"
            href="/admin/users"
          >
            <span className="module-picker-icon"><AppIcon name="users" size={34} /></span>
            <p className="eyebrow">QUẢN TRỊ HỆ THỐNG</p>
            <h2>Người dùng và quyền phân hệ</h2>
            <p>Quản lý tài khoản, vai trò, MFA và phạm vi dữ liệu cho từng phân hệ.</p>
            <strong>Mở quản trị <span aria-hidden="true">→</span></strong>
          </Link>
        ) : null}
      </div>
    </section>
  );
}
