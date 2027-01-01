import { z } from "zod";

import { object } from "../describe";

export const DatabaseInfo = object({
    name: z.string().meta({ example: "mydb" }),
    tableCount: z.int().optional().meta({ description: "Number of tables/collections in the database. Undefined if not available.", example: 42 }),
    sizeInBytes: z.int().optional().describe("Total size in bytes (data + index). Undefined if not available."),
    path: z.string().optional().describe("Firebird and SQLite only: the file of this database, which the restore page shows or fills in."),
}).meta({ id: "DatabaseInfo" });

export const TableInfo = object({
    name: z.string().meta({ example: "users" }),
    rowCount: z.int().optional().describe("Approximate row/document count. Omitted if not available."),
    sizeInBytes: z.int().optional().describe("Omitted if not available."),
    type: z.enum(["table", "view", "collection", "materialized_view"]).optional().describe("Object type. Defaults to \"table\" if not provided."),
}).meta({ id: "TableInfo", description: "A table, view, or collection inside a database." });

export const ColumnInfo = object({
    name: z.string(),
    dataType: z.string().meta({ example: "varchar(255)" }),
    nullable: z.boolean().optional(),
    primaryKey: z.boolean().optional(),
    defaultValue: z.string().optional(),
}).meta({ id: "ColumnInfo", description: "Metadata for a single column (or document field) in a table/collection." });
