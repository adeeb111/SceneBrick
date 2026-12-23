import type { Doc } from './find';
import type { Pages } from './stages/scholar.js';
/** What waits in memory at most: 24 files and about 512 thousand characters; past that, a file waits on disk. */
export declare const ROOM: {
    docs: number;
    chars: number;
};
/** The paths waiting on disk, oldest first. */
export declare function waiting(list: Pages): string[];
/** Puts a file in the queue: on disk always (a newer copy of the same file takes the older one's place), and in
 *  memory too while there is room and nothing waits on disk before it. Whether it was kept on disk; false only when
 *  the store refused the write, and then it waits in memory, past the room, rather than being lost. */
export declare function enqueue(pages: Pages, queued: Doc[], d: Doc, list?: Pages): boolean;
/** Brings files waiting on disk into memory, oldest first, while there is room; they stay on disk until studied.
 *  Each file's text is read from where it waits only now (fact-pages.ts holds none of them in memory). How
 *  many came in. */
export declare function refill(pages: Pages, queued: Doc[], list?: Pages): Promise<number>;
/** Takes files a pass has studied (or refused) off the disk queue, now and only now. How many went. */
export declare const settle: (pages: Pages, paths: string[], list?: Pages) => number;
/** Takes files off the disk queue (forgotten, gone, refused). How many went. */
export declare function dropWaiting(pages: Pages, match: (path: string) => boolean, list?: Pages): number;
/** One study pass over the waiting files (index.ts, on the turn line, the pages read): those held are studied
 *  (scholar-learned.ts), what it did not reach waits for the next pass ahead of anything newer, a file whose old
 *  version is still being taken back (`held`) waits too, and what it studied or what is refused leaves the disk queue.
 *  Study's module, for sources(). */
export declare function pass(pages: Pages, list: Pages, queued: Doc[], refused: (path: string) => boolean, held: (path: string) => boolean, idle: () => boolean): Promise<typeof import("./stages/scholar-learned.js")>;
