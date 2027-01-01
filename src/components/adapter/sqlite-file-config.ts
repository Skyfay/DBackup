/**
 * The files of a SQLite connection in the form. The form edits them as a list of rows, whatever form
 * the saved config has, and asks for no names, `nameSqliteFiles` gives each file its name on save.
 */

import { z } from "zod";
import { nameSqliteFiles, sqliteDatabases, type SqliteDatabase } from "@/lib/adapters/database/sqlite/databases";
import { safePath } from "@/lib/adapters/definitions/shared";

type Config = Record<string, unknown>;

/** The rows of a config in the form. A row without a name is a file added in this form. */
export function sqliteRows(config: Config): SqliteDatabase[] {
    return Array.isArray(config.databases) ? (config.databases as SqliteDatabase[]) : [];
}

/** A saved or a new config as the form edits it, with one empty row when it names no file yet. */
export function sqliteFormConfig(config: Config): Config {
    const { path: _single, ...rest } = config;
    const files = sqliteDatabases(config);
    return { ...rest, databases: files.length > 0 ? files : [{ name: "", path: "" }] };
}

/**
 * The config the form saves. A connection of an earlier version keeps its single `path` while it has
 * one file, so a change of something else leaves that part of the config as it was.
 */
export function sqliteConfigToSave(config: Config, saved: Config): Config {
    const { databases: _rows, path: _single, ...rest } = config;
    const files = nameSqliteFiles(sqliteRows(config), sqliteDatabases(saved));
    return files.length === 1 && typeof saved.path === "string" ? { ...rest, path: files[0].path } : { ...rest, databases: files };
}

/** What the form checks of the rows: every one names a file, and none names the file of another. */
export const sqliteRowsSchema = z
    .array(z.object({ name: z.string().default(""), path: safePath("Database file") }))
    .min(1, "Add at least one database file.")
    .superRefine((rows, ctx) => {
        rows.forEach((row, index) => {
            if (rows.findIndex((other) => other.path === row.path) < index) {
                ctx.addIssue({ code: "custom", message: "This file is in the list already.", path: [index, "path"] });
            }
        });
    });
