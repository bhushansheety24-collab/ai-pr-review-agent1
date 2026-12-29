// Opens a browser to sign in to Puter, then saves the token in .env.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { getAuthToken } from "@heyputer/puter.js/src/init.cjs";

const token = await getAuthToken();
const old = existsSync(".env") ? readFileSync(".env", "utf8") : "";
const kept = old.split(/\r?\n/).filter((l) => l && !l.startsWith("PUTER_AUTH_TOKEN="));
writeFileSync(".env", [...kept, `PUTER_AUTH_TOKEN=${token}`, ""].join("\n"));
console.log("Saved PUTER_AUTH_TOKEN to .env");
process.exit(0);
