"use client";

import { useEffect, useState } from "react";
import { DOCS_URL, GITHUB_REPO } from "@/lib/content";
import { fetchWithCache } from "@/lib/github";
import { LATEST_SHIPPED, isNewerTag } from "@/lib/latest-release";

const CACHE_KEY = "dbackup-gh-latest-release";
const CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * The latest stable release on GitHub (releases/latest leaves out prereleases), when it is newer
 * than the newest release on the roadmap: its tag and its entry on the changelog page. Null while
 * loading, when GitHub does not answer, and when the roadmap is up to date.
 */
export function useNewerRelease(): { tag: string; href: string } | null {
  const [release, setRelease] = useState<{ tag: string; href: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchWithCache<{ tag_name: string }>(CACHE_KEY, `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, CACHE_TTL_MS)
      .then(({ tag_name: tag }) => {
        if (!cancelled && LATEST_SHIPPED.version && isNewerTag(tag, LATEST_SHIPPED.version)) {
          setRelease({ tag, href: `${DOCS_URL}/changelog#${tag}` });
        }
      })
      .catch(() => {
        // GitHub unreachable or rate-limited: the roadmap's release stays.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return release;
}
