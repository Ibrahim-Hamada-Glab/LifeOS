import { migrateDatabase } from "@/db/client";

const remoteOnly = process.argv.includes("--remote-only");

async function main() {
  const { TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: token } = process.env;
  if (remoteOnly && (!url || !token)) {
    if (url || token) {
      throw new Error("Set both TURSO_DATABASE_URL and TURSO_AUTH_TOKEN, or neither");
    }
    console.log("Skipping database setup: no Turso credentials in this build.");
    return;
  }
  await migrateDatabase();
  console.log("Database schema and starter data are up to date.");
}

main().catch((error) => {
  console.error("Database setup failed:", error);
  process.exit(1);
});
