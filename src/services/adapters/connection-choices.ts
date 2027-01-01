import type { AdapterListItemDTO } from "@/lib/adapters/dto";
import { connectionAddress } from "@/lib/adapters/connection-summary";
import { AIR_GAPPED_KEY } from "@/lib/core/air-gap";

/**
 * A connection as a page hands it to a field that picks one. A page is sent to the browser as a
 * whole, so it carries only what the field shows: what the connection is called, its type and how
 * it is, never its config, its logins or the words of its last error. `AdapterListItemDTO` is for
 * the lists of the Connections page, whose route checks who may read them.
 */
export interface ConnectionChoice {
    id: string;
    name: string;
    type: string;
    adapterId: string;
    storageRole: string;
    supportsBrowse: boolean;
    lastStatus: string;
    /** Where it points, null for a viewer who may not read connections of its type. */
    address: string | null;
    /** Of its metadata only the version and whether it is air-gapped, as JSON like the stored one. */
    metadata: string | null;
    /** Who shares it with the tenant, for a connection of another one. */
    provided?: { providerName: string; encryptedOnly: boolean };
}

/** What a field reads of the metadata. Anything else, like a host key pin, stays on the server. */
const SHOWN_METADATA = ["engineVersion", "version", AIR_GAPPED_KEY];

function shownMetadata(metadata: string | null): string | null {
    if (!metadata) return null;
    try {
        const parsed: unknown = JSON.parse(metadata);
        if (!parsed || typeof parsed !== "object") return null;
        return JSON.stringify(Object.fromEntries(Object.entries(parsed).filter(([key]) => SHOWN_METADATA.includes(key))));
    } catch {
        return null;
    }
}

/**
 * The connections of a list as choices of a field. `withAddress` says whether the viewer may read
 * connections of this type, which the caller checks. Someone who may not still picks them by name.
 */
export function toConnectionChoices(items: AdapterListItemDTO[], withAddress: boolean): ConnectionChoice[] {
    return items.map((item) => ({
        id: item.id,
        name: item.name,
        type: item.type,
        adapterId: item.adapterId,
        storageRole: item.storageRole,
        supportsBrowse: item.supportsBrowse,
        lastStatus: item.lastStatus,
        // Where a connection another tenant shares points stays with that tenant.
        address: withAddress && !item.provided ? (connectionAddress(item.adapterId, item.config) ?? null) : null,
        metadata: shownMetadata(item.metadata),
        ...(item.provided ? { provided: { providerName: item.provided.providerName, encryptedOnly: item.provided.encryptedOnly } } : {}),
    }));
}
