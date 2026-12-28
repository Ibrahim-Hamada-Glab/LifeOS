import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic, Inter } from "next/font/google";
import type { ReactNode } from "react";
import { Analytics } from "@vercel/analytics/next";
import { FocusProvider } from "@/components/focus/focus-context";
import { resolveFocusStorageScope } from "@/components/focus/focus-state";
import { AppShell } from "@/components/shell/app-shell";
import { ShellProvider } from "@/components/shell/shell-context";
import { TimezoneSync } from "@/components/shell/timezone-sync";
import { OWNER_TENANT } from "@/db/schema";
import { directionOf } from "@/i18n/languages";
import { loadResources } from "@/i18n/load";
import { I18nProvider } from "@/i18n/provider";
import { getServerSettings, getServerT } from "@/i18n/server";
import { isAuthEnabled } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import { findTenantId, runAsTenant } from "@/lib/tenant";
import { withRequestTimeZone } from "@/lib/timezone";
import { GuestEndedError } from "@/services/errors";
import { getTodayFocusMinutes } from "@/services/focus";
import { countUnprocessedInbox } from "@/services/inbox";
import "./globals.css";

// Inter's automatic fallback is a local font with Arabic letters, which would be used before Plex Arabic.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", adjustFontFallback: false });
const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-arabic",
});

// Every page reads the database, so nothing is rendered at build time.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("common");
  return {
    title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
    description: t("appDescription"),
    icons: { icon: "/favicon.svg" },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  return withRequestTimeZone(async (timeZone) => {
    const { tenantId, settings } = await getServerSettings();
    const activeTenantId = await findTenantId();
    let resolvedTenantId: string | null = activeTenantId;
    let initialInboxCount = 0;
    let initialTodayFocusMinutes = 0;
    if (activeTenantId) {
      [initialInboxCount, initialTodayFocusMinutes] = await runAsTenant(activeTenantId, () =>
        Promise.all([countUnprocessedInbox(), getTodayFocusMinutes()]),
      ).catch((error) => {
        if (error instanceof GuestEndedError) {
          resolvedTenantId = null;
          return [0, 0] as const;
        }
        throw error;
      });
    }
    const focusStorageScope = resolveFocusStorageScope(resolvedTenantId, OWNER_TENANT);
    const resources = await loadResources(settings.language);
    return (
      <html
        lang={settings.language}
        dir={directionOf(settings.language)}
        data-theme={settings.theme}
        className={`${inter.variable} ${plexArabic.variable}`}
      >
        <head>
          {/* A sandboxed lesson can still move its own frame. This keeps it from showing another website in LifeOS. */}
          <meta httpEquiv="Content-Security-Policy" content="frame-src 'self'" />
        </head>
        <body>
          <I18nProvider language={settings.language} resources={resources} timeZone={timeZone}>
            <TimezoneSync serverTimeZone={timeZone} />
            <ShellProvider
              initialSettings={settings}
              isGuest={tenantId !== OWNER_TENANT}
              initialInboxCount={initialInboxCount}
            >
              <FocusProvider initialTodayFocusMinutes={initialTodayFocusMinutes} storageScope={focusStorageScope}>
                <AppShell canLogOut={isAuthEnabled()}>{children}</AppShell>
              </FocusProvider>
            </ShellProvider>
          </I18nProvider>
          <Analytics />
        </body>
      </html>
    );
  });
}
