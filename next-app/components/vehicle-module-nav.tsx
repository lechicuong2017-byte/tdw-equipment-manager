import Link from "next/link";
import { AppIcon, type AppIconName } from "@/components/app-icon";
import { NavDropdown } from "@/components/nav-dropdown";

type VehicleNavSection = "overview" | "fleet" | "inspections" | "insurance" | "repairs" | "fuel" | "tolls" | "settings" | "reports";

const items: { key: VehicleNavSection; label: string; icon: AppIconName; href: string }[] = [
  { key: "overview", label: "Tổng quan", icon: "dashboard", href: "/vehicles" },
  { key: "fleet", label: "Hồ sơ xe", icon: "vehicle", href: "/vehicles?section=fleet" },
  { key: "inspections", label: "Đăng kiểm", icon: "inspection", href: "/vehicles?section=inspections" },
  { key: "insurance", label: "Bảo hiểm", icon: "insurance", href: "/vehicles?section=insurance" },
  { key: "repairs", label: "Bảo dưỡng", icon: "maintenance", href: "/vehicles?section=repairs" },
  { key: "fuel", label: "Nhiên liệu", icon: "fuel", href: "/vehicles?section=fuel" },
  { key: "tolls", label: "VETC", icon: "toll", href: "/vehicles?section=tolls" },
  { key: "settings", label: "Cấu hình", icon: "settings", href: "/vehicles?section=settings" },
  { key: "reports", label: "Báo cáo xe", icon: "reports", href: "/vehicles/reports" },
];

export function VehicleModuleNav({ active }: { active: VehicleNavSection }) {
  const current = items.find((item) => item.key === active);
  return (
    <NavDropdown current={current?.label ?? "Quản lý xe"} icon={current?.icon}>
    <nav className="vehicle-tabs" aria-label="Mục quản lý xe">
      {items.map((item) => <Link aria-current={active === item.key ? "page" : undefined} className={active === item.key ? "active" : ""} href={item.href} key={item.key}><span className="vehicle-tab-icon"><AppIcon name={item.icon} size={18} /></span><span>{item.label}</span></Link>)}
    </nav>
    </NavDropdown>
  );
}
