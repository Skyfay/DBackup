import { account } from "./account";
import { backups } from "./backups";
import { connections } from "./connections";
import { jobs } from "./jobs";
import { people } from "./people";
import { platform } from "./platform";
import { settings } from "./settings";
import { sharing } from "./sharing";
import type { Area } from "./types";
import { vault } from "./vault";

/**
 * Who gets into every API route and every Server Action, by area. What someone may do once they
 * are in, like which target a restore takes, is checked by the tests of that feature.
 */
export const MATRIX: Readonly<Record<string, Area>> = { connections, jobs, backups, vault, people, account, sharing, platform, settings };
