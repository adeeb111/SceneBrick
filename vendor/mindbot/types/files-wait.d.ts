import type { Sources } from './chat-types';
export declare const LATE: unique symbol;
export declare const FILES_WAIT_MS = 4000;
export declare function waitMs(src: Sources): number;
/** Why this turn's files were not all searched, if they were not: they were too slow to load (late), could not be
 *  read (broke), or are still being read (reading). One answer for every step that words a reply with nothing. */
export declare function filesUnread(src: Sources): 'late' | 'broke' | 'reading' | undefined;
/** What a reply with nothing says when the files were not all searched. */
export declare function unreadText(u: 'late' | 'broke' | 'reading', src: Sources): string;
export declare const BROKE: unique symbol;
export type Broke = {
    [BROKE]?: {
        b: boolean;
    };
};
export declare const brokeWhy: (what: string, e: unknown) => string;
