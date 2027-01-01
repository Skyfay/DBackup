import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { workflowRef } from "../../../../scripts/toolbox/release.mjs";

describe("the release commands", () => {
    it("run the release tool at the ref the release workflow calls", () => {
        const workflow = fs.readFileSync(path.join(process.cwd(), ".github/workflows/release.yml"), "utf8");
        expect(workflowRef(workflow)).toBe("v1");
        expect(workflowRef("uses: Skyfay/Workflows/.github/workflows/release.yml@0123abc")).toBe("0123abc");
    });

    it("refuse a release workflow that does not call Skyfay Workflows", () => {
        expect(() => workflowRef("uses: ./.github/workflows/validate.yml")).toThrow(/does not call/);
    });
});
