
"use client";

import { useState, useEffect, useCallback, useMemo, useImperativeHandle, type Ref } from "react";
import { pagesChanged } from "@/client/page-changes";
import { STORAGE_ROLES, storageRoleLabel, supportsStorageRole, type StorageRole } from "@/lib/core/storage-roles";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { DIALOG_SURFACE } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Activity, ArrowLeftRight, FolderOpen, ListChecks } from "lucide-react";
import { ADAPTER_DEFINITIONS, AdapterDefinition } from "@/lib/adapters/definitions";
import { Skeleton } from "@/components/ui/skeleton";
import { JOIN_END } from "@/components/ui/page-head";
import { DataTable, type RowMenuBulk } from "@/components/ui/data-table";
import { ListEmpty } from "@/components/ui/list-empty";
import { useRouter } from "next/navigation";

import { AdapterManagerProps, AdapterConfig } from "./types";
import { ConnectionForm } from "./connection-form";
import { AdapterPickerDialog } from "./adapter-picker";
import { StorageHistoryModal } from "@/components/dashboard/widgets/storage-history-modal";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { CloneDialog } from "@/components/ui/clone-dialog";
import { useTableLayout } from "@/hooks/use-table-layout";
import { useVisibleInterval } from "@/hooks/use-visible-interval";
import { connectionColumns, type ConnectionKind } from "./connection-columns";
import { ConnectionStrip } from "./connection-strip";
import { EMPTY_TABS as EMPTY } from "./connection-empty";
import { ConnectionRowActions } from "./connection-row-actions";
import { ConnectionContextMenu } from "./connection-context-menu";
import type { ConnectionActionHandlers } from "./connection-actions";
import { ConnectionStatusFilter, effectiveStatusFilter, isProvidedRow, matchesStatus, type StatusFilter } from "./connection-status-filter";
import { useSharedServers } from "./use-shared-servers";
import { ShareDialogLoader, shareableKind, useShareAccess } from "./connection-share-card";
import { ConnectionDetailsSheet } from "./connection-details-sheet";
import { ConnectionDetailsContent } from "./connection-details-content";
import { ConnectionCard } from "./connection-card";
import { ConnectionSplitView } from "./connection-split-view";
import { adapterTypeIcon } from "./connection-type-icon";
import { connectionBulkActions, deleteBlocker } from "./connection-bulk-actions";
import { configBackupLock, counterpartRole, selectableForBulk } from "./connection-row-rules";
import { ConnectionDeleteDialog } from "./connection-delete-dialog";
import { useTrash } from "@/components/trash/use-trash";
import { useOpenFromLink } from "@/hooks/use-open-from-link";
import { useTenantColumns } from "@/components/tenant/tenant-column";
import { useOpenRecord } from "@/components/tenant/tenant-actions";
import { useMayAdd, useTenantView } from "@/components/tenant/tenant-view";
import { withTenantColumn } from "@/components/tenant/tenant-rows";
import { useMayReachServer } from "./host-local-access";

/** What the page around a manager can trigger, such as the Add button beside the tabs. */
export interface AdapterManagerHandle {
    openCreate: () => void;
}

const SEARCH_NOUNS: Record<ConnectionKind, string> = {
    database: "databases",
    source: "sources",
    destination: "destinations",
    notification: "channels",
};

/** The tab of the Connections page each list sits on, the `?tab=` of its address. */
const TAB_OF: Record<ConnectionKind, string> = {
    database: "databases",
    source: "directory-sources",
    destination: "destinations",
    notification: "notifications",
};

const tenantOfConfig = (config: AdapterConfig) => config.tenantId;

