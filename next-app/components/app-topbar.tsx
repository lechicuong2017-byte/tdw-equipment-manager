"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NotificationBell, type NotificationItem } from "@/components/notification-bell";
import type { AccessProfile } from "@/lib/types";

const roleLabels: Record<string, string> = { admin: "Quản trị viên", manager: "Quản lý", staff: "Nhân viên", viewer: "Chỉ xem" };

/** Thanh góc trên bên phải, có ở mọi phân hệ: chuông thông báo + tài khoản. */
export function AppTopbar({
  access,
  notifications,
  moduleLabels,
}: {
  access: AccessProfile;
  notifications: NotificationItem[];
  moduleLabels: Record<string, string>;
}) {
  const pathname = usePathname();
  const name = access.full_name || access.email || "Người dùng TDW";
  const initials = name.split(/\s+/).filter(Boolean).slice(-2).map((item) => item[0]?.toUpperCase()).join("") || "TD";
  const role = access.roles.map((item) => roleLabels[item] ?? item).join(", ") || "Người dùng";
  return (
    <div className="app-topbar">
      <NotificationBell items={notifications} moduleLabels={moduleLabels} />
      <Link
        aria-current={pathname.startsWith("/account") ? "page" : undefined}
        aria-label={`Tài khoản của ${name}`}
        className="app-topbar-user"
        href="/account"
        title="Thông tin tài khoản & mật khẩu"
      >
        <span className="app-topbar-avatar">{initials}</span>
        <span className="app-topbar-name">
          <strong>{name}</strong>
          <small>{role}</small>
        </span>
      </Link>
    </div>
  );
}
