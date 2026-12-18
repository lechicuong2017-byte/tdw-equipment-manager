"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import type { AccessProfile } from "@/lib/types";
import { AppTopbar } from "@/components/app-topbar";
import type { NotificationItem } from "@/components/notification-bell";
import { Sidebar } from "@/components/sidebar";

export function ProtectedShell({
  access,
  notifications,
  moduleLabels,
  children,
}: {
  access: AccessProfile;
  notifications: NotificationItem[];
  moduleLabels: Record<string, string>;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const isModulePicker = pathname === "/modules";
  const topbar = <AppTopbar access={access} moduleLabels={moduleLabels} notifications={notifications} />;

  if (isModulePicker) {
    return <main className="module-picker-main">{topbar}{children}</main>;
  }

  return (
    <div className="app-shell">
      <Sidebar access={access} />
      <main className="app-main">{topbar}{children}</main>
    </div>
  );
}
