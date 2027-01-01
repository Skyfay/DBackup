import type { Metadata } from "next";
import { InvitationPage } from "@/components/pages/invitation-page";
import { invitationPage } from "@/server/pages/invitation";

/** The name of the browser tab, which the root layout ends with the name of the instance. */
export const metadata: Metadata = { title: "Invitation" };

interface InvitePageProps {
    searchParams: Promise<{ token?: string | string[] }>;
}

/** The page of an invitation link, sent whole with the document. */
export default async function InvitePage({ searchParams }: InvitePageProps) {
    return <InvitationPage initial={(await invitationPage(await searchParams)).props} />;
}
