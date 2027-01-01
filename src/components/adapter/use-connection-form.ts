"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import type { AdapterDefinition } from "@/lib/adapters/definitions";
import type { StorageRole } from "@/lib/core/storage-roles";
import type { CredentialProfileSummary } from "@/components/settings/credential-profile-dialog";
import type { AdapterConfig } from "./types";
import { buildConnectionFormSchema, type ConnectionFormValues } from "./connection-form-schema";
import { defaultConfig, fillMissingSwitches, fillRequiredText, initialRole, parseObject } from "./connection-form-defaults";
import { sqliteConfigToSave, sqliteFormConfig } from "./sqlite-file-config";
import { serverFreeDefaults, useMayReachServer } from "./host-local-access";
import { sshEndpointOf } from "@/lib/transport/ssh-endpoint";
import { HEALTH_INTERVAL_KEY, healthIntervalOf } from "@/lib/core/health-pacing";

export type ConnectionTestState =
    | { status: "idle" }
    | { status: "running" }
    | { status: "passed"; version?: string; hostKey?: TestedHostKey; endpoint?: string }
    | { status: "failed"; message: string; hostKeyMismatch?: HostKeyMismatchSeen };

/** The host key of the SSH server a passing test saw, which a save pins, see `ssh-host-key.tsx`. */
export interface TestedHostKey {
    type: string;
    key: string;
    fingerprint: string;
}

/** The fingerprints of a test that met another host key than the pinned one. */
export interface HostKeyMismatchSeen {
    expected: string;
    presented: string | null;
}

/** Switches a connection keeps in its metadata instead of its config, stored the way the API expects them. */
export interface ConnectionMetadata {
    healthNotificationsDisabled: boolean;
    /** Databases only. */
    isRestoreExcluded: boolean;
    /** Backup destinations only. */
    skipVerification: boolean;
    /** Backup destinations only, connected now and then, see `lib/core/air-gap.ts`. */
    airGapped: boolean;
    /** Minutes between the health checks while it answers, null for the setting under General. */
    healthCheckIntervalMinutes: number | null;
}

/** What every part of the form gets to work with, whatever it shows. */
export interface ConnectionSectionProps {
    adapter: AdapterDefinition;
    /** The saved connection being edited, none while one is added. */
    configId?: string;
    primaryCredentialId: string | null;
    onPrimaryChange: (id: string | null) => void;
    sshCredentialId: string | null;
    onSshChange: (id: string | null) => void;
    metadata: ConnectionMetadata;
    onMetadataChange: (metadata: ConnectionMetadata) => void;
    storageRole: StorageRole;
    onStorageRoleChange: (role: StorageRole) => void;
    /** The page decides the role, like the setup, which only adds a destination, so the form does not ask. */
    storageRoleLocked: boolean;
    /** Whether the picked OAuth app holds a token for its cloud drive. */
    authorized: boolean;
    onPrimaryProfile: (profile: CredentialProfileSummary | null) => void;
    /** Goes up after an authorization, so the login field loads its profile again. */
    credentialRefreshKey: number;
    onAuthorized: () => void;
}

interface TestResponse {
    success: boolean;
    message?: string;
    version?: string;
    hostKey?: TestedHostKey;
    hostKeyMismatch?: HostKeyMismatchSeen;
}

/** The connection as saved, for a page that goes on with it, like the setup. */
export interface SavedConnection {
    id: string;
    name: string;
    adapterId: string;
}

interface Options {
    adapter: AdapterDefinition;
    initialData?: AdapterConfig;
    /** The role a new storage connection starts in, from the page it is added on. */
    defaultRole?: StorageRole;
    /** Keeps a new storage connection in `defaultRole`. */
    lockRole?: boolean;
    /** Gets the saved connection, or nothing when the response did not name it. */
    onSaved: (saved?: SavedConnection) => void;
}

/**
 * The state behind the connection form: values, profiles, the connection test and saving.
 *
 * A database is tested before it is created, and a failed test asks whether to save anyway.
 */
