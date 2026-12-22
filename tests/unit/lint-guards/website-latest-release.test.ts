/**
 * Lint Guard: the shipped releases on the website link to the changelog.
 *
 * The roadmap of the website lists shipped releases from `SHIPPED_ITEMS` in
 * `website/src/lib/roadmap.ts`, a list kept by hand. An entry for a release is optional, but every
 * changelog link of the list must point at a heading that exists.
 *
 * Releases up to v5.1.0 are written out in `docs/changelog.md`. Later ones are GitHub releases the
 * changelog page loads in the browser, under the tag as anchor (`#v5.2.0`).
 *
 * Run with: pnpm test tests/unit/lint-guards/website-latest-release.test.ts
 */

import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";

const ROOT = path.resolve(__dirname, "../../..");
const changelog = fs.readFileSync(path.join(ROOT, "docs/changelog.md"), "utf-8");
const roadmap = fs.readFileSync(path.join(ROOT, "website/src/lib/roadmap.ts"), "utf-8");

/** The anchor VitePress gives a heading, the same rules as its default slugify. */
function slugify(heading: string): string {
    return heading
        .replace(/&amp;/g, "&")
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f]/g, "")
        .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, "-")
        .replace(/-{2,}/g, "-")
        .replace(/^-+|-+$/g, "")
        .replace(/^(\d)/, "_$1")
        .toLowerCase();
}

const headings = [...changelog.matchAll(/^## (v\d+\.\d+\.\d+\S*) - .+$/gm)].map((m) => ({
    version: m[1],
    anchor: slugify(m[0].slice(3)),
}));

/** The parts of `vX.Y.Z`, to compare two versions. */
function parts(version: string): number[] {
    return version.replace(/^v/, "").split(".").map(Number);
}

function isNewer(a: string, b: string): boolean {
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
    return false;
}

const shippedBlock = roadmap.slice(roadmap.indexOf("export const SHIPPED_ITEMS"));
const shippedAnchors = [...shippedBlock.matchAll(/changelogAnchor:\s*"([^"]+)"/g)].map((m) => m[1]);

describe("Lint Guard: shipped releases on the website", () => {
    it("links every shipped release to a heading of the changelog", () => {
        const known = new Set(headings.map((h) => h.anchor));
        // A GitHub release after v5.1.0 has its tag as anchor on the changelog page.
        const isLoadedRelease = (anchor: string) => /^v\d+\.\d+\.\d+$/.test(anchor) && isNewer(anchor, "v5.1.0");
        expect(shippedAnchors.length).toBeGreaterThan(0);
        expect(shippedAnchors.filter((anchor) => !known.has(anchor) && !isLoadedRelease(anchor))).toEqual([]);
    });
});
