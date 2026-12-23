import { SectionTabs } from "@/components/section-tabs";
import { can } from "@/lib/auth";
import { equipmentReports } from "@/lib/equipment-report-catalog";
import type { AccessProfile } from "@/lib/types";

/** Tab chuyển nhanh giữa các báo cáo thiết bị mà người dùng có quyền xem. */
export function ReportTabs({ access, active }: { access: AccessProfile; active: string }) {
  return (
    <SectionTabs
      active={active}
      label="Loại báo cáo"
      tabs={[
        { key: "all", label: "Tất cả", icon: "dashboard" as const, href: "/reports" },
        ...equipmentReports
          .filter((report) => can(access, report.permission))
          .map((report) => ({
            key: report.slug,
            label: report.tabLabel,
            icon: report.icon,
            href: `/reports/${report.slug}`,
          })),
      ]}
    />
  );
}