export function useConnectionForm({ adapter, initialData, defaultRole, lockRole = false, onSaved }: Options) {
    const schema = useMemo(() => buildConnectionFormSchema(adapter), [adapter]);
    // A new connection opens on a mode the viewer may save, see `host-local.ts`.
    const mayReachServer = useMayReachServer();
    const fresh = () => (mayReachServer ? defaultConfig(adapter) : serverFreeDefaults(adapter.id, defaultConfig(adapter)));
    const savedConfig = useMemo(() => parseObject(initialData?.config), [initialData?.config]);
    const startConfig = () => {
        const config = fillRequiredText(adapter, initialData ? fillMissingSwitches(adapter, parseObject(initialData.config)) : fresh());
        return adapter.id === "sqlite" ? sqliteFormConfig(config) : config;
    };
    /** The config as it is tested and saved. SQLite edits its files in a form of their own. */
    const configOf = (values: ConnectionFormValues) => (adapter.id === "sqlite" ? sqliteConfigToSave(values.config, savedConfig) : values.config);
    const form = useForm<ConnectionFormValues>({
        resolver: zodResolver(schema) as unknown as Resolver<ConnectionFormValues>,
        defaultValues: {
            name: initialData?.name ?? "",
            adapterId: adapter.id,
            config: startConfig(),
        },
        // The form moves to the part with the error itself. Focusing a field in a hidden part fails.
        shouldFocusError: false,
    });

    const storedMetadata = useMemo(() => parseObject(initialData?.metadata), [initialData?.metadata]);
    const [metadata, setMetadata] = useState<ConnectionMetadata>({
        healthNotificationsDisabled: storedMetadata.healthNotificationsDisabled === true,
        isRestoreExcluded: storedMetadata.isRestoreExcluded === true,
        skipVerification: storedMetadata.skipVerification === true,
        airGapped: storedMetadata.airGapped === true,
        healthCheckIntervalMinutes: healthIntervalOf(storedMetadata[HEALTH_INTERVAL_KEY]),
    });
    const [storageRole, setStorageRole] = useState<StorageRole>(() => initialRole(adapter, initialData, defaultRole));
    const [primaryCredentialId, setPrimaryCredentialId] = useState<string | null>(initialData?.primaryCredentialId ?? null);
    const [sshCredentialId, setSshCredentialId] = useState<string | null>(initialData?.sshCredentialId ?? null);
    // OAuth authorization lives on the credential profile, so the picked profile says whether
    // it is authorized, even before the connection itself is saved.
    const [primaryProfile, setPrimaryProfile] = useState<CredentialProfileSummary | null>(null);
    const [credentialRefreshKey, setCredentialRefreshKey] = useState(0);
    const authorized = primaryProfile?.id === primaryCredentialId && primaryProfile?.secretStatus?.refreshToken === true;
    const [failure, setFailure] = useState<{ message: string; values: ConnectionFormValues } | null>(null);
    const [saving, setSaving] = useState(false);

    // A result only speaks for the values and the profiles it was reached with.
    const profiles = `${primaryCredentialId ?? ""}|${sshCredentialId ?? ""}`;
    const [testResult, setTestResult] = useState<{ state: ConnectionTestState; profiles: string }>({ state: { status: "idle" }, profiles });
    const test: ConnectionTestState = testResult.profiles === profiles ? testResult.state : { status: "idle" };
    const setTest = (state: ConnectionTestState) => setTestResult({ state, profiles });

    useEffect(() => {
        const subscription = form.watch(() =>
            setTestResult((current) => (current.state.status === "running" ? current : { ...current, state: { status: "idle" } }))
        );
        return () => subscription.unsubscribe();
    }, [form]);

    const requestTest = async (values: ConnectionFormValues): Promise<TestResponse> => {
        const res = await fetch("/api/adapters/test-connection", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                adapterId: adapter.id,
                config: configOf(values),
                configId: initialData?.id,
                primaryCredentialId,
                sshCredentialId,
                // A directory source is tested without writing to it.
                ...(adapter.type === "storage" ? { storageRole } : {}),
            }),
        });
        return (await res.json()) as TestResponse;
    };

    /** The SSH server a config logs in to, as text, so a result only counts for the server it tried. */
    const endpointOf = (config: unknown): string =>
        JSON.stringify(sshEndpointOf(adapter.id, config && typeof config === "object" ? (config as Record<string, unknown>) : {}));

    /** The test button. A failure also goes to a toast, where the whole message fits. */
    const runTest = async () => {
        setTest({ status: "running" });
        try {
            const values = form.getValues();
            // Before the test runs: the form hands out its values themselves, which a change meanwhile changes too.
            const endpoint = endpointOf(values.config);
            const result = await requestTest(values);
            if (result.success) {
                setTest({ status: "passed", version: result.version, hostKey: result.hostKey, endpoint });
            } else {
                const message = result.message || "Connection failed";
                setTest({ status: "failed", message, hostKeyMismatch: result.hostKeyMismatch });
                toast.error(message);
            }
        } catch {
            setTest({ status: "failed", message: "The connection could not be tested." });
            toast.error("The connection could not be tested.");
        }
    };

    /** The flags this type of connection has, on top of whatever else the metadata holds. */
    const metadataToSave = (): Record<string, unknown> => {
        // A connection that follows the setting keeps no interval of its own.
        const { [HEALTH_INTERVAL_KEY]: _ownInterval, ...rest } = storedMetadata;
        const interval = metadata.healthCheckIntervalMinutes === null ? {} : { [HEALTH_INTERVAL_KEY]: metadata.healthCheckIntervalMinutes };
        if (adapter.type === "database") {
            return { ...rest, ...interval, healthNotificationsDisabled: metadata.healthNotificationsDisabled, isRestoreExcluded: metadata.isRestoreExcluded };
        }
        if (adapter.type === "storage") {
            return { ...rest, ...interval, healthNotificationsDisabled: metadata.healthNotificationsDisabled, skipVerification: metadata.skipVerification, airGapped: metadata.airGapped };
        }
        return storedMetadata;
    };

    /**
     * `hostKey` is the key the test of these values saw, which the save pins. A test that ran while
     * the host or port was changed tried another server, so its key is left out.
     */
    const testedKey = (values: ConnectionFormValues): TestedHostKey | undefined =>
        test.status === "passed" && test.endpoint === endpointOf(values.config) ? test.hostKey : undefined;
    const save = async (values: ConnectionFormValues, hostKey: TestedHostKey | undefined = testedKey(values)) => {
        setSaving(true);
        try {
            const res = await fetch(initialData ? `/api/adapters/${initialData.id}` : "/api/adapters", {
                method: initialData ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: values.name,
                    adapterId: adapter.id,
                    type: adapter.type,
                    config: configOf(values),
                    metadata: metadataToSave(),
                    primaryCredentialId,
                    sshCredentialId,
                    ...(adapter.type === "storage" ? { storageRole } : {}),
                    ...(hostKey ? { sshHostKey: { type: hostKey.type, key: hostKey.key } } : {}),
                }),
            });
            if (res.ok) {
                // A new connection gets its id from the response, which is the connection as listed.
                const body = await res.json().catch(() => null);
                const id = initialData?.id ?? (typeof body?.id === "string" ? body.id : null);
                toast.success(initialData ? "Changes saved" : "Connection created");
                onSaved(id ? { id, name: values.name, adapterId: adapter.id } : undefined);
            } else {
                const result = await res.json().catch(() => null);
                toast.error(result?.error || "The connection could not be saved.");
            }
        } catch {
            toast.error("The connection could not be saved.");
        } finally {
            setSaving(false);
        }
    };

    /** Create or save. A database is tested first, since a source that cannot connect fails every job. */
    const onValid = async (values: ConnectionFormValues) => {
        if (adapter.type !== "database") return save(values);

        setTest({ status: "running" });
        try {
            const endpoint = endpointOf(values.config);
            const result = await requestTest(values);
            if (result.success) {
                setTest({ status: "passed", version: result.version, hostKey: result.hostKey, endpoint });
                await save(values, result.hostKey);
                return;
            }
            const message = result.message || "Connection failed";
            setTest({ status: "failed", message, hostKeyMismatch: result.hostKeyMismatch });
            setFailure({ message, values });
        } catch {
            setTest({ status: "failed", message: "The connection could not be tested." });
            setFailure({ message: "The connection could not be tested.", values });
        }
    };

    const saveAnyway = async () => {
        if (!failure) return;
        // The test failed, so there is no key of it to pin.
        await save(failure.values, undefined);
        setFailure(null);
    };

    const sectionProps: ConnectionSectionProps = {
        adapter,
        configId: initialData?.id,
        primaryCredentialId,
        onPrimaryChange: setPrimaryCredentialId,
        sshCredentialId,
        onSshChange: setSshCredentialId,
        metadata,
        onMetadataChange: setMetadata,
        storageRole,
        onStorageRoleChange: setStorageRole,
        storageRoleLocked: lockRole,
        authorized,
        onPrimaryProfile: setPrimaryProfile,
        credentialRefreshKey,
        onAuthorized: () => setCredentialRefreshKey((key) => key + 1),
    };

    return {
        form,
        sectionProps,
        storageRole,
        authorized,
        primaryCredentialId,
        sshCredentialId,
        test,
        runTest,
        resetTest: () => setTest({ status: "idle" }),
        onValid,
        failure,
        dismissFailure: () => setFailure(null),
        saveAnyway,
        saving,
    };
}
