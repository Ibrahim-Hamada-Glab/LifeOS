import { NextResponse, type NextRequest } from "next/server";
import { isLocalHost } from "@/lib/host";

/**
 * LifeOS has no login, so it only answers requests addressed to this computer. This stops DNS
 * rebinding, where a website points its own domain at 127.0.0.1 to read local data.
 */
export function proxy(request: NextRequest) {
  if (isLocalHost(request.headers.get("host"))) return NextResponse.next();
  return NextResponse.json({ error: "LifeOS only accepts requests from this computer" }, { status: 403 });
}
