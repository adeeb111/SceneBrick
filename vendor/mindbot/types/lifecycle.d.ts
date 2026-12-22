export type SourceState = 'live' | 'forgotten';
/** Where a file's study stands (plan P2): waiting, being read, read in part, read whole, not studied, or failed. */
export type StudyState = 'queued' | 'studying' | 'partial' | 'completed' | 'blocked' | 'failed';
export interface SourceStatus {
    path: string;
    state: SourceState;
    /** the content hash it was learned (or forgotten) at */
    hash?: string;
    /** when a cap cut it: how much was read, of how much, in characters (or bytes for a file too big to open) */
    read?: {
        n: number;
        m: number;
        unit: 'characters' | 'bytes';
    };
    /** stores a forget has not yet reached; retried each turn */
    pending?: string[];
    /** where its study stands, once study has been looked at in this session */
    study?: StudyState;
    at: number;
}
/** What admitting a document found: new, unchanged, changed (what was learned from the old version must go), or
 *  refused (forgotten, under a forgotten folder, or a forget still under way). */
export type Admit = 'new' | 'same' | 'changed' | 'refused';
/** Where the ledger is kept, under the namespace (ledger.ts, loaded when first needed). */
export declare const LEDGER_KEY = "life.sources";
export declare function hashText(units: readonly {
    text: string;
}[] | string): string;
/** A document's version, by its content: what every store and every cache compares to tell an edit. */
export declare function docVersion(d: {
    rev?: string;
    modified?: number;
    version?: string;
    units: readonly {
        text: string;
    }[];
}): string;
/** A source's identity: a Windows path ("C:\\Docs\\a.txt", or any with a backslash) is the same file
 *  in any case and with either separator; any other path is itself (on Linux, A.txt and a.txt are two files). */
export declare function sourceKey(path: string): string;
/** Whether a path is the folder or under it ('/' or '\' after it). */
export declare function under(path: string, folder: string): boolean;
export declare const readLimitMs: (sp?: string) => number;
export declare function setReadLimit(seconds?: number, sp?: string): void;
/** A stage read only part of a document (a size, time or memory cap): `n` of `m` characters. */
export declare function noteCut(path: string, n: number, m: number): void;
/** The cuts noted since the last call in a namespace (the current one unless named), and forgets them. */
export declare function takeCuts(name?: string): [string, number, number][];
/** "I read only the first 262,144 of 400,000 characters of big.txt." for a cut source, or ''. */
export declare function cutLine(s: SourceStatus | undefined, name: string): string;
/** One source's row in the kept ledger. */
export type LedgerRow = {
    h?: string;
    u?: 1;
    f?: 1;
    t: number;
    r?: [number, number, 0 | 1];
    p?: string[];
};
/** The rows of a kept ledger in their one shape: rows that are not rows are left out. */
export declare function ledgerRows(raw: unknown): Record<string, LedgerRow>;
/** A row as what the app is told of its source. */
export declare const rowStatus: (path: string, r: LedgerRow) => SourceStatus;
/** The sources a kept ledger lists, read from what is kept alone ([] when none or unreadable). */
export declare function keptSources(raw: string | null): SourceStatus[];
