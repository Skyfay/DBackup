import crypto from "crypto";
import { Transform, TransformCallback } from "stream";
import type { ArchiveChecksums } from "./types";

/**
 * Hashes what flows through it, so a restored file or dump can be checked against the
 * checksum recorded in its index line. For unencrypted archives this is the only integrity
 * check an entry gets - there is no AEAD tag protecting it.
 */
export function hashingStream(onDigest: (digest: string) => void): Transform {
    const hash = crypto.createHash("sha256");
    return new Transform({
        transform(chunk: Buffer, _encoding, callback: TransformCallback) {
            hash.update(chunk);
            callback(null, chunk);
        },
        flush(callback: TransformCallback) {
            onDigest(hash.digest("hex"));
            callback();
        },
    });
}

/**
 * Takes the SHA-256 and MD5 of everything that flows through `tap`, plus a last piece handed to
 * `finish`. The archive writer puts it in front of the file it writes, so the upload needs no
 * second read of the archive just to checksum it.
 */
export function archiveHasher(): { tap: Transform; finish: (last: Buffer) => ArchiveChecksums } {
    const sha256 = crypto.createHash("sha256");
    const md5 = crypto.createHash("md5");
    const tap = new Transform({
        transform(chunk: Buffer, _encoding, callback: TransformCallback) {
            sha256.update(chunk);
            md5.update(chunk);
            callback(null, chunk);
        },
    });
    return {
        tap,
        finish: (last) => {
            sha256.update(last);
            md5.update(last);
            return { sha256: sha256.digest("hex"), md5: md5.digest("hex") };
        },
    };
}
