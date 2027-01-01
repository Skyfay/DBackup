"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { onPagesChanged } from "@/client/page-changes";

/** Renders the page again after an action changed something, for what the page reads on the server. */
export function FollowChanges() {
    const router = useRouter();
    useEffect(() => onPagesChanged(() => router.refresh()), [router]);
    return null;
}
