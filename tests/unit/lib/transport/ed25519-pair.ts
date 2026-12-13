import { utils } from "ssh2";

/** Length of the key in an `ssh-ed25519 <base64>` public line, 32 for a full key. */
export function ed25519KeyLength(publicLine: string): number {
    const blob = Buffer.from(publicLine.split(" ")[1], "base64");
    return blob.readUInt32BE(4 + blob.readUInt32BE(0));
}

/**
 * An ed25519 pair ssh2 wrote in full. Its synchronous keygen writes about one key in 256 short,
 * which ssh2 then refuses to read as a Malformed OpenSSH private key, so this keeps the first full one.
 */
export function fullEd25519Pair(options: { comment?: string; passphrase?: string; cipher?: string; rounds?: number } = {}): { private: string; public: string } {
    for (let attempt = 0; attempt < 100; attempt++) {
        const pair = utils.generateKeyPairSync("ed25519", options as never);
        if (ed25519KeyLength(pair.public) === 32) return { private: pair.private, public: pair.public };
    }
    throw new Error("ssh2 wrote no full ed25519 key in 100 attempts");
}
