import { createHash } from "node:crypto";

import { THEME_SCRIPT } from "@/lib/core/theme-script";

const themeScript = `'sha256-${createHash("sha256").update(THEME_SCRIPT).digest("base64")}'`;

/**
 * The pages load only DBackup's own scripts, styles, images and fonts. The one script inside a
 * document is the theme, allowed by its hash, so no other text that gets into a page ever runs. Only
 * the dev server needs more, for its fast refresh. Styles stay open to `'unsafe-inline'`, since the
 * components set them on their elements. No plugin objects, no `<base>` pointing elsewhere, no form
 * posting to another site and no other site framing a page.
 */
export const CONTENT_SECURITY_POLICY = [
    "default-src 'self'",
    `script-src 'self' ${process.env.NODE_ENV === "production" ? themeScript : "'unsafe-inline' 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
].join("; ");
