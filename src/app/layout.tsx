import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic, Inter } from "next/font/google";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { ShellProvider } from "@/components/shell/shell-context";
import { APP_NAME } from "@/lib/brand";
import { getSettings } from "@/services/settings";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-arabic",
});

// Every page reads the local database, so nothing is rendered at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
  description: "Your notes, tasks, habits, journal and projects, stored on this computer.",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const settings = getSettings();
  return (
    <html
      lang="en"
      dir={settings.direction}
      data-theme={settings.theme}
      className={`${inter.variable} ${plexArabic.variable}`}
    >
      <body>
        <ShellProvider initialSettings={settings}>
          <AppShell>{children}</AppShell>
        </ShellProvider>
      </body>
    </html>
  );
}
