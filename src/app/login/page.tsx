import type { Metadata } from "next";
import { LifeOSLogo } from "@/components/logo";
import { APP_NAME } from "@/lib/brand";
import { isGuestModeEnabled } from "@/lib/auth";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };

type LoginPageProps = { searchParams: Promise<{ guest?: string }> };

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const guestEnded = (await searchParams).guest === "ended";
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-8 shadow-lg">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <LifeOSLogo className="size-12" />
          <h1 className="text-xl font-semibold tracking-tight">Log in to {APP_NAME}</h1>
        </div>
        {guestEnded && (
          <p role="status" className="mb-4 text-center text-sm text-muted">
            Your guest session has ended.
          </p>
        )}
        <LoginForm canUseGuest={isGuestModeEnabled()} />
      </div>
    </main>
  );
}
