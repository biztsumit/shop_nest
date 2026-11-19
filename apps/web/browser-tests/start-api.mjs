// Starts the browser tests' API (playwright.config.ts runs this as a "web server"):
//   1. creates the database shop_nest_browser_test if it isn't there yet
//   2. applies every migration to it, as a deployment would
//   3. compiles the API into apps/api/.browser-test/ (NOT dist/, which `npm run dev` uses)
//   4. runs it, with the settings from settings.mjs
import { execSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { API_DIR, databaseUrl } from "./settings.mjs";

const url = databaseUrl();
const name = new URL(url).pathname.slice(1);
if (!name.endsWith("_test")) throw new Error(`Refusing to use database "${name}": browser tests need one ending in _test`);

// 1. Connect to the server's default "postgres" database to create ours
const admin = new URL(url);
admin.pathname = "/postgres";
const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
if (exists.rowCount === 0) {
  await client.query(`CREATE DATABASE "${name}"`);
  console.log(`Created database ${name}`);
}
await client.end();

const run = (command) => execSync(command, { cwd: API_DIR, stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });

// 2 and 3
run("npx prisma migrate deploy");
run("npx tsc -p tsconfig.build.json --outDir .browser-test/dist --tsBuildInfoFile .browser-test/build.tsbuildinfo");

// 4. In this same process: Playwright stops it by stopping this script
await import(pathToFileURL(`${API_DIR}.browser-test/dist/main.js`).href);
