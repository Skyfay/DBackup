// Puts the API reference where DBackup serves it for /docs/api. api-docs/openapi.yaml is the only
// one in the repository, which also builds api.dbackup.app. Run by `pnpm dev` and `pnpm build`.

import { copyFileSync } from "node:fs";

const file = (path) => new URL(`../${path}`, import.meta.url);

copyFileSync(file("api-docs/openapi.yaml"), file("public/openapi.yaml"));
