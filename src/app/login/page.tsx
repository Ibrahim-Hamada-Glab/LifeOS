import type { Metadata } from "next";
import { LifeOSMark } from "@/components/logo";
import { getServerT } from "@/i18n/server";
import { isGuestModeEnabled } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import { LanguageSwitch } from "./language-switch";
import { LoginForm } from "./login-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("login");
  return { title: t("title") };
}

type LoginPageProps = { searchParams: Promise<{ guest?: string }> };

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const [params, t] = await Promise.all([searchParams, getServerT("login")]);
  const guestEnded = params.guest === "ended";
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-8 shadow-lg">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <LifeOSMark className="h-14 text-accent" />
          <h1 className="text-xl font-semibold tracking-tight">{t("heading", { app: APP_NAME })}</h1>
        </div>
        {guestEnded && (
          <p role="status" className="mb-4 text-center text-sm text-muted">
            {t("guestEnded")}
          </p>
        )}
        <LoginForm canUseGuest={isGuestModeEnabled()} />
        <LanguageSwitch />
      </div>
    </main>
  );
}
