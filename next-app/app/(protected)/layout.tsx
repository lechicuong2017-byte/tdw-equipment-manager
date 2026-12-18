import { Suspense } from "react";
import {
  ActionToastProvider,
  ActionUrlToast,
} from "@/components/action-toast";
import { ProtectedShell } from "@/components/protected-shell";
import { requireAccess } from "@/lib/auth";
import { loadNotifications, notificationModuleLabels } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { supabase, access } = await requireAccess();
  const notifications = await loadNotifications(supabase, access).catch(() => []);

  return (
    <ActionToastProvider>
      <Suspense fallback={null}>
        <ActionUrlToast />
      </Suspense>
      <ProtectedShell access={access} moduleLabels={notificationModuleLabels} notifications={notifications}>{children}</ProtectedShell>
    </ActionToastProvider>
  );
}
