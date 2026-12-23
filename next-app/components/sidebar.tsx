"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import type { AccessProfile } from "@/lib/types";
import { logout } from "@/app/(protected)/actions";
import { AppIcon, type AppIconName } from "@/components/app-icon";
import { useMenuDisclosure } from "@/components/nav-dropdown";

function can(access: AccessProfile, permission: string) {
  return access.roles.includes("admin") || access.permissions.includes(permission);
}

const adminNavItems = [
  { href: "/admin/users", label: "Người dùng", icon: "users", tone: "cyan" },
  { href: "/admin/settings", label: "Cấu hình", icon: "settings", tone: "amber" },
  { href: "/admin/audit", label: "Nhật ký", icon: "timeline", tone: "violet" },
  { href: "/admin/health", label: "Trạng thái", icon: "health", tone: "green" },
  { href: "/admin/backups", label: "Sao lưu", icon: "archive", tone: "blue" },
] as const;

/** Mục khớp với trang đang mở: ưu tiên đúng section/tab trên URL, sau đó tới đường dẫn dài nhất. */
function activeHref(hrefs: string[], pathname: string, search: URLSearchParams) {
  const view = search.get("section") ?? search.get("tab");
  const isDefaultView = !view || view === "overview" || !pathname.match(/^\/(vehicles|supplies|it-costs)$/);
  const exact = hrefs.find((href) => {
    const [path, query] = href.split("?");
    return Boolean(query) && path === pathname && [...new URLSearchParams(query)].every(([key, value]) => search.get(key) === value);
  });
  if (exact) return exact;
  if (!isDefaultView) return undefined;
  return hrefs
    .filter((href) => !/[?#]/.test(href) && (pathname === href || pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];
}

const equipmentNavItems: ReadonlyArray<{
  href: string;
  icon: AppIconName;
  label: string;
  permission: string;
  tone: string;
}> = [
  { href: "/dashboard", label: "Tổng quan", icon: "dashboard", permission: "overview.view", tone: "cyan" },
  { href: "/assets", label: "Thiết bị", icon: "assets", permission: "assets.view", tone: "blue" },
  { href: "/maintenance", label: "Bảo trì", icon: "maintenance", permission: "maintenance.view", tone: "amber" },
  { href: "/movements", label: "Luân chuyển", icon: "movement", permission: "movement.view", tone: "violet" },
  { href: "/software", label: "Phần mềm", icon: "software", permission: "software.view", tone: "green" },
  { href: "/reports", label: "Báo cáo", icon: "reports", permission: "reports.view", tone: "rose" },
  // "assets.settings" is not granted to non-admin roles, so only admins see this entry.
  { href: "/assets/settings", label: "Cấu hình", icon: "settings", permission: "assets.settings", tone: "amber" },
];

const vehicleNavItems: ReadonlyArray<{
  href: string;
  icon: AppIconName;
  label: string;
  permission: string;
  tone: string;
}> = [
  { href: "/vehicles", label: "Tổng quan xe", icon: "vehicle", permission: "vehicles.view", tone: "cyan" },
  { href: "/vehicles?section=inspections", label: "Đăng kiểm", icon: "inspection", permission: "vehicles.view", tone: "amber" },
  { href: "/vehicles?section=insurance", label: "Bảo hiểm", icon: "insurance", permission: "vehicles.view", tone: "blue" },
  { href: "/vehicles?section=repairs", label: "Bảo dưỡng", icon: "maintenance", permission: "vehicles.view", tone: "violet" },
  { href: "/vehicles?section=fuel", label: "Nhiên liệu", icon: "fuel", permission: "vehicles.view", tone: "green" },
  { href: "/vehicles?section=tolls", label: "Chi phí VETC", icon: "toll", permission: "vehicles.view", tone: "cyan" },
  { href: "/vehicles?section=settings", label: "Cấu hình", icon: "settings", permission: "vehicles.view", tone: "amber" },
  { href: "/vehicles/reports", label: "Báo cáo xe", icon: "reports", permission: "reports.vehicles.export", tone: "rose" },
];

const supplyNavItems: ReadonlyArray<{
  href: string;
  icon: AppIconName;
  label: string;
  permission: string;
  tone: string;
}> = [
  { href: "/supplies", label: "Tổng quan", icon: "dashboard", permission: "supplies.view", tone: "cyan" },
  { href: "/supplies?section=proposals", label: "Đề xuất theo quý", icon: "assets", permission: "supplies.view", tone: "amber" },
  { href: "/supplies?section=purchases", label: "Mua thực tế", icon: "archive", permission: "supplies.view", tone: "green" },
  { href: "/supplies?section=prices", label: "So sánh giá & báo cáo", icon: "reports", permission: "supplies.view", tone: "violet" },
  { href: "/supplies?section=costs", label: "Tổng chi phí quý / năm", icon: "value", permission: "supplies.view", tone: "green" },
];

export function Sidebar({ access }: { access: AccessProfile }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const { open, setOpen, rootRef, toggleRef, closeOnLink } = useMenuDisclosure<HTMLElement>();
  const isAdminArea = pathname.startsWith("/admin");
  const isAccountArea = pathname.startsWith("/account");
  const isVehicleModule = pathname.startsWith("/vehicles");
  const isSupplyModule = pathname.startsWith("/supplies");
  const isTelecomModule = pathname.startsWith("/telecom");
  const isSurveyModule = pathname.startsWith("/surveys");
  const isItModule = pathname.startsWith("/it-costs");
  const itNavItems = [
    { href: "/it-costs", label: "Tổng quan CNTT", icon: "server" as const, permission: "it_costs.view", tone: "rose" },
    { href: "/it-costs?tab=services", label: "Dịch vụ & gia hạn", icon: "timeline" as const, permission: "it_costs.view", tone: "violet" },
    { href: "/it-costs?tab=costs", label: "Chi phí & hóa đơn", icon: "value" as const, permission: "it_costs.view", tone: "blue" },
    { href: "/it-costs?tab=reports", label: "Báo cáo", icon: "reports" as const, permission: "reports.it_costs.export", tone: "rose" },
    { href: "/it-costs?tab=categories", label: "Danh mục", icon: "settings" as const, permission: "it_costs.settings", tone: "amber" },
  ];
  const telecomNavItems = [
    { href: "/telecom/phones", label: "Số điện thoại", icon: "telecom" as const, permission: "telecom.view", tone: "cyan" },
    { href: "/telecom", label: "Chi phí viễn thông", icon: "telecom" as const, permission: "telecom.view", tone: "cyan" },
    { href: "/telecom#telecom-reports", label: "Báo cáo tháng / năm", icon: "reports" as const, permission: "reports.telecom.export", tone: "rose" },
  ];
  const surveyNavItems = [
    { href: "/surveys", label: "Danh sách khảo sát", icon: "inspection" as const, permission: "surveys.view", tone: "violet" },
    { href: "/surveys/new", label: "Tạo khảo sát", icon: "assets" as const, permission: "surveys.manage", tone: "cyan" },
  ];
  const navItems = isItModule ? itNavItems : isSurveyModule ? surveyNavItems : isTelecomModule ? telecomNavItems : isVehicleModule ? vehicleNavItems : isSupplyModule ? supplyNavItems : equipmentNavItems;
  // Trang chủ của phân hệ đang mở; trang tài khoản không thuộc phân hệ nào nên về trang chọn phân hệ.
  const homeHref = isAccountArea ? "/modules" : isAdminArea ? "/admin/users" : isItModule ? "/it-costs" : isSurveyModule ? "/surveys" : isTelecomModule ? "/telecom" : isVehicleModule ? "/vehicles" : isSupplyModule ? "/supplies" : "/dashboard";
  const visibleNavItems = navItems.filter((item) => can(access, item.permission));
  const current = activeHref([...visibleNavItems, ...adminNavItems].map((item) => item.href), pathname, search);
  const initials = (access.full_name || access.email)
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((item) => item[0]?.toUpperCase())
    .join("");

  return (
    <aside className={`sidebar ${open ? "is-open" : ""}`} ref={rootRef}>
      <div className="sidebar-brand">
        <Link
          aria-label={homeHref === "/modules" ? "Về trang chọn phân hệ" : "Về trang chủ phân hệ"}
          className="sidebar-home-link"
          href={homeHref}
          onClick={() => setOpen(false)}
          title={homeHref === "/modules" ? "Về trang chọn phân hệ" : "Về trang chủ phân hệ"}
        >
          <Image
            alt="TDW — Better Service For Life"
            className="sidebar-logo"
            height={49}
            priority
            unoptimized
            src="/tdw-brand-logo.webp"
            width={126}
          />
        </Link>
        <small>{isItModule ? "IT Cost Manager" : isAdminArea ? "System Administration" : isAccountArea ? "Account Settings" : isSurveyModule ? "Survey Manager" : isTelecomModule ? "Telecom Manager" : isVehicleModule ? "Vehicle Manager" : isSupplyModule ? "Supply Manager" : "Equipment Manager"}</small>
      </div>

      {/* Chỉ hiện trên điện thoại; máy tính dùng menu dọc bên trái như cũ */}
      <div className="sidebar-mobile-actions">
        <Link className="sidebar-mobile-switch" href="/modules">
          <AppIcon name="dashboard" size={18} />
          Đổi phân hệ
        </Link>
        <button
          aria-controls="sidebar-panel"
          aria-expanded={open}
          aria-label={open ? "Đóng menu" : "Mở menu"}
          className="sidebar-mobile-toggle"
          onClick={() => setOpen((value) => !value)}
          ref={toggleRef}
          type="button"
        >
          <svg aria-hidden="true" fill="none" height="22" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24" width="22">
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </div>

      <div className="sidebar-panel" id="sidebar-panel" onClick={closeOnLink}>
      <nav aria-label="Điều hướng chính">
        <Link className="module-switch-link" href="/modules">
          <span className="nav-icon nav-icon-rose"><AppIcon name="dashboard" /></span>
          Đổi phân hệ
        </Link>
        {!isAdminArea && !isAccountArea ? (
          <>
            <p className="nav-label">QUẢN LÝ</p>
            {visibleNavItems.map((item) => (
                <Link aria-current={item.href === current ? "page" : undefined} href={item.href} key={item.href}>
                  <span className={`nav-icon nav-icon-${item.tone}`}><AppIcon name={item.icon} /></span>
                  {item.label}
                </Link>
              ))}
          </>
        ) : null}

        {isAccountArea ? (
          <>
            <p className="nav-label">TÀI KHOẢN</p>
            <Link aria-current="page" href="/account"><span className="nav-icon nav-icon-cyan"><AppIcon name="settings" /></span>Tài khoản & mật khẩu</Link>
          </>
        ) : null}

        {isAdminArea && access.roles.includes("admin") ? (
          <>
            <p className="nav-label">HỆ THỐNG</p>
            {adminNavItems.map((item) => (
              <Link aria-current={item.href === current ? "page" : undefined} href={item.href} key={item.href}>
                <span className={`nav-icon nav-icon-${item.tone}`}><AppIcon name={item.icon} /></span>
                {item.label}
              </Link>
            ))}
          </>
        ) : null}
      </nav>

      <div className="sidebar-user">
        <span className="avatar">{initials || "TD"}</span>
        <div>
          <strong>{access.full_name || "Người dùng TDW"}</strong>
          <small>{access.roles.join(", ") || "viewer"}</small>
        </div>
        <Link
          aria-label="Cài đặt tài khoản"
          className="sidebar-account-button"
          href="/account"
          title="Cài đặt tài khoản"
        >
          <AppIcon name="settings" size={18} />
        </Link>
        <form action={logout}>
          <button aria-label="Đăng xuất" title="Đăng xuất" type="submit"><AppIcon name="logout" size={18} /></button>
        </form>
      </div>
      </div>
    </aside>
  );
}
