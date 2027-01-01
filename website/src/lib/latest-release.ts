import { SHIPPED_ITEMS } from "@/lib/roadmap";

/** The newest release on the roadmap, what the site shows until GitHub answers or when it does not. */
export const LATEST_SHIPPED = SHIPPED_ITEMS.find((item) => item.version) ?? SHIPPED_ITEMS[0];

/** A tag `vX.Y.Z` as numbers, or null for anything else. */
function parts(tag: string): number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Whether tag `a` is a later version than tag `b`. */
export function isNewerTag(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The version the way the site writes it, 5.2 for v5.2.0 and 5.2.1 for v5.2.1. */
export function shortVersion(tag: string): string {
  return tag.replace(/^v/, "").replace(/\.0$/, "");
}
