/** A module that holds things in memory between turns registers how to let them go when the namespace changes. */
export declare const onSpace: (reset: () => void) => (() => void);
export declare const nsOf: (name: string) => string;
/** The key prefix for a namespace, by its other name. */
export declare const spaceName: (name: string) => string;
/** The current namespace's name as given (space() is that name written as a prefix). */
export declare const spaceGiven: () => string;
export declare const setSpace: (name: string) => void;
/** The prefix a name's keys were kept under before audit MB-A22, when it differs from today's; null when it doesn't. */
export declare const oldPrefixOf: (name: string) => string | null;
/** Whether an old prefix may have been shared by two names, so its keys can't be given to either. */
export declare const sharedOldPrefix: (prefix: string) => boolean;
/** The old prefixes whose keys wait in quarantine in the current store (each could have been one of two names). */
export declare function quarantined(): string[];
/** Gives what waits in quarantine under an old prefix to one name, the app's or the person's decision: its keys move
 *  under that name, never over a key it already has. */
export declare function claimQuarantined(oldPrefix: string, name: string): number;
export declare const space: () => string;
export declare class Revoked extends Error {
    constructor();
}
/** Sets (or clears) the signal of the turn that holds the line. */
export declare const authorize: (signal: AbortSignal | undefined) => void;
/** Throws when the turn that holds the line was stopped. Long loops call it between steps. */
export declare const checkpoint: () => void;
/** The signal of the turn that holds the line, for work that can be told to stop (a host call, a worker). */
export declare const turnSignal: () => AbortSignal | undefined;
/** Lets go of everything modules hold in memory for the namespace, as a change of namespace does (forget.ts, after
 *  what the namespace kept was cleared). Each reset runs even when another fails. */
export declare const letGo: () => void;
interface Kept {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
    removeItem(k: string): void;
    keys(): string[];
    clear(): void;
}
/** Where an app keeps what MindBot keeps until forgotten, instead of the browser's localStorage: for a Node host, a
 *  file on disk (src/node.ts sqliteStorage), so long-term memory does not sit in RAM. `keys(prefix)` lists the keys
 *  that start with prefix. */
export interface KeptStore {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
    removeItem(k: string): void;
    keys(prefix: string): string[];
    /** Runs several writes as one: all land or none (a SQLite transaction). Optional; batched.ts uses it for a flush. */
    atomic?(writes: () => void): void;
    /** Gives back the disk space of what was deleted, when there is enough of it; how many bytes. Asked in a quiet spell. */
    compact?(): number;
}
/** Sets the store the current MindBot keeps things in (index.ts, at the start of each of its turns). */
/** The store set now (undefined: localStorage), so a step can put it back after working in another. */
export declare const currentStore: () => KeptStore | undefined;
export declare const setStore: (store: KeptStore | undefined, keepSession?: boolean) => void;
export declare const readFailed: () => boolean;
export declare const clearReadFailed: () => void;
/** Notes a read that failed (memory.ts, reading a part around another check). */
export declare const markReadFailed: () => void;
/** Holds the turn's writes (1), or ends the hold (0): what it was (0 none, 1 held, 2 a write let go). */
export declare const hold: (h?: number) => number;
/** Kept until forgotten (the store the app gave, or the browser's localStorage, under this namespace). */
export declare const local: Kept;
export declare const setTalk: (name: string) => void;
export declare const session: Kept;
/** Kept until forgotten, always under one named namespace, whichever namespace is current. For work that runs
 *  between turns (indexing in the background), when another MindBot may have set its own namespace meanwhile.
 *  `store`: that MindBot's own store, when its app gave one. */
export declare const localIn: (name: string, store?: KeptStore, between?: boolean) => Kept;
/** As localIn, for a namespace already written as a prefix (space(), spaceName()): it is not written out again, since
 *  "~" is escaped too and a prefix written twice is another namespace. */
export declare const localAt: (prefix: string, store?: KeptStore) => Kept;
export type { Kept };
