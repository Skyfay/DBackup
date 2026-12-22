/**
 * Lint Guard: the website names the latest release.
 *
 * The roadmap of the website and the New pill on its home page read the releases from
 * `SHIPPED_ITEMS` in `website/src/lib/roadmap.ts`, a list kept by hand. After 5.0.0 the site
 * still announced 4.0 because nobody added the entry, so this guard fails as soon as the latest
 * minor or major release is not the first entry of the list, and checks that every changelog link
 * of the list points at a heading that exists.
 *
 * Releases up to v5.1.0 are written out in `docs/changelog.md`. Later ones are GitHub releases the
 * changelog page loads in the browser, under the tag as anchor (`#v5.2.0`), and their version
 * comes from package.json once the release pull request sets it.
 *
 * Run with: pnpm test tests/unit/lint-guards/website-latest-release.test.ts
 */

import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";

const ROOT = path.resolve(__dirname, "../../..");
const changelog = fs.readFileSync(path.join(ROOT, "docs/changelog.md"), "utf-8");
const roadmap = fs.readFileSync(path.join(ROOT, "website/src/lib/roadmap.ts"), "utf-8");
const packageVersion: string = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf-8")).version;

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

/** The latest minor or major release: the newest of the changelog and a stable x.y.0 in package.json. */
function latestRelease(): { version: string; anchor: string } | undefined {
    const written = headings.find((h) => /^v\d+\.\d+\.0$/.test(h.version));
    const current = `v${packageVersion}`;
    if (/^v\d+\.\d+\.0$/.test(current) && (!written || isNewer(current, written.version))) {
        return { version: current, anchor: current };
    }
    return written;
}

const shippedBlock = roadmap.slice(roadmap.indexOf("export const SHIPPED_ITEMS"));
const shippedVersions = [...shippedBlock.matchAll(/version: "(v[^"]+)"/g)].map((m) => m[1]);
const shippedAnchors = [...shippedBlock.matchAll(/changelogAnchor:\s*"([^"]+)"/g)].map((m) => m[1]);

describe("Lint Guard: latest release on the website", () => {
    it("starts the shipped list of the website with the latest minor or major release", () => {
        const latest = latestRelease();
        expect(latest, "docs/changelog.md has no release heading").toBeDefined();
        expect(
            shippedVersions[0],
            `Add ${latest!.version} at the top of SHIPPED_ITEMS in website/src/lib/roadmap.ts, ` +
                `with changelogAnchor "${latest!.anchor}" and its text under roadmap.shipped in both message files`
        ).toBe(latest!.version);
    });

    it("links every shipped release to a heading of the changelog", () => {
        const known = new Set(headings.map((h) => h.anchor));
        // A GitHub release after v5.1.0 has its tag as anchor on the changelog page.
        const isLoadedRelease = (anchor: string) => /^v\d+\.\d+\.\d+$/.test(anchor) && isNewer(anchor, "v5.1.0");
        expect(shippedAnchors.length).toBeGreaterThan(0);
        expect(shippedAnchors.filter((anchor) => !known.has(anchor) && !isLoadedRelease(anchor))).toEqual([]);
    });
});
