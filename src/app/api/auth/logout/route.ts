import { handle } from "@/lib/api";
import { sessionCookie } from "@/lib/auth";

export const POST = handle(() => new Response(null, { status: 204, headers: { "Set-Cookie": sessionCookie("", 0) } }));
