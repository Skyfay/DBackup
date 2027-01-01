import type { Metadata } from "next";
import { ExplorerServerPage } from "@/components/pages/explorer-pages";

/** The name of the browser tab, which the root layout ends with the name of the instance. */
export const metadata: Metadata = { title: "Server" };

export default ExplorerServerPage;
