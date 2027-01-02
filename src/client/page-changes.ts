/** Who reads the data of the page that shows, told when an action changed something. */
const readers = new Set<() => void>();

/** Calls `reader` after every change until the returned function is called. */
export function onPagesChanged(reader: () => void): () => void {
    readers.add(reader);
    return () => void readers.delete(reader);
}

/** Says that the data of the pages changed, so whoever shows some of it reads it again. */
export function pagesChanged(): void {
    for (const reader of readers) reader();
}
