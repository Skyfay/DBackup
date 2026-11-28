/**
 * Test connection of a directory source. A source is only ever read, and is often mounted or
 * shared read-only on purpose, so its test writes nothing: it runs the read-only check of the
 * adapter and lists the folders at the root, which is what a backup of the source reads first.
 */

import type { BaseAdapter, StorageAdapter } from "@/lib/core/interfaces";
import { STORAGE_ROLES } from "@/lib/core/storage-roles";
import { runAdapterTest, runConnectivityCheck } from "@/lib/transport/adapter-invoke";
import { getErrorMessage } from "@/lib/logging/errors";

type SourceTestResult = { success: boolean; message: string; version?: string };

/** Reads a directory source without writing to it. */
export async function testSource(adapter: BaseAdapter, config: unknown): Promise<SourceTestResult> {
    const browse = (adapter as Partial<StorageAdapter>).browseDirectories;
    // An adapter that can neither be pinged nor browsed has no check that writes nothing.
    if (!adapter.ping && !browse) return (await runAdapterTest(adapter, config))!;

    let message = "Read access verified";
    if (adapter.ping) {
        const pinged = (await runConnectivityCheck(adapter, config, { context: { role: STORAGE_ROLES.SOURCE } }))!;
        if (!pinged.success) return pinged;
        message = pinged.message;
    }
    if (!browse) return { success: true, message };

    try {
        const folders = await browse.call(adapter, config, "");
        return { success: true, message: `${message}. ${folders.length} folder${folders.length === 1 ? "" : "s"} at the root of the source.` };
    } catch (error: unknown) {
        return { success: false, message: `Reading the root of the source failed: ${getErrorMessage(error)}` };
    }
}
