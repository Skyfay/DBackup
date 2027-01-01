/**
 * The rights the code of an entry point names: in the handler itself, in what it calls inside its
 * file, and in the guards and constants it imports. A right that only a service names is not found,
 * the service is not where who gets in is decided.
 */
import path from "path";
import ts from "typescript";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { isServerRouteFile, parse, routePath, serverRoutes, type EntryPoint, type Sources } from "./inventory";

/** Where guards live. An import from anywhere else is followed only to a constant that names rights. */
const GUARDS = /^(lib\/(auth|server)|server)\//;
/** They name every right there is, to list or to store them, which decides nothing for one caller. */
const LISTS = new Set(["lib/auth/permissions.ts", "lib/auth/owner-permissions.ts", "lib/auth/access-control.ts"]);
/** The sign-in library, whose hooks judge its own endpoints and no entry point that reads a session. */
const SIGN_IN_LIBRARY = "lib/auth/index.ts";

interface Declaration {
    node: ts.Node;
    file: string;
    /** A value without any code in it, like a right under a name of its own. */
    isConstant: boolean;
}

interface Module {
    declarations: Map<string, Declaration>;
    /** The file and the name an imported name stands for. */
    imports: Map<string, { file: string; name: string }>;
}

/** The path inside `src` an import points to, null for a package. */
function resolve(sources: Sources, from: string, specifier: string): string | null {
    const base = specifier.startsWith("@/") ? specifier.slice(2) : specifier.startsWith(".") ? path.posix.join(path.posix.dirname(from), specifier) : null;
    return base === null ? null : [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((file) => sources.has(file)) ?? null;
}

/** Whether a declaration holds a function, like a service does. */
function holdsCode(node: ts.Node): boolean {
    return ts.isFunctionLike(node) || Boolean(ts.forEachChild(node, (child) => holdsCode(child) || undefined));
}

function read(sources: Sources, file: string): Module {
    const found: Module = { declarations: new Map(), imports: new Map() };
    for (const statement of parse(file, sources.get(file) ?? "").statements) {
        if (ts.isFunctionDeclaration(statement) && statement.name) found.declarations.set(statement.name.text, { node: statement, file, isConstant: false });
        if (ts.isVariableStatement(statement)) {
            for (const declaration of statement.declarationList.declarations) {
                if (ts.isIdentifier(declaration.name)) found.declarations.set(declaration.name.text, { node: declaration, file, isConstant: !holdsCode(declaration) });
            }
        }
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
        const target = resolve(sources, file, statement.moduleSpecifier.text);
        const named = statement.importClause?.namedBindings;
        if (!target || !named || !ts.isNamedImports(named)) continue;
        for (const element of named.elements) found.imports.set(element.name.text, { file: target, name: (element.propertyName ?? element.name).text });
    }
    return found;
}

/** The right an expression like `PERMISSIONS.JOBS.READ` stands for. */
function rightOf(node: ts.PropertyAccessExpression): string | undefined {
    if (!ts.isPropertyAccessExpression(node.expression) || node.expression.expression.getText() !== "PERMISSIONS") return undefined;
    const area = (PERMISSIONS as Record<string, Record<string, string>>)[node.expression.name.text];
    return area?.[node.name.text];
}

/** Whether a name is that of a member, like the method of a service, which a function of the file may share by chance. */
const isMember = (node: ts.Identifier) => (ts.isPropertyAccessExpression(node.parent) || ts.isPropertyAssignment(node.parent)) && node.parent.name === node;

/** Makes a search over these sources, which reads every file once. */
export function codeRights(sources: Sources): (entry: Pick<EntryPoint, "file" | "name" | "route">) => string[] {
    const modules = new Map<string, Module>();
    const moduleOf = (file: string) => {
        if (!modules.has(file)) modules.set(file, read(sources, file));
        return modules.get(file) as Module;
    };

    return ({ file: start, name, route }) => {
        const rights = new Set<string>();
        const seen = new Set<Declaration>();
        const follow = (file: string, called: string) => {
            const found = moduleOf(file);
            const own = found.declarations.get(called);
            if (own) return visit(own);
            const from = found.imports.get(called);
            if (!from || LISTS.has(from.file) || from.file === SIGN_IN_LIBRARY) return;
            const imported = moduleOf(from.file).declarations.get(from.name);
            if (imported && (GUARDS.test(from.file) || imported.isConstant)) visit(imported);
        };
        const visit = (declaration: Declaration) => {
            if (seen.has(declaration)) return;
            seen.add(declaration);
            const walk = (node: ts.Node): void => {
                const right = ts.isPropertyAccessExpression(node) ? rightOf(node) : undefined;
                if (right) rights.add(right);
                if (ts.isIdentifier(node) && !isMember(node)) follow(declaration.file, node.text);
                ts.forEachChild(node, walk);
            };
            walk(declaration.node);
        };
        if (isServerRouteFile(start)) {
            for (const { method, url, node } of serverRoutes(parse(start, sources.get(start) ?? ""))) {
                if (method === name && routePath(url) === route) visit({ node, file: start, isConstant: false });
            }
        } else {
            follow(start, name);
        }
        return [...rights].sort();
    };
}
