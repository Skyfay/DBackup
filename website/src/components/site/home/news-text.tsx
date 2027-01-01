"use client";

import type { ReactNode } from "react";
import { shortVersion } from "@/lib/latest-release";
import { useNewerRelease } from "@/lib/use-newer-release";
import { useI18n } from "@/i18n/provider";

/**
 * The link of the New pill: the newest release on the roadmap, built into the page, or a newer
 * stable release from GitHub once the browser has asked for it.
 */
export function NewsLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const newer = useNewerRelease();
  return (
    <a href={newer?.href ?? href} target="_blank" rel="noreferrer" className={className}>
      {children}
    </a>
  );
}

/** The text of the New pill, the roadmap's line until GitHub names a newer release. */
export function NewsText({ fallback }: { fallback: string }) {
  const { t } = useI18n();
  const newer = useNewerRelease();
  return <>{newer ? t("hero.newsRelease", { version: shortVersion(newer.tag) }) : fallback}</>;
}
