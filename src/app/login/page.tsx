import type { Metadata } from "next";
import { getServerT } from "@/i18n/server";
import { isGuestModeEnabled } from "@/lib/auth";
import { LoginForm } from "./login-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("login");
  return { title: t("title") };
}

type LoginPageProps = { searchParams: Promise<{ guest?: string }> };

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const { guest } = await searchParams;
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-8 shadow-lg">
        <LoginForm canUseGuest={isGuestModeEnabled()} guestEnded={guest === "ended"} />
      </div>
    </main>
  );
}
