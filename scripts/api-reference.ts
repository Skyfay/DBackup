/** Writes `api-docs/openapi.yaml` from the routes of the server, run by `pnpm api:reference`. */

import { writeFileSync } from "node:fs";
import path from "node:path";

import { referenceFile } from "../src/server/reference/file";

async function main(): Promise<void> {
    const file = path.resolve(__dirname, "../api-docs/openapi.yaml");
    writeFileSync(file, await referenceFile());
    console.log(`Wrote ${file}`);
    // The modules of the server keep timers open.
    process.exit(0);
}

main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
});
