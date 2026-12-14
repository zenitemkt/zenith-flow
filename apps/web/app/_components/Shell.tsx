"use client";

import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell, navigationGroups, type AppNotifications, type ThemeMode } from "@zenite-mkt/ui";
import { authClient } from "@/lib/auth-client";

interface ShellProps {
  currentUser: { name: string; role: string; workspace: string; avatarUrl?: string | null; workspaceLogoUrl?: string | null };
  initialTheme?: ThemeMode;
  agencies: { id: string; name: string }[];
  currentAgencyId: string;
  notifications?: AppNotifications;
  children: ReactNode;
}

export function Shell({
  currentUser,
  initialTheme,
  agencies,
  currentAgencyId,
  notifications,
  children,
}: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleSignOut() {
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  }

  async function handleSwitchAgency(agencyId: string) {
    if (agencyId === currentAgencyId) return;
    const response = await fetch("/api/me/agency", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agencyId }),
    });
    if (!response.ok) return;
    // Página atual pode referenciar um recurso que só existe na agência
    // anterior — volta para o início, mesma cautela do sign-out.
    router.push("/");
    router.refresh();
  }

  async function handleClearSystemAlerts(target: { ids: string[] } | { categories?: string[] }) {
    await fetch("/api/system-alerts/clear", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(target),
    });
    router.refresh();
  }

  return (
    <AppShell
      groups={navigationGroups}
      activePath={pathname}
      linkComponent={Link}
      currentUser={currentUser}
      onSignOut={handleSignOut}
      initialTheme={initialTheme}
      agencies={agencies}
      currentAgencyId={currentAgencyId}
      onSwitchAgency={handleSwitchAgency}
      notifications={notifications}
      onClearSystemAlerts={handleClearSystemAlerts}
    >
      {children}
    </AppShell>
  );
}
