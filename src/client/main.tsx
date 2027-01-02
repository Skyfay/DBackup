/** Starts the pages in the browser, in the document of `src/server/document.ts`. */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { createAppRouter } from "./router";
import "./globals.css";

createRoot(document.getElementById("app")!).render(
    <StrictMode>
        <RouterProvider router={createAppRouter()} />
    </StrictMode>,
);
