import { useEffect } from "react";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { MapPinOff, RotateCw, TriangleAlert } from "lucide-react";
import { Link } from "@/client/link";
import { PageProblem, PageProblemScreen } from "@/components/layout/page-problem";
import { Button } from "@/components/ui/button";
import { wrapError } from "@/lib/logging/errors";
import { logger } from "@/lib/logging/logger";

const log = logger.child({ component: "error-pages" });

/** What both error pages say and offer. Try again loads the page anew, its data included. */
function useProblem({ error, reset }: ErrorComponentProps) {
    const router = useRouter();
    const queries = useQueryErrorResetBoundary();
    useEffect(() => {
        log.error("A page failed", {}, wrapError(error));
    }, [error]);

    const tryAgain = () => {
        queries.reset();
        reset();
        void router.invalidate();
    };
    return {
        children: "Try again. If it keeps failing, the log of DBackup names the cause.",
        actions: (
            <>
                <Button onClick={tryAgain}>
                    <RotateCw />
                    Try again
                </Button>
                <Button variant="outline" asChild>
                    <Link href="/dashboard">Go to the overview</Link>
                </Button>
            </>
        ),
    };
}

/**
 * An error outside a page of the dashboard, like on the login page or in the frame of the
 * dashboard itself, on a page of its own.
 */
export function AppError(props: ErrorComponentProps) {
    return (
        <PageProblemScreen>
            <PageProblem icon={TriangleAlert} title="Something went wrong" className="w-full max-w-lg" {...useProblem(props)} />
        </PageProblemScreen>
    );
}

/** A page of the dashboard that failed, shown inside the frame, so the sidebar still leads to every other page. */
export function DashboardError(props: ErrorComponentProps) {
    return <PageProblem icon={TriangleAlert} title="This page could not be loaded" {...useProblem(props)} />;
}

/** Any address no page answers, like an old bookmark or a typo. */
export function NotFound() {
    return (
        <PageProblemScreen>
            <PageProblem
                icon={MapPinOff}
                title="This page does not exist"
                className="w-full max-w-lg"
                actions={
                    <Button asChild>
                        <Link href="/dashboard">Go to the overview</Link>
                    </Button>
                }
            >
                The address may be old or mistyped.
            </PageProblem>
        </PageProblemScreen>
    );
}
