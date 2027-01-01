/**
 * Where a restored SQLite file may go, on the restore page: an operator keeps the folders of the
 * connection and changes the names, the platform admin restores into a folder that does not exist
 * yet and has the new file backed up from then on.
 */

import { expect, test, type Page } from "@playwright/test";
import { App, problemOf, unique, type Execution } from "../../support/app";
import { inApp, localDestination } from "../../support/backups";
import { paced, quietLimits } from "../../support/auth";
import { HOME, PASSWORD, newPerson, personBrowser, raw } from "../../support/tenants";

test.describe.configure({ mode: "serial" });

const tag = unique();
const folder = `/data/e2e/${tag}/sqlite`;
const connection = `${tag} shops`;
const operators = `Operators ${tag}`;
const operator = { name: "Olga Operator", email: `${tag}@operator.e2e.dbackup.test`, password: PASSWORD };

let sourceId = "";
let destinationId = "";
let backup: Execution;

const rowsOf = async (file: string) => (await inApp(`sqlite3 '${file}' 'SELECT name FROM owner'`)).trim();
const write = (file: string, name: string) => inApp(`mkdir -p "$(dirname '${file}')" && sqlite3 '${file}' "CREATE TABLE IF NOT EXISTS owner (name text); DELETE FROM owner; INSERT INTO owner VALUES ('${name}');" && chown -R --reference=/data /data/e2e`);

/** The entry of a backup the way the address of the restore page carries it, as `encodeUrlPayload` of the app writes it. */
const payloadOf = (file: unknown) => encodeURIComponent(Buffer.from(JSON.stringify(file)).toString("base64"));

/** Opens the restore page of the backup and picks the connection it came from. */
async function openRestore(page: Page, app: App): Promise<void> {
    const file = (await app.files(destinationId)).find((entry) => entry.path === backup.path);
    expect(file, `${backup.path} on the destination`).toBeTruthy();
    await page.goto(`/dashboard/backups/restore?destinationId=${destinationId}&file=${payloadOf(file)}`);
    await page.getByRole("combobox", { name: "Server to restore into" }).click();
    await page.getByRole("option", { name: new RegExp(`^${connection}`) }).click();
}

/** Starts the restore the page is set to and waits for its run. */
async function startRestore(page: Page): Promise<void> {
    await page.getByRole("button", { name: /^Restore \d databases?$/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: /^Restore \d databases?$/ }).click();
    await page.waitForURL(/\/dashboard\/history\/run\?id=/);
    await expect(page.getByText("Done", { exact: true }).first()).toBeVisible({ timeout: 3 * 60_000 });
}

test.afterAll(quietLimits);

test("a connection with two files of one name, its backup and an operator", async ({ page }) => {
    const app = new App(page.request);
    await write(`${folder}/shop.db`, "first");
    await write(`${folder}/app2/shop.db`, "second");
    await write(`${folder}/orders.db`, "orders");
    sourceId = await app.connection({
        name: connection,
        type: "database",
        adapterId: "sqlite",
        config: { mode: "local", databases: [{ name: "shop.db", path: `${folder}/shop.db` }, { name: "app2-shop.db", path: `${folder}/app2/shop.db` }] },
    });
    destinationId = await localDestination(app, tag);
    const job = await app.job(`${tag} shops nightly`, sourceId, [destinationId], await app.vaultKey());
    backup = await app.backUp(job.id);
    expect(backup.status, problemOf(backup)).toBe("Success");

    await page.goto("/dashboard/users?tab=groups");
    await page.getByRole("button", { name: "New group", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "New group" });
    await dialog.getByRole("button", { name: /^Operator/ }).click();
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(operators);
    await dialog.getByRole("button", { name: "Create group" }).click();
    await expect(dialog).toBeHidden();
    await newPerson(page, operator, HOME, operators);
});

test("an operator restores beside the original and into no other folder", async ({ browser }) => {
    await paced("/sign-in/email");
    const { context, page } = await personBrowser(browser, operator.email, operator.password);
    try {
        await openRestore(page, new App(page.request));
        const first = page.getByRole("textbox", { name: `File name for shop.db in ${folder}/`, exact: true });
        const second = page.getByRole("textbox", { name: `File name for app2-shop.db in ${folder}/app2/`, exact: true });
        await expect(second).toHaveValue("shop.db");
        await expect(page.getByText("The shop.db in the folder app2. The other shop.db is not touched.")).toBeVisible();

        await test.step("a file the connection does not save is refused before the click", async () => {
            await first.fill("orders.db");
            await expect(page.getByText("orders.db is already there and not part of this connection.", { exact: false })).toBeVisible();
            await expect(page.getByRole("button", { name: "Restore 2 databases" })).toBeDisabled();
        });

        await test.step("and through the API, like any other folder", async () => {
            for (const targetPath of [`${folder}/orders.db`, `/data/e2e/${tag}/elsewhere/shop.db`]) {
                const answer = await raw(page.request, "post", `/api/storage/${destinationId}/restore`, {
                    file: backup.path, targetSourceId: sourceId, overwriteUnsavedFiles: true, databaseMapping: [{ originalName: "shop.db", targetPath, selected: true }],
                });
                expect(answer.status, JSON.stringify(answer.body)).toBe(403);
            }
        });

        await first.fill("shop.db");
        await second.fill("shop-copy.db");
        await write(`${folder}/shop.db`, "damaged");
        await write(`${folder}/app2/shop.db`, "changed");
        await startRestore(page);
    } finally {
        await context.close();
    }
    expect(await rowsOf(`${folder}/shop.db`)).toBe("first");
    expect(await rowsOf(`${folder}/app2/shop-copy.db`)).toBe("second");
    expect(await rowsOf(`${folder}/app2/shop.db`)).toBe("changed");
    expect(await rowsOf(`${folder}/orders.db`)).toBe("orders");
});

test("the platform admin restores into a new folder and has the file backed up from then on", async ({ page }) => {
    const target = `/data/e2e/${tag}/restored/app2/shop.db`;
    const app = new App(page.request);
    await openRestore(page, app);
    await page.getByRole("checkbox", { name: "Restore shop.db", exact: true }).uncheck();
    await page.getByRole("textbox", { name: "Path for app2-shop.db on the server", exact: true }).fill(target);
    await expect(page.getByText(`The folder /data/e2e/${tag}/restored/app2 is created.`)).toBeVisible();
    await page.getByRole("checkbox", { name: /^Back up the new file from now on/ }).check();
    await startRestore(page);

    expect(await rowsOf(target)).toBe("second");
    const saved = (await app.get<{ id: string; config: string | { databases: { path: string }[] } }[]>("/api/adapters?type=database")).find((entry) => entry.id === sourceId)!;
    const config = typeof saved.config === "string" ? JSON.parse(saved.config) as { databases: { path: string }[] } : saved.config;
    expect(config.databases.map((entry) => entry.path)).toEqual([`${folder}/shop.db`, `${folder}/app2/shop.db`, target]);
});
