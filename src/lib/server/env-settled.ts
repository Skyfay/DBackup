/**
 * Imported first by `src/server/app.ts`, since modules like the auth config read `process.env` while
 * they load, long before `startServer` validates it.
 */
import { settleEnvironment } from "./env-validation";

settleEnvironment();
