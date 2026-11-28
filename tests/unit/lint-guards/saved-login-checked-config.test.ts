// @vitest-environment node
/**
 * The check of a saved login, `assertMayApplySavedLogin` and `assertOffSharedLoginsOfForm`, compares
 * the address of the config a form sends with the address of the connection it names. That holds only
 * while the config it sees is the config that is dialed. A route that switched the mode afterwards,
 * like the SSH test once did with `connectionMode: "ssh"`, dialed an SSH host the check never compared,
 * and sent the saved login there (GHSA-g2c4-rrm2-xcj9).
 *
 * So once a file calls one of the checks, no object literal after that call sets the mode of a
 * connection. A route that dials another mode than the form names sets it before the check and hands
 * the check that config.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../../src");

const CHECK = /\b(?:assertMayApplySavedLogin|assertOffSharedLoginsOfForm)\(/;
/** `connectionMode: ...` or `mode: "ssh"` written into an object, the keys that pick the mode. */
const MODE_SET = /\bconnectionMode\s*:|(?<![\w.])mode\s*:\s*["'`]/;

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return sourceFiles(full);
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

/** The lines after the first call of a check that set the mode of a config. */
function modeSetAfterCheck(source: string): string[] {
    const lines = source.split("\n");
    const first = lines.findIndex((line) => CHECK.test(line) && !/^\s*(?:\*|\/\/|export\s+async\s+function|async\s+function|function)/.test(line));
    if (first === -1) return [];
    return lines
        .map((line, index) => ({ line, index }))
        .filter(({ line, index }) => index > first && MODE_SET.test(line) && !/^\s*(?:\*|\/\/)/.test(line))
        .map(({ line, index }) => `${index + 1}: ${line.trim()}`);
}

describe("a saved login is checked against the config that is dialed", () => {
    it("finds no file that switches the mode of a config after the check", () => {
        const offenders = sourceFiles(SRC).flatMap((file) =>
            modeSetAfterCheck(fs.readFileSync(file, "utf8")).map((hit) => `${path.relative(SRC, file)}:${hit}`),
        );
        expect(offenders).toEqual([]);
    });

    it("catches the switch the SSH test used to make", () => {
        const before = [
            "await assertMayApplySavedLogin(ctx, { adapterId, config, configId }, [sshCredentialId]);",
            "spec = resolveTransport(adapter, { ...resolvedConfig, connectionMode: \"ssh\" });",
        ].join("\n");
        expect(modeSetAfterCheck(before)).toHaveLength(1);
    });

    it("lets a route set the mode before the check", () => {
        const after = [
            "let resolvedConfig = { ...config, connectionMode: \"ssh\" };",
            "await assertMayApplySavedLogin(ctx, { adapterId, config: resolvedConfig, configId }, [sshCredentialId]);",
        ].join("\n");
        expect(modeSetAfterCheck(after)).toEqual([]);
    });
});
