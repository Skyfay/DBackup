import type { Viewer } from "@/lib/auth/access-control";
import { getProfileModel } from "@/services/user/profile-model";

/** The own profile. */
export async function profilePage(viewer: Viewer) {
    const { permissions, isPlatformAdmin, tenantId, allTenants } = viewer;
    return { props: { model: await getProfileModel(viewer.id, { permissions, isPlatformAdmin, tenantId, allTenants }) } };
}
