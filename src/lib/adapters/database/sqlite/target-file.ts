/**
 * The file a restore writes a SQLite database into, looked at on the machine that writes it: the
 * server DBackup runs on, or the SSH server. A path says little on its own. It can lead through a
 * link to another file, into a folder that does not exist, or to a file that is no database. So the
 * restore reads where it really leads and what is there, and writes into that real path.
 */

import type { ExecutionHost } from "@/lib/transport";

/** What lies at a path: nothing, a SQLite database (an empty file counts), another file, or a folder. */
export type TargetKind = "missing" | "sqlite" | "other" | "directory";

export interface InspectedFile {
    /** The path with every link resolved. The restore writes here. */
    path: string;
    kind: TargetKind;
    /** The nearest folder on the way that exists, resolved. */
    folder: string;
    /** The folders that are missing between it and the file, in the order they are created. */
    newFolders: string[];
    /** Whether the login may write there. */
    writable: boolean;
    /** Of each saved path, in order: whether it is the same file, and the real folder it is in, empty when that is gone. */
    saved: { same: boolean; folder: string }[];
}

/**
 * Reads a path the way the kernel follows it, in plain POSIX shell, since the SSH server can be any
 * Unix. Every path arrives as an argument and never as part of the script. `-ef` compares the file
 * itself, so a hard link or a second mount of a saved database is found too. A link on the way that
 * leads nowhere is refused, since nothing says where a write through it ends.
 */
const INSPECT = `
unset CDPATH
follow() {
  case $1 in /*) p=$1 ;; *) p=$PWD/$1 ;; esac
  n=0
  while [ -L "$p" ]; do
    n=$((n + 1)); [ "$n" -gt 40 ] && return 1
    t=$(readlink "$p") || return 1
    case $t in /*) p=$t ;; *) p=\${p%/*}/$t ;; esac
  done
  if [ -d "$p" ]; then R=$(cd -P "$p" 2>/dev/null && pwd -P) || return 1; D=$R; return 0; fi
  d=\${p%/*}; r=\${p##*/}
  [ -n "$d" ] || d=/
  while ! [ -d "$d" ]; do
    if [ -e "$d" ] || [ -L "$d" ]; then return 1; fi
    r=\${d##*/}/$r; d=\${d%/*}
    [ -n "$d" ] || d=/
  done
  case /$r/ in */../*|*/./*|*//*) return 1 ;; esac
  D=$(cd -P "$d" 2>/dev/null && pwd -P) || return 1
  R=\${D%/}/$r
}
if ! follow "$1"; then printf 'broken\\0'; exit 0; fi
main=$R; w=0
if [ -d "$R" ]; then k=directory
elif [ -f "$R" ]; then
  if [ ! -s "$R" ] || [ "$(head -c 15 "$R" 2>/dev/null)" = "SQLite format 3" ]; then k=sqlite; else k=other; fi
  [ -w "$R" ] && [ -w "$D" ] && w=1
elif [ -e "$R" ]; then k=other
else k=missing; [ -w "$D" ] && [ -x "$D" ] && w=1
fi
printf '%s\\0' "$k" "$w" "$D" "$R"
shift
for s in "$@"; do
  same=0
  [ -e "$main" ] && [ "$main" -ef "$s" ] && same=1
  follow "$s" && [ "$R" = "$main" ] && same=1
  case $s in /*) f=\${s%/*} ;; */*) f=$PWD/\${s%/*} ;; *) f=$PWD ;; esac
  f=$(cd -P "\${f:-/}" 2>/dev/null && pwd -P) || f=
  printf '%s\\0' "$same" "$f"
done
`;

/** The folders between an existing one and a file, from the top down. */
function foldersBetween(folder: string, file: string): string[] {
    const base = folder.endsWith("/") ? folder : `${folder}/`;
    const names = file.slice(base.length).split("/").slice(0, -1);
    return names.map((_, index) => base + names.slice(0, index + 1).join("/"));
}

/**
 * Looks at the file a restore is about to write, and compares it with the files the connection saves.
 * Null for a path that leads nowhere, like a loop of links or a link to a folder that is gone.
 *
 * @throws Error when the machine cannot run the look at all.
 */
export async function inspectTargetFile(host: ExecutionHost, target: string, savedPaths: readonly string[]): Promise<InspectedFile | null> {
    const result = await host.exec(["sh", "-c", INSPECT, "sh", target, ...savedPaths]);
    const fields = result.stdout.split("\0");
    if (fields[0] === "broken") return null;
    const [kind, writable, folder, path] = fields;
    if (result.code !== 0 || fields.length < 5 + savedPaths.length * 2 || !path?.startsWith("/")) {
        throw new Error(`DBackup could not look at ${target}: ${result.stderr.trim() || `exit code ${result.code}`}`);
    }
    // A name that is no UTF-8 does not survive the way here, so a write would create another file.
    if (path.includes("�")) return null;
    const rest = fields.slice(4);
    return {
        path,
        kind: kind as TargetKind,
        folder,
        newFolders: kind === "missing" ? foldersBetween(folder, path) : [],
        writable: writable === "1",
        saved: savedPaths.map((_, index) => ({ same: rest[index * 2] === "1", folder: rest[index * 2 + 1] })),
    };
}

/** Creates a file only while none is there, and never through a link (`O_EXCL`). */
const CREATE_NEW = `set -C; : > "$1"`;

/**
 * Creates the new file of a restore and the folders it needs, before sqlite3 writes into it. It
 * fails when a file appeared there since the look, instead of writing over it.
 *
 * @returns Takes the file and the folders back after a restore that failed. A folder that holds
 *   something by then stays.
 */
export async function createTargetFile(host: ExecutionHost, file: Pick<InspectedFile, "path" | "newFolders">): Promise<(host: ExecutionHost) => Promise<void>> {
    const removeFolders = async (on: ExecutionHost) => {
        for (const folder of [...file.newFolders].reverse()) await on.exec(["rmdir", folder]);
    };
    const deepest = file.newFolders[file.newFolders.length - 1];
    if (deepest !== undefined) {
        const made = await host.exec(["mkdir", "-p", deepest]);
        if (made.code !== 0) {
            await removeFolders(host);
            throw new Error(`The folder ${deepest} could not be created: ${made.stderr.trim() || `exit code ${made.code}`}`);
        }
    }
    const created = await host.exec(["sh", "-c", CREATE_NEW, "sh", file.path]);
    if (created.code !== 0) {
        await removeFolders(host);
        throw new Error(`${file.path} could not be created as a new file, something may be there by now: ${created.stderr.trim() || `exit code ${created.code}`}`);
    }
    return async (on) => {
        await on.exec(["rm", "-f", file.path, `${file.path}-wal`, `${file.path}-shm`, `${file.path}-journal`]);
        await removeFolders(on);
    };
}
