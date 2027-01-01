import type * as Db from "@prisma/client";
import type * as Shares from "@/services/sharing/connection-shares";
import type * as Sso from "@/services/sso/sso-connections-service";
import type { Sent } from "./remote-actions";

/** Records of the server as the browser gets them, with their dates as text. */
export type ExcludePatternPreset = Sent<Db.ExcludePatternPreset>;
export type NamingTemplate = Sent<Db.NamingTemplate>;
export type RetentionPolicy = Sent<Db.RetentionPolicy>;
export type SchedulePreset = Sent<Db.SchedulePreset>;
export type ConnectionShareView = Sent<Shares.ConnectionShareView>;
export type ShareTenantUse = Sent<Shares.ShareTenantUse>;
export type SsoConnection = Sent<Sso.SsoConnection>;
