import type { Metadata } from "next";
import { ExplorerPage } from "@/components/pages/explorer-pages";

/** The name of the browser tab, which the root layout ends with the name of the instance. */
export const metadata: Metadata = { title: "Database Explorer" };

export default ExplorerPage;
