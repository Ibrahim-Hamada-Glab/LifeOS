import { handle, readBody } from "@/lib/api";
import { backupSchema, clearAllData, exportBackup, importBackup } from "./backup";

export const dynamic = "force-dynamic";

export const GET = handle(() => exportBackup());
export const POST = handle(async (request) => {
  importBackup(await readBody(request, backupSchema));
  return { ok: true };
});
export const DELETE = handle(() => {
  clearAllData();
  return { ok: true };
});
