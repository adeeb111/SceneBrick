import type { Kept } from './space';
export declare const STORE = "pages";
/** The store of the fact table's pages for a namespace: `kept` itself, or IndexedDB in a browser when `own` (the
 *  app's own store) is not given. */
export declare function pagesFor(name: string, kept: Kept, own: boolean): Kept;
/** The pages read into memory (only where they are kept in IndexedDB). */
export declare function pagesReady(name: string, kept: Kept, own: boolean): Promise<void>;
/** Lets go of a namespace's pages in memory (a forget): the next read opens the database again, empty once it was
 *  deleted. Waits for writes already started, so none lands after the delete. */
export declare function dropPages(name: string): Promise<void>;
/** Every write of the namespace's pages is in IndexedDB. */
export declare function pagesSaved(name: string): Promise<void>;
/** Every write of the fact pages started so far has landed or failed, waited for at most `ms`: a turn's reply
 *  comes after what it learned is in IndexedDB, as a batched store is flushed at the end of each turn (review 1,
 *  H2-14). Never throws; a failure is still counted for saved(). */
export declare function pagesSettled(ms?: number): Promise<void>;
