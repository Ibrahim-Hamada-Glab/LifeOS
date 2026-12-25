import type { TFunction } from "i18next";
import { ApiError } from "@/lib/client-api";
import enErrors from "./en/errors";

export type ErrorCode = keyof typeof enErrors;

const KNOWN_CODES: ReadonlySet<string> = new Set(Object.keys(enErrors));

export function isKnownErrorCode(code: string | undefined): code is ErrorCode {
  return typeof code === "string" && KNOWN_CODES.has(code);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTFunction = TFunction<any, any>;

export function errorText(t: AnyTFunction, cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) {
    if (isKnownErrorCode(cause.code)) {
      return String(t(cause.code as string, { ns: "errors", ...cause.params, defaultValue: cause.message || fallback }));
    }
    return cause.message || fallback;
  }
  return fallback;
}
