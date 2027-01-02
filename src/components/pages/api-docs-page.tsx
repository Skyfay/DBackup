import { ApiReferenceReact } from "@scalar/api-reference-react";
import "@scalar/api-reference-react/style.css";

/** The API reference of this instance, from the document the server hands out beside it. */
export function ApiDocsPage() {
    return (
        <div style={{ height: "100vh" }}>
            <ApiReferenceReact
                configuration={{
                    url: "/openapi.yaml",
                    theme: "default",
                    // Keeps the name of the tab the document came with.
                    metaData: { title: document.title },
                    defaultHttpClient: {
                        targetKey: "shell",
                        clientKey: "curl",
                    },
                    agent: {
                        disabled: true,
                    },
                }}
            />
        </div>
    );
}
