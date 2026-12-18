import net from "node:net";
import fs from "node:fs";
import pg from "pg";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local", quiet: true });
net.setDefaultAutoSelectFamilyAttemptTimeout(2000);

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
for (const f of ["db/schema.sql", "db/seed.sql"]) {
  await client.query(fs.readFileSync(f, "utf8"));
  console.log("applied", f);
}
await client.end();
