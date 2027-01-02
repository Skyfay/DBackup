import { found, type RouteNotes } from "./describe";
import { ExplorerIndex } from "./schemas/backups";

export const backupsNotes = {
    "GET /storage/explorer": {
        tag: "Storage Explorer",
        id: "getStorageExplorerIndex",
        title: "List Destinations and Jobs of the Backups",
        text: "Every destination with its status, size, growth and alerts, and every job with the number, size and age of its backups across all destinations. Jobs that were deleted and backups no job claims appear as their own entries.",
        answers: {
            200: { text: "Destinations and jobs", schema: found(ExplorerIndex) },
        },
    },
} satisfies RouteNotes;
