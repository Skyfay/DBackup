/**
 * Every entry point of the app, found in the source: the handlers of `src/app/api` and the Server
 * Actions of `src/app/actions`. `hiddenForms` finds what is written in a way this search does not
 * read, so nothing slips past it.
 */
import { readFileSync, readdirSync } from "fs";
import path from "path";
import ts from "typescript";

export const SRC = path.resolve(__dirname, "../../src");
const API = "app/api";
const ACTIONS = "app/actions";
const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

export interface EntryPoint {
    /** As the matrix names it, `GET /api/jobs/[id]` or `auth/user.ts deleteUser`. */
    key: string;
    kind: "route" | "action";
    /** The path of its file inside `src`. */
    file: string;
    /** The name of the export, a method for a route. */
    name: string;
    /** The path of a route like `jobs/[id]`, empty for an action. */
    route: string;
}

/** The files of the app with their text, by their path inside `src`. */
export type Sources = ReadonlyMap<string, string>;

/** Reads every script of the app. */
export function readSources(): Sources {
    const found = new Map<string, string>();
    const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.[cm]?[jt]sx?$/.test(entry.name)) found.set(path.relative(SRC, full).split(path.sep).join("/"), readFileSync(full, "utf8"));
        }
    };
    walk(SRC);
    return found;
}

export const parse = (file: string, code: string) => ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) => ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some((modifier) => modifier.kind === kind));
const isExported = (node: ts.Node) => hasModifier(node, ts.SyntaxKind.ExportKeyword);
const isUseServer = (node: ts.Statement) => ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) && node.expression.text === "use server";

/** The names a file exports as values, whether a function or a const. */
function exportedNames(source: ts.SourceFile): string[] {
    return source.statements.filter(isExported).flatMap((statement) => {
        if (ts.isFunctionDeclaration(statement)) return statement.name ? [statement.name.text] : [];
        if (ts.isVariableStatement(statement)) return statement.declarationList.declarations.map((declaration) => declaration.name.getText(source));
        return [];
    });
}

const isRouteFile = (file: string) => file.startsWith(`${API}/`) && file.endsWith("/route.ts");
const isActionFile = (file: string) => file.startsWith(`${ACTIONS}/`);

export function entryPoints(sources: Sources): EntryPoint[] {
    const found: EntryPoint[] = [];
    for (const [file, code] of sources) {
        if (isRouteFile(file)) {
            const route = path.posix.relative(API, path.posix.dirname(file));
            for (const name of exportedNames(parse(file, code))) {
                if (HTTP_METHODS.includes(name)) found.push({ key: `${name} /api/${route}`, kind: "route", file, name, route });
            }
        } else if (isActionFile(file)) {
            for (const name of exportedNames(parse(file, code))) {
                found.push({ key: `${path.posix.relative(ACTIONS, file)} ${name}`, kind: "action", file, name, route: "" });
            }
        }
    }
    return found.sort((a, b) => a.key.localeCompare(b.key));
}

function hasInlineAction(source: ts.SourceFile): boolean {
    let inline = false;
    const visit = (node: ts.Node): void => {
        if (ts.isBlock(node) && node.statements.some(isUseServer)) inline = true;
        ts.forEachChild(node, visit);
    };
    visit(source);
    return inline;
}

/** The exports of a route or a file of actions `entryPoints` does not read, each with what to do. */
function hiddenExports(source: ts.SourceFile, serves: boolean): string[] {
    return source.statements.flatMap((statement) => {
        if (ts.isExportAssignment(statement) || hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) return ["export by name, not as the default"];
        if (ts.isExportDeclaration(statement)) return statement.isTypeOnly ? [] : ["declare an export where it is written, without a list and without a re-export"];
        if (!isExported(statement)) return [];
        if (serves && ts.isVariableStatement(statement)) return ["write an action as an exported async function"];
        if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) => !ts.isIdentifier(declaration.name))) return ["export each handler by its own name"];
        return [];
    });
}

/** Routes and actions in a place or a form `entryPoints` does not read, each with what to do. */
export function hiddenForms(sources: Sources): string[] {
    const odd = new Set<string>();
    for (const [file, code] of sources) {
        const isRoute = file.startsWith("app/") && /^route\.[cm]?[jt]sx?$/.test(path.posix.basename(file));
        if (isRoute && !isRouteFile(file)) odd.add(`${file}: put a route into app/api, in a file named route.ts`);
        if (file.startsWith("pages/")) odd.add(`${file}: the pages folder serves routes of its own, use app`);

        const namesServer = /["']use server["']/.test(code);
        if (!isRoute && !namesServer && !isActionFile(file)) continue;
        const source = parse(file, code);
        const serves = source.statements.some(isUseServer);
        if (isActionFile(file) && !serves) odd.add(`${file}: a file in app/actions starts with "use server", put a helper elsewhere`);
        if (!isActionFile(file) && serves) odd.add(`${file}: put Server Actions into app/actions`);
        if (namesServer && hasInlineAction(source)) odd.add(`${file}: move the inline "use server" into a file of app/actions`);
        if (isRoute || serves) for (const problem of hiddenExports(source, serves)) odd.add(`${file}: ${problem}`);
    }
    return [...odd].sort();
}
