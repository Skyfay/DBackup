import type { DataRetentionId } from "@/lib/core/data-retention";
import type { RateLimitConfig } from "@/lib/rate-limit";
import type { ConnectionChoice } from "@/services/adapters/connection-choices";
import type { ConfigBackupSettings } from "@/services/config/config-backup-settings";
import type { NotificationsModel } from "@/services/notifications/notification-settings-service";
import type { CertificateInfo } from "./certificate-service";
import type { DatabaseInfo } from "./database-service";
import type { TaskRunRecord } from "./system-task-service";
import type { IntegritySettings, SystemTaskRow } from "./system-task-settings";
import type { GeneralSettings, PrivacySettings, SignInSettings } from "./system-settings-service";
import type { LoginImageInfo } from "./login-image-service";
import type { PasswordPolicy } from "@/lib/auth/password-policy";
import type { TrashPart } from "@/services/trash/trash-types";

export type { ConfigBackupSettings, CertificateInfo, DatabaseInfo, GeneralSettings, IntegritySettings, PasswordPolicy, PrivacySettings, RateLimitConfig, SignInSettings, SystemTaskRow, TaskRunRecord };

/** A sign-in provider as the Sign-in part names it. */
export interface SettingsProvider {
    name: string;
    adapterId: string;
    enabled: boolean;
}

/** An encryption key the configuration backup can use. */
export interface SettingsKey {
    id: string;
    name: string;
    description: string | null;
    jobCount: number;
}

/** Everything the Settings page shows, read once on the server. */
export interface SettingsModel {
    canManage: boolean;
    /** The viewer is a platform admin, who downloads the database and restores a configuration. */
    isPlatformAdmin: boolean;
    /** A platform admin looks at every tenant at once. */
    allTenants: boolean;
    general: GeneralSettings;
    signIn: SignInSettings & {
        /** DISABLE_EMAIL_LOGIN on the container. */
        emailLoginDisabledByEnv: boolean;
        providers: SettingsProvider[];
        /** Turning the passkey button off would leave nobody a way to sign in. */
        passkeyIsLastWayIn: boolean;
        /** The picture of the login page, kept while the logos show too. */
        loginImage: LoginImageInfo | null;
    };
    /** The rules of every new password. */
    passwords: PasswordPolicy;
    privacy: PrivacySettings;
    retention: {
        values: Record<DataRetentionId, number>;
        counts: Record<DataRetentionId, number>;
    };
    /** Null when the file system could not tell. */
    database: DatabaseInfo | null;
    configBackup: {
        settings: ConfigBackupSettings;
        destinations: ConnectionChoice[];
        keys: SettingsKey[];
        lastRun: TaskRunRecord | null;
        running: boolean;
    };
    rateLimits: RateLimitConfig;
    /** Null when the certificate could not be read at all. */
    certificate: CertificateInfo | null;
    tasks: SystemTaskRow[];
    integrity: IntegritySettings;
    /** Every notification event with where it goes, and the default channels. */
    notifications: NotificationsModel;
    /**
     * Recently deleted of the one tenant, a part of Settings as before tenants. Null with more than
     * one tenant, where it is a part of the tenant settings, and for a viewer who may not read them.
     */
    trash: TrashPart | null;
}