export function AdapterManager({ ref, type, canManage = true, permissions = [], roleFilter, defaultRole, tableId, initialLayout = null, view, onCreate, canAdd = canManage }: AdapterManagerProps & { ref?: Ref<AdapterManagerHandle> }) {
    const [configs, setConfigs] = useState<AdapterConfig[]>([]);
    const [isDialogOpen, setIsDialogOpen] = useState(false);
    const [isPickerOpen, setIsPickerOpen] = useState(false);
    const [selectedAdapterForNew, setSelectedAdapterForNew] = useState<string | null>(null);
    const [availableAdapters, setAvailableAdapters] = useState<AdapterDefinition[]>([]);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [cloningId, setCloningId] = useState<string | null>(null);
    // A clone target with a role is the counterpart action: same server and credentials in
    // the opposite role, so the same NAS does not have to be configured twice by hand.
    const [cloneTarget, setCloneTarget] = useState<{ id: string; name: string; role?: StorageRole } | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    // Only the first load shows a skeleton. A refresh keeps the rows and spins the button.
    const [hasLoaded, setHasLoaded] = useState(false);
    const [historyAdapter, setHistoryAdapter] = useState<{ id: string; name: string; adapterId: string } | null>(null);
    const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
    // The connection whose sharing the menu of its row opened.
    const [sharingId, setSharingId] = useState<string | null>(null);
    // The id stays after closing, so the panel keeps its content while it slides out. The view
    // it was opened in is kept too, so leaving that view closes it for good.
    const [details, setDetails] = useState<{ id: string; open: boolean; view: typeof view } | null>(null);
    // The split view shows one connection at a time. Null picks the first one listed.
    const [splitId, setSplitId] = useState<string | null>(null);
    const router = useRouter();
    const layout = useTableLayout(tableId, initialLayout);
    // A link can open the details of one connection with `?open=`, like the connections a credential
    // profile of the Vault lists or the search in the header.
    useOpenFromLink(hasLoaded ? configs : null, (config) => setDetails({ id: config.id, open: true, view }));

    const kind: ConnectionKind =
        type === "database" ? "database"
            : type === "notification" ? "notification"
                : roleFilter === STORAGE_ROLES.SOURCE ? "source" : "destination";
    // In All tenants the list holds the connections of every tenant, and one opens in its tenant.
    const tenant = useTenantColumns(tenantOfConfig, configs);
    const { allTenants: inAllTenants, nameOf: tenantNameOf } = tenant;
    const openRecord = useOpenRecord();
    const shareAccess = useShareAccess();
    const shareable = shareableKind(kind);
    // Create as directory source or destination adds the other kind, which has a limit of its own.
    const mayAddSources = useMayAdd("directorySources");
    const mayAddDestinations = useMayAdd("destinations");
    // The destination of the configuration backup is changed by a platform admin alone.
    const { isPlatformAdmin } = useTenantView();
    // A connection that reaches the server DBackup runs on is copied by a platform admin alone, and
    // its form opens read-only for anyone else, see `host-local.ts`.
    const mayReachServer = useMayReachServer();
    const openEdit = useCallback((config: AdapterConfig) => {
        const locked = configBackupLock(config, isPlatformAdmin);
        if (locked) {
            toast.error(locked);
            return;
        }
        setEditingId(config.id);
        setIsDialogOpen(true);
    }, [isPlatformAdmin]);

    // A storage adapter has exactly one role; a manager instance scoped to one (the
    // "Directory Sources" section, the Destinations page) only shows configs in it -
    // filtered client-side against the single type=storage fetch.
    const applyRoleFilter = useCallback((data: AdapterConfig[]) => {
        if (!roleFilter || type !== 'storage') return data;
        return data.filter((c) => (c.storageRole ?? STORAGE_ROLES.DESTINATION) === roleFilter);
    }, [roleFilter, type]);

    // The overview adds usage, last backup and health. The server caches it for a minute,
    // so the frequent status poll stays cheap. The list of databases also holds the databases of
    // other tenants' servers the tenant holds, which only this page asks for.
    const listUrl = `/api/adapters?type=${type}&overview=true${type === "database" ? "&shared=true" : ""}`;

    const fetchConfigs = useCallback(async () => {
        setIsLoading(true);
        try {
            const res = await fetch(listUrl);
            if (res.ok) {
                const data = await res.json();
                setConfigs(applyRoleFilter(data));
            } else {
                 const data = await res.json();
                 toast.error(data.error || "Failed to load configurations");
            }
        } catch (_error) {
            toast.error("Failed to load configurations");
        } finally {
            setIsLoading(false);
            setHasLoaded(true);
        }
    }, [listUrl, applyRoleFilter]);

    // Silent polling refresh (no loading spinner, no error toasts)
    const silentRefresh = useCallback(async () => {
        try {
            const res = await fetch(listUrl);
            if (res.ok) {
                const data = await res.json();
                setConfigs(applyRoleFilter(data));
            }
        } catch {
            // Silent - don't disturb the user on background poll failures
        }
    }, [listUrl, applyRoleFilter]);

    // After a change the counts beside the tabs are stale too, and they come from the server.
    const afterChange = useCallback(() => {
        fetchConfigs();
        pagesChanged();
    }, [fetchConfigs]);

    // The role a config created here will hold. Destinations and Directory Sources are two
    // instances over the same `type="storage"` list, so the type alone cannot say which
    // adapters belong on this page.
    const pickerRole = defaultRole ?? roleFilter;

    // The dialogs used to say "Destination" for every storage adapter, so the Directory
    // Sources page invited you to add a destination and then filed it under sources.
    const storageNoun = pickerRole ? storageRoleLabel(pickerRole) : "Storage connection";

    const openCreate = useCallback(() => {
        setEditingId(null);
        setSelectedAdapterForNew(null);
        setIsPickerOpen(true);
    }, []);

    useImperativeHandle(ref, () => ({ openCreate }), [openCreate]);

    useEffect(() => {
        // Filtered by type, and for storage also by the role this page creates. An adapter
        // that cannot serve that role has no business being offered - the API refuses it,
        // so picking it could only ever end in a rejected save.
        setAvailableAdapters(ADAPTER_DEFINITIONS.filter(d =>
            d.type === type
            && (type !== 'storage' || !pickerRole || supportsStorageRole(d.supportedRoles, pickerRole))
        ));
        fetchConfigs();
    }, [type, pickerRole, fetchConfigs]);

    // Keeps the health of the connections current every 10 seconds, never in a hidden tab.
    useVisibleInterval(silentRefresh, 10_000);

    // In All tenants a connection opens in its tenant, with its details on the page there.
    const openDetails = useCallback((config: AdapterConfig) => openRecord(
        config.tenantId,
        `/dashboard/connections?tab=${TAB_OF[kind]}&open=${encodeURIComponent(config.id)}`,
        () => setDetails({ id: config.id, open: true, view }),
    ), [openRecord, kind, view]);

    // The servers of other tenants with databases of this one: their menus, their panel, Back up now and the restore.
    const { rowMenu: sharedRowMenu, contextMenu: sharedContextMenu, panel: sharedPanel, dialogs: sharedDialogs } = useSharedServers({ configs, permissions, onChanged: silentRefresh, onOpen: openDetails });

    const cloneAdapter = async (id: string, name: string, role?: StorageRole) => {
        setCloningId(id);
        try {
            const res = await fetch(`/api/adapters/${id}/clone`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, ...(role ? { role } : {}) }),
            });
            const data = await res.json();
            if (res.ok) {
                // A counterpart lands in the other role, so it will not show up in this
                // list - say where it went instead of leaving the user looking for it.
                toast.success(role
                    ? `Created "${name}" as a ${storageRoleLabel(role).toLowerCase()}. Adjust its path there.`
                    : "Configuration cloned successfully");
                afterChange();
            } else {
                toast.error(data.error || "Failed to clone configuration");
            }
        } catch (_error) {
            toast.error("Error cloning configuration");
        } finally {
            setCloningId(null);
            setCloneTarget(null);
        }
    };

    const canViewHealth = permissions.includes(type === "database" ? PERMISSIONS.SOURCES.VIEW : PERMISSIONS.DESTINATIONS.READ);
    const canViewStorage = permissions.includes(PERMISSIONS.STORAGE.READ);

    /**
     * What one connection can do. The panel shows Explore and Edit as buttons of their own,
     * so its menu leaves them out.
     */
    const rowHandlers = useCallback((config: AdapterConfig, inPanel = false): ConnectionActionHandlers => {
        // Same server and credentials in the other role. An adapter that only works one way
        // round has no counterpart, and the API would refuse the clone.
        const counterpartOf = () => {
            // The copy is of the other kind, which the platform may let the tenant add or not.
            const counterpart = counterpartRole(config, { directorySources: mayAddSources, destinations: mayAddDestinations });
            if (!counterpart) return undefined;
            return {
                label: `Create as ${storageRoleLabel(counterpart).toLowerCase()}`,
                onSelect: () => setCloneTarget({ id: config.id, name: config.name, role: counterpart }),
            };
        };

        // Only a destination holds backups, so only it has a storage history.
        const isDestination = type === "storage" && (config.storageRole ?? STORAGE_ROLES.DESTINATION) === STORAGE_ROLES.DESTINATION;

        const tenantName = inAllTenants && config.tenantId ? tenantNameOf(config.tenantId) : null;
        // Another tenant shares it: this tenant looks at its own backups on it and changes nothing.
        if (config.provided) {
            return { onHistory: isDestination && canViewStorage ? () => setHistoryAdapter({ id: config.id, name: config.name, adapterId: config.adapterId }) : undefined };
        }
        return {
            onExplore: !inPanel && type === "database" ? () => router.push(`/dashboard/explorer?sourceId=${config.id}`) : undefined,
            onHistory: isDestination && canViewStorage ? () => setHistoryAdapter({ id: config.id, name: config.name, adapterId: config.adapterId }) : undefined,
            openInTenant: tenantName
                ? { label: `Open in ${tenantName}`, onSelect: () => openRecord(config.tenantId, `/dashboard/connections?tab=${TAB_OF[kind]}&open=${encodeURIComponent(config.id)}`, () => undefined) }
                : undefined,
            onEdit: !inPanel && canManage ? () => openEdit(config) : undefined,
            // A copy is a new connection, which the platform may not let the tenant add itself.
            onClone: canAdd && (mayReachServer || !config.hostLocal) ? () => setCloneTarget({ id: config.id, name: config.name }) : undefined,
            counterpart: canManage && type === "storage" && (mayReachServer || !config.hostLocal) ? counterpartOf() : undefined,
            onShare: shareable && shareAccess.share ? () => setSharingId(config.id) : undefined,
            onDelete: canManage ? () => {
                // The row already knows whether a job or a template still holds the connection.
                const locked = configBackupLock(config, isPlatformAdmin);
                const blocker = deleteBlocker(config);
                if (locked) toast.error(locked);
                else if (blocker) toast.error(`${config.name} cannot be deleted. ${blocker}.`);
                else setDeletingId(config.id);
            } : undefined,
            busy: cloningId === config.id,
        };
    }, [type, kind, canViewStorage, canManage, canAdd, mayAddSources, mayAddDestinations, shareable, shareAccess.share, cloningId, router, inAllTenants, tenantNameOf, openRecord, openEdit, isPlatformAdmin, mayReachServer]);

    const renderActions = useCallback(
        (config: AdapterConfig, inPanel = false) => (config.sharedServer
            ? sharedRowMenu(config)
            : <ConnectionRowActions name={config.name} {...rowHandlers(config, inPanel)} />),
        [rowHandlers, sharedRowMenu]
    );
    const renderRowMenu = (config: AdapterConfig, bulk: RowMenuBulk<AdapterConfig> | null) => (config.sharedServer
        ? sharedContextMenu(config)
        : <ConnectionContextMenu config={config} bulk={bulk} {...rowHandlers(config)} />);

    // Whose each connection is, once the list holds any another tenant gives, and who gets each one
    // this tenant shares, for whoever may see that.
    const withFrom = configs.some(isProvidedRow);
    const withShared = shareable && shareAccess.see;
    const columns = useMemo(
        () => withTenantColumn(connectionColumns({ kind, canViewHealth, renderActions: (config) => renderActions(config), onOpen: openDetails, withFrom, withShared }), tenant.column),
        [kind, canViewHealth, renderActions, openDetails, tenant.column, withFrom, withShared]
    );

    // A deleted connection has no row left to show, so its panel closes with it.
    const detailsConfig = details ? configs.find((config) => config.id === details.id) ?? null : null;
    const deleting = deletingId ? configs.find((config) => config.id === deletingId) : undefined;
    const canViewHistory = permissions.includes(PERMISSIONS.HISTORY.READ);

    /** What the details of one connection offer, the same in the side panel and in the split view. */
    const detailProps = (config: AdapterConfig) => ({
        kind,
        // A connection another tenant shares is tested and changed by that tenant alone.
        canTest: canManage && type !== "notification" && !config.provided,
        canViewHistory,
        exploreHref: type === "database" ? `/dashboard/explorer?sourceId=${config.id}` : undefined,
        onEdit: canManage && !config.provided ? () => openEdit(config) : undefined,
        menu: renderActions(config, true),
        onChanged: afterChange,
    });

    // Provided only shows while the list holds anything another tenant gives, so a pick of it that
    // outlived the last such row shows everything again.
    const withHealth = type !== "notification";
    const visibleConfigs = useMemo(() => {
        const filter = effectiveStatusFilter(statusFilter, configs, withHealth);
        return configs.filter((config) => matchesStatus(config, filter));
    }, [configs, statusFilter, withHealth]);

    // Only show filter options for adapter types that have at least one config entry
    const typeFilterColumns = useMemo(() => {
        const usedAdapterIds = new Set(configs.map(c => c.adapterId));
        const options = availableAdapters
            .filter(a => usedAdapterIds.has(a.id))
            .map(a => ({ label: a.name, value: a.id, icon: adapterTypeIcon(a.id) }));

        const tenantFilter = tenant.filter ? [tenant.filter] : [];
        if (options.length <= 1) return tenantFilter;
        return [{ id: "adapterId", title: "Type", options }, ...tenantFilter];
    }, [configs, availableAdapters, tenant.filter]);

    const trash = useTrash("connection", afterChange);
    const bulkActions = useMemo(() => connectionBulkActions(kind, canManage, trash, isPlatformAdmin), [kind, canManage, trash, isPlatformAdmin]);

    // The connection the form edits, or the type picked for a new one.
    const editingConfig = editingId ? configs.find((config) => config.id === editingId) : undefined;
    const formAdapterId = editingConfig?.adapterId ?? selectedAdapterForNew;
    const formAdapter = formAdapterId ? ADAPTER_DEFINITIONS.find((definition) => definition.id === formAdapterId) : undefined;
    const backToPicker = () => { setIsDialogOpen(false); setSelectedAdapterForNew(null); setIsPickerOpen(true); };
    const afterSave = () => { setIsDialogOpen(false); setSelectedAdapterForNew(null); afterChange(); };

    return (
        <div className="flex flex-col gap-4 md:gap-0">
            {!hasLoaded || !view ? (
                <div className={cn("space-y-3 rounded-xl border bg-card p-4 shadow-sm", JOIN_END)} aria-busy="true">
                    <span className="sr-only">Loading connections</span>
                    <div className="flex gap-2">
                        <Skeleton className="h-8 w-60" />
                        <Skeleton className="h-8 w-24" />
                    </div>
                    {Array.from({ length: 4 }, (_, index) => (
                        <Skeleton key={index} className="h-11 w-full" />
                    ))}
                </div>
            ) : configs.length === 0 ? (
                <ListEmpty
                    icon={EMPTY[kind].icon}
                    title={EMPTY[kind].title}
                    description={EMPTY[kind].description}
                    action={onCreate ? { label: EMPTY[kind].action, onClick: onCreate } : canAdd ? { label: EMPTY[kind].action, onClick: openCreate } : undefined}
                />
            ) : (
                <>
                    <ConnectionStrip kind={kind} configs={configs} />
                    <DataTable
                        joined
                        columns={columns}
                        data={visibleConfigs}
                        searchKey="name"
                        searchPlaceholder={`Search ${SEARCH_NOUNS[kind]}`}
                        onRefresh={fetchConfigs}
                        isLoading={isLoading}
                        filterableColumns={typeFilterColumns}
                        toolbarExtra={<ConnectionStatusFilter value={statusFilter} onChange={setStatusFilter} configs={configs} withHealth={withHealth} />}
                        // Selecting for bulk actions is a table thing. Cards keep to one connection at a time.
                        enableRowSelection={canManage && view === "table"}
                        // A connection or a server of another tenant is changed by that tenant alone.
                        isRowSelectable={selectableForBulk}
                        // Load-bearing here: this list is re-fetched by a poll every
                        // 10 seconds, and index-keyed selection would jump each time.
                        getRowId={(config) => config.id}
                        bulkActions={bulkActions}
                        onBulkActionComplete={afterChange}
                        columnLayout={layout}
                        onRowClick={openDetails}
                        view={view}
                        renderCard={(row) => <ConnectionCard row={row} onOpen={openDetails} tenantName={tenant.allTenants ? tenant.nameOf(row.original.tenantId) : null} />}
                        renderRowMenu={renderRowMenu}
                        renderSplit={(rows) => (
                            <ConnectionSplitView
                                configs={rows.map((row) => row.original)}
                                withHealth={withHealth}
                                selectedId={splitId}
                                onSelect={setSplitId}
                                tenantName={tenant.allTenants ? tenant.nameOf : undefined}
                                renderPanel={(config) => (config.sharedServer
                                    ? sharedPanel(config, "inline")
                                    : <ConnectionDetailsContent key={config.id} variant="inline" config={config} {...detailProps(config)} />)}
                                renderMenu={(config) => renderRowMenu(config, null)}
                            />
                        )}
                    />
                </>
            )}

            <ConnectionDetailsSheet
                // The split view shows the details itself, so the panel only opens in the view it was opened from.
                open={details !== null && details.open && details.view === view}
                config={detailsConfig}
                onClose={() => setDetails((current) => current && { ...current, open: false })}
                renderShared={(config) => sharedPanel(config, "sheet")}
                {...(detailsConfig ? detailProps(detailsConfig) : { kind, canTest: false, canViewHistory, menu: null })}
            />
            {sharedDialogs}

            {/* Step 1: Adapter Picker */}
            <Dialog open={isPickerOpen} onOpenChange={setIsPickerOpen}>
                <DialogContent tone="create" showCloseButton={false} className={cn(DIALOG_SURFACE, "sm:max-w-lg")}>
                    <AdapterPickerDialog
                        adapters={availableAdapters}
                        title={type === 'notification' ? "New channel" : (type === 'database' ? "New database" : `New ${storageNoun.toLowerCase()}`)}
                        onSelect={(adapter) => {
                            setSelectedAdapterForNew(adapter.id);
                            setIsPickerOpen(false);
                            setIsDialogOpen(true);
                        }}
                    />
                </DialogContent>
            </Dialog>

            {/* Step 2: the form. A connection with a single part, like a Teams webhook, has no list
                beside it and gets the narrower dialog. */}
            <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
                <DialogContent showCloseButton={false} className={cn(DIALOG_SURFACE, "sm:max-w-3xl sm:has-data-[single-part]:max-w-xl")}>
                    {isDialogOpen && formAdapter && (
                        <ConnectionForm
                            adapter={formAdapter}
                            initialData={editingConfig}
                            defaultRole={pickerRole}
                            step="Step 2 of 2"
                            onBack={editingId ? undefined : backToPicker}
                            onSaved={afterSave}
                        />
                    )}
                </DialogContent>
            </Dialog>

            {deleting && (
                <ConnectionDeleteDialog
                    config={deleting}
                    onClose={() => setDeletingId(null)}
                    onDeleted={(id) => {
                        setConfigs((current) => current.filter((config) => config.id !== id));
                        pagesChanged();
                    }}
                    onRestored={afterChange}
                />
            )}

            {historyAdapter && (
                <StorageHistoryModal
                    open={!!historyAdapter}
                    onOpenChange={(open) => { if (!open) setHistoryAdapter(null); }}
                    configId={historyAdapter.id}
                    adapterName={historyAdapter.name}
                    adapterId={historyAdapter.adapterId}
                />
            )}

            {sharingId && <ShareDialogLoader configId={sharingId} onClose={() => setSharingId(null)} onSaved={afterChange} />}

            {cloneTarget && (
                <CloneDialog
                    {...cloneCopy(cloneTarget)}
                    noun="connection"
                    existingNames={configs.map((c) => c.name)}
                    isLoading={!!cloningId}
                    onConfirm={(name) => cloneAdapter(cloneTarget.id, name, cloneTarget.role)}
                    onClose={() => setCloneTarget(null)}
                />
            )}
        </div>
    );
}

/**
 * What the clone dialog says for a copy of a connection, or for the same connection in the other
 * storage role, which lands in the other list with the path of this one.
 */
function cloneCopy({ name, role }: { name: string; role?: StorageRole }) {
    if (!role) {
        return {
            title: "Clone connection",
            from: name,
            confirmLabel: "Clone connection",
            facts: [
                { icon: ListChecks, text: `The copy has every setting of ${name}, its saved logins included.` },
                { icon: Activity, text: "Its health checks start from scratch." },
            ],
        };
    }
    const noun = storageRoleLabel(role).toLowerCase();
    return {
        title: `Create as ${noun}`,
        from: name,
        label: role === STORAGE_ROLES.SOURCE ? "Source" : "Destination",
        icon: ArrowLeftRight,
        confirmLabel: `Create ${noun}`,
        facts: [
            { icon: ListChecks, text: `The same server and login as ${name}, set up as a ${noun}.` },
            { icon: FolderOpen, text: "Check its path afterwards, since the files to back up and the backups rarely share a folder." },
        ],
    };
}
