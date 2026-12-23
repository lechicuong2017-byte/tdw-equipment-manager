import Link from "next/link";
import { AppIcon, type AppIconName } from "@/components/app-icon";
import { NavDropdown } from "@/components/nav-dropdown";

export type SectionTab = {
  key: string;
  label: string;
  href: string;
  icon?: AppIconName;
  count?: number;
  /** Tô đỏ số đếm khi có việc cần xử lý gấp */
  alert?: boolean;
};

/** Thanh tab dùng chung cho các trang thiết bị. Tab nằm trên URL nên tải lại hoặc gửi liên kết vẫn đúng tab. */
export function SectionTabs({ active, label, tabs }: { active: string; label: string; tabs: SectionTab[] }) {
  const current = tabs.find((tab) => tab.key === active);
  const alert = tabs.some((tab) => tab.key !== active && tab.alert && (tab.count ?? 0) > 0);
  return (
    <NavDropdown alert={alert} current={current?.label ?? label} icon={current?.icon}>
    <nav aria-label={label} className="section-tabs">
      {tabs.map((tab) => (
        <Link
          aria-current={tab.key === active ? "page" : undefined}
          className={tab.key === active ? "active" : ""}
          href={tab.href}
          key={tab.key}
          prefetch={false}
          scroll={false}
        >
          {tab.icon ? <AppIcon name={tab.icon} size={18} /> : null}
          <span>{tab.label}</span>
          {tab.count === undefined ? null : (
            <span className={`section-tabs-count ${tab.alert && tab.count > 0 ? "is-alert" : ""}`}>
              {tab.count.toLocaleString("vi-VN")}
            </span>
          )}
        </Link>
      ))}
    </nav>
    </NavDropdown>
  );
}
