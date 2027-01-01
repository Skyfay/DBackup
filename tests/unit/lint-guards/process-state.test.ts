// @vitest-environment node
/**
 * A build loads a module once per bundle, so a `let` or a Map at the top of a module is one per
 * copy, and a run of the scheduler does not see what an API route noted. State of the process goes
 * through `processState` or `globalThis`. What may stay per copy is listed here with its reason.
 *
 * It sees a top-level `let`, a container a module changes, and a Map or Set in a class the module
 * makes an instance of. State a factory keeps in its closure, like `createConcurrencyGate`, it does
 * not see.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../../src");

const PER_COPY: Record<string, string> = {
    // Keyed by an object that one copy makes and uses itself.
    "lib/adapters/database/firebird/tools.ts cache": "by the host of a run",
    "lib/adapters/database/mysql/dump-content.ts clients": "by the host of a run",
    "lib/adapters/storage/google-drive.ts clientAccounts": "by the client of an upload",
    "lib/adapters/storage/onedrive.ts clientAccounts": "by the client of an upload",
    "lib/archive/index-file.ts inflatedSizes": "by the index, the copy that parsed it also weighs it",
    "lib/auth/security-audit.ts before": "by the request",
    "lib/auth/sso-hooks.ts callbackLinks": "by the request",
    "lib/auth/sso-hooks.ts addedUsers": "by the request",
    "services/audit/log-reach.ts visibleOfView": "by the view of a request",
    // Works out the same in every copy.
    "lib/adapters/index.ts initialized": "each copy registers its adapters",
    "lib/core/registry.ts AdapterRegistry.adapters": "each copy registers its adapters",
    "lib/adapters/storage/rsync.ts _infoFlagSupported": "what the installed rsync can",
    "lib/adapters/storage/rsync.ts _collectionFlagsSupported": "what the installed rsync can",
    "lib/adapters/storage/rsync.ts _sshpassAvailable": "whether sshpass is installed",
    "lib/core/cron-window.ts formats": "formatters by time zone",
    "lib/exclude-patterns.ts compiled": "compiled patterns",
    "lib/tenant/database-owner.ts matchers": "compiled patterns",
    "lib/execution/queue-manager.ts runner": "the import of the runner",
    "lib/auth/access-control.ts platformAdminNoted": "saves a write that changes nothing",
    "lib/auth/index.ts trustedProvidersCache": "better-auth of the same copy holds the array, which each request fills first",
};

const CHANGES = new Set(["set", "add", "delete", "clear", "push", "pop", "shift", "unshift", "splice"]);
const SHARED = /globalThis|globalFor|processState/;

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === "testing" ? [] : sourceFiles(full);
        return /(?<!\.d)\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

/** The name a write like `a.b[0].set()` starts at. */
function rootOf(node: ts.Expression): string | null {
    let at = node;
    while (ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at) || ts.isNonNullExpression(at) || ts.isParenthesizedExpression(at) || ts.isAsExpression(at)) at = at.expression;
    return ts.isIdentifier(at) ? at.text : null;
}

/** The state a module keeps per copy, by the name of its variable or field. */
export function stateOf(fileName: string, text: string): string[] {
    const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const variables = new Map<string, string>();
    const found = new Set<string>();
    const made = new Set<string>();

    for (const statement of source.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        const changeable = !(statement.declarationList.flags & ts.NodeFlags.Const);
        for (const declaration of statement.declarationList.declarations) {
            if (!ts.isIdentifier(declaration.name)) continue;
            const value = declaration.initializer?.getText(source) ?? "";
            variables.set(declaration.name.text, value);
            if (changeable) found.add(declaration.name.text);
            const instance = /^new ([A-Z]\w*)\(/.exec(value);
            if (instance) made.add(instance[1]);
        }
    }

    const changed = (expression: ts.Expression) => {
        const name = rootOf(expression);
        const value = name === null ? undefined : variables.get(name);
        // A function or an object of this module that only reads is no state, a container it fills is.
        if (name && value !== undefined && /^(new |\[|\{)/.test(value)) found.add(name);
    };
    const visit = (node: ts.Node, inFunction: boolean): void => {
        const inside = inFunction || ts.isFunctionLike(node);
        if (inside && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && CHANGES.has(node.expression.name.text)) changed(node.expression.expression);
        if (inside && ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) changed(node.left);
        if (inside && (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) changed(node.operand);
        ts.forEachChild(node, (child) => visit(child, inside));
    };
    visit(source, false);

    for (const statement of source.statements) {
        if (!ts.isClassDeclaration(statement) || !statement.name || !made.has(statement.name.text)) continue;
        for (const member of statement.members) {
            if (ts.isPropertyDeclaration(member) && /^new (Map|Set)\b/.test(member.initializer?.getText(source) ?? "")) found.add(`${statement.name.text}.${member.name.getText(source)}`);
        }
    }

    return [...found].filter((name) => !SHARED.test(variables.get(name) ?? "") && !isSharedInstance(name, variables));
}

/** Whether the field belongs to a class whose instance lives on globalThis, like the scheduler. */
function isSharedInstance(name: string, variables: Map<string, string>): boolean {
    const className = name.split(".")[0];
    return name.includes(".") && [...variables.values()].some((value) => SHARED.test(value) && value.includes(`new ${className}(`));
}

describe("state at the top of a module", () => {
    it("is shared by the process or listed with the reason it may be one per copy", () => {
        const found = ["lib", "services", "app", "server"].flatMap((dir) => sourceFiles(path.join(SRC, dir))).flatMap((file) => {
            const text = fs.readFileSync(file, "utf8");
            if (/^\s*["']use client["']/m.test(text.slice(0, 400))) return [];
            return stateOf(file, text).map((name) => `${path.relative(SRC, file)} ${name}`);
        });
        expect(found.filter((entry) => !(entry in PER_COPY)), "Keep it in processState (src/lib/core/process-state.ts)").toEqual([]);
        expect(Object.keys(PER_COPY).filter((entry) => !found.includes(entry)), "Listed but gone, remove the line").toEqual([]);
    });

    it("gives every state a name of its own", () => {
        const names = ["lib", "services", "app", "server"]
            .flatMap((dir) => sourceFiles(path.join(SRC, dir)))
            .flatMap((file) => [...fs.readFileSync(file, "utf8").matchAll(/processState(?:<[^(]*>)?\("([^"]+)"/g)].map((match) => match[1]));
        expect(names.length).toBeGreaterThan(5);
        expect(names.filter((name, at) => names.indexOf(name) !== at)).toEqual([]);
    });

    it("sees the forms state takes", () => {
        expect(stateOf("a.ts", "let count = 0;")).toEqual(["count"]);
        expect(stateOf("a.ts", "const seen = new Map();\nexport const note = (id) => seen.set(id, 1);")).toEqual(["seen"]);
        expect(stateOf("a.ts", "const box = { at: 0 };\nfunction touch() { box.at = 1; }")).toEqual(["box"]);
        expect(stateOf("a.ts", "class Service { private cache = new Map(); }\nexport const service = new Service();")).toEqual(["Service.cache"]);
        expect(stateOf("a.ts", "const names = new Set(['a']);\nexport const has = (id) => names.has(id);")).toEqual([]);
        expect(stateOf("a.ts", "const seen = processState('a.b', () => new Map());\nexport const note = (id) => seen.set(id, 1);")).toEqual([]);
    });
});
