import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic, Inter } from "next/font/google";
import type { ReactNode } from "react";
import { Analytics } from "@vercel/analytics/next";
import { AppShell } from "@/components/shell/app-shell";
import { ShellProvider } from "@/components/shell/shell-context";
import { isAuthEnabled } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import { getSettings } from "@/services/settings";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-arabic",
});

// Every page reads the database, so nothing is rendered at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
  description: "Your notes, tasks, habits, journal and projects.",
  icons: { icon: "/favicon.svg" },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const settings = await getSettings();
  return (
    <html
      lang="en"
      dir={settings.direction}
      data-theme={settings.theme}
      className={`${inter.variable} ${plexArabic.variable}`}
    >
      <body>
        <ShellProvider initialSettings={settings}>
          <AppShell canLogOut={isAuthEnabled()}>{children}</AppShell>
        </ShellProvider>
        <Analytics />
      </body>
    </html>
  );
}
