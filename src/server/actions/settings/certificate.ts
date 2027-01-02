import { z } from "zod";
import { checkPermission } from "@/lib/auth/access-control";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { logger } from "@/lib/logging/logger";
import { userMessage } from "@/lib/logging/user-message";
import * as certificateService from "@/services/system/certificate-service";
import { AUDIT_ACTIONS, AUDIT_RESOURCES } from "@/lib/core/audit-types";
import { auditService } from "@/services/audit-service";
import { certificateChanges, certificateSnapshot, SETTINGS_AREAS } from "@/services/system/settings-audit";
import { PLATFORM_LOG } from "@/services/system/settings-save";

const log = logger.child({ action: "certificate" });

const MISSING = "Certificate and private key are required.";
const PemSchema = z.string(MISSING).min(1, MISSING).refine((text) => Buffer.byteLength(text) <= 1024 * 1024, "File too large. Maximum size is 1 MB.");
const FilesSchema = z.object({ certificate: PemSchema, privateKey: PemSchema }, MISSING);

/**
 * Uploads a custom TLS certificate and private key, the text of both PEM files.
 * Requires SETTINGS.WRITE permission.
 */
export async function uploadCertificate(files: { certificate: string; privateKey: string }) {
  const user = await checkPermission(PERMISSIONS.SETTINGS.WRITE);

  const parsed = FilesSchema.safeParse(files);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" };

  try {
    const before = certificateSnapshot(certificateService.getCertificateInfo());
    certificateService.uploadCertificate(parsed.data.certificate, parsed.data.privateKey);

    log.info("Custom TLS certificate uploaded via Settings UI");
    // What the certificate says about itself, the key only as changed.
    await auditService.log(user.id, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.SYSTEM, {
      area: SETTINGS_AREAS.CERTIFICATE,
      changes: certificateChanges(before, certificateSnapshot(certificateService.getCertificateInfo())),
    }, undefined, PLATFORM_LOG);
    return {
      success: true,
      message: "Certificate uploaded successfully. Restart DBackup to apply the new certificate.",
    };
  } catch (error) {
    return { success: false, error: userMessage(error, "The certificate could not be saved. The server log has the details.", log, "Failed to upload certificate") };
  }
}

/**
 * Regenerates the self-signed TLS certificate.
 * Requires SETTINGS.WRITE permission.
 */
export async function regenerateCertificate() {
  const user = await checkPermission(PERMISSIONS.SETTINGS.WRITE);

  try {
    const before = certificateSnapshot(certificateService.getCertificateInfo());
    certificateService.regenerateSelfSignedCert();

    log.info("Self-signed TLS certificate regenerated via Settings UI");
    await auditService.log(user.id, AUDIT_ACTIONS.UPDATE, AUDIT_RESOURCES.SYSTEM, {
      area: SETTINGS_AREAS.CERTIFICATE,
      changes: certificateChanges(before, certificateSnapshot(certificateService.getCertificateInfo())),
    }, undefined, PLATFORM_LOG);
    return {
      success: true,
      message: "Self-signed certificate regenerated. Restart DBackup to apply.",
    };
  } catch (error) {
    return { success: false, error: userMessage(error, "The certificate could not be regenerated. The server log has the details.", log, "Failed to regenerate certificate") };
  }
}
