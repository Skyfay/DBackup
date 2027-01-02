import { remoteActions } from "@/client/remote-actions";
import type * as actions from "@/server/actions/settings/certificate";

const { call } = remoteActions<typeof actions>("settings/certificate");

export const uploadCertificate = call("uploadCertificate");
export const regenerateCertificate = call("regenerateCertificate");
