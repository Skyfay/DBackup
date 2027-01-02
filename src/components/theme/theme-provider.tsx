import { ThemeProvider as NextThemesProvider } from "next-themes";

/** The theme of the viewer. The document has it on before this runs, see `theme-script.ts`. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
    return (
        // Its own script is for a page rendered on a server. Marked as data, no browser runs it.
        <NextThemesProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange scriptProps={{ type: "application/json" }}>
            {children}
        </NextThemesProvider>
    );
}
