import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * Security audit: no API route may serialise a *decrypted* adapter config back
 * to the client. This guards against re-introducing the secret-disclosure class
 * fixed in the adapter-listing endpoint (GHSA-cj5h-46h6-72wc follow-up).
 *
 * Rule: if a route assigns an identifier from `decryptConfig(...)` or
 * `resolveAdapterConfig(...)`, that identifier must never be passed (directly or
 * via spread) to `Response.json(...)`. Routes may still use the decrypted
 * config server-side to derive non-secret data (db list, OAuth flow, redirects).
 */
const ROUTES_DIR = path.join(process.cwd(), 'src/server/routes');

/** The names a file assigns from a decrypted config and then answers with. */
function leakedConfigs(content: string): string[] {
    const assigned = /(?:const|let|var)\s+(\w+)\s*=\s*[^;\n]*?(?:decryptConfig|resolveAdapterConfig)\s*\(/g;
    return [...content.matchAll(assigned)].map((match) => match[1]).filter((name) =>
        new RegExp(`Response\\.json\\(\\s*(?:\\{[^}]*(?:\\.\\.\\.|[:,{]\\s*)${name}\\b|${name}\\b)`).test(content));
}

describe('Security Audit: adapter secret disclosure', () => {
    const routeFiles = fs.readdirSync(ROUTES_DIR, { recursive: true, encoding: 'utf-8' }).filter((file) => file.endsWith('.ts'));

    it('finds API route files to scan', () => {
        expect(routeFiles.length).toBeGreaterThan(20);
    });

    it.each(routeFiles)('%s does not serialise a decrypted config to the client', (file) => {
        // Return derived non-secret data or use toAdapterListItem or redactSecrets instead.
        expect(leakedConfigs(fs.readFileSync(path.join(ROUTES_DIR, file), 'utf-8'))).toEqual([]);
    });

    it.each([
        'Response.json(config)',
        'Response.json({ success: true, data: config })',
        'Response.json({ success: true, config })',
        'Response.json({ ...config })',
    ])('notices a route that answers with %s', (answer) => {
        expect(leakedConfigs(`const config = await resolveAdapterConfig(row);\nreturn ${answer};`)).toEqual(['config']);
    });

    it('the adapter-listing route uses the safe DTO (toAdapterListItem)', () => {
        const content = fs.readFileSync(path.join(ROUTES_DIR, 'connections.ts'), 'utf-8');
        expect(content).toMatch(/toAdapterListItem/);
        // Must not hand-roll a raw decrypted response.
        expect(content).not.toMatch(/JSON\.stringify\(\s*decryptConfig/);
    });
});
