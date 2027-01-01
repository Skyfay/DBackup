import { useRouter } from "./navigation";

interface LinkProps extends Omit<React.ComponentProps<"a">, "href"> {
    href: string;
    /** Takes the place of the open address in the history of the browser. */
    replace?: boolean;
    /** False keeps the page where it is scrolled to. */
    scroll?: boolean;
}

/** A link to a page of DBackup, which opens without loading the document again. */
export function Link({ href, replace, scroll, onClick, ...props }: LinkProps) {
    const router = useRouter();
    const open = (event: React.MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        // A new tab or window and a download stay with the browser.
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if ((props.target && props.target !== "_self") || props.download !== undefined) return;
        event.preventDefault();
        router[replace ? "replace" : "push"](href, { scroll });
    };
    return <a {...props} href={href} onClick={open} />;
}
