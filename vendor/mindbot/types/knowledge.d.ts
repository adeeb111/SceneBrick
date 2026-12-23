import type { Doc } from './find';
export interface Src {
    path: string;
    name: string;
    where: string; /** the version of its file it was read from (lifecycle.ts docVersion) */
    rev?: string;
}
export interface Fact3 extends Src {
    s: string;
    p: string;
    o: string; /** when its file was last changed (ms), when the file says */
    at?: number; /** the version of its file it was read from (lifecycle.ts docVersion) */
    rev?: string;
}
export interface Def extends Src {
    term: string;
    text: string;
}
export interface Quote extends Src {
    text: string;
    tags: string[];
}
export interface Know {
    at: number;
    facts: Fact3[];
    defs: Record<string, Def>;
    /** other files' definitions of a term, when they say something else (review 1, H1-7: a disagreement is shown, never
     *  settled by which file was read first) */
    also?: Record<string, Def[]>;
    /** names that recur (people, places, companies, characters): how often, in which files */
    names: Record<string, {
        n: number;
        files: string[];
        /** how often it comes up in each of `files` (in the same order): a forget takes off that file's count, so "comes up
         *  N times" is the same whichever way the file was forgotten */
        per?: number[];
    }>;
    /** names that go together, strongest first */
    near: Record<string, string[]>;
    quotes: Quote[];
    /** the files read as books (long prose), kept apart from your paperwork */
    books: string[];
    /** what a cap left out, said rather than silent: how many facts, quotes and names were not kept,
     *  and the files whose facts were not all kept (at most 50). A file read only in part is noted to the ledger too. */
    cut?: {
        facts: number;
        quotes: number;
        names: number;
        files: string[];
    };
}
/** The separator a CSV is written with: the one that splits the most of its first records into the same number of
 *  cells (two or more), read with quotes, so a comma inside a quoted or plain text cell of a semicolon file never wins
 *  by being on the first lines. Ties go to the order comma, semicolon, tab, bar. */
export declare function csvSeparator(lines: {
    where: string;
    text: string;
}[]): string;
/** The file's lines put back into records: a quoted cell that runs over several lines is one record, at the place of
 *  its first line. A quote never closed within 50 lines (or by the end) joins nothing: its first line is a record of
 *  its own and the lines after it are read again as lines. */
export declare function csvRecords(lines: {
    where: string;
    text: string;
}[], sep: string): {
    where: string;
    text: string;
}[];
/** One CSV line's cells: a quoted cell keeps its separators and line's quotes ("Acme, Inc." is one cell; "" is "). */
export declare function csvCells(line: string, sep: string): string[];
/** Everything learned from these files. `pause` yields to the app between files (the reading stays gentle). */
export declare function learnKnowledge(docs: Doc[], pause?: () => Promise<unknown>, now?: number): Promise<Know>;
/** Keeps what was learned. `only`: the files `k` was learned from, when not all of them (a host learning one folder
 *  again): what was learned from other files stays, and `k` takes the place of only those files' part (review 1,
 *  H1-43). Without it, `k` is everything learned. */
export declare function saveKnow(k: Know, o?: {
    only?: readonly string[];
    forget?: boolean;
    again?: boolean;
}): Promise<boolean>;
/** Reads what was learned into memory (once a session; Ask calls it before answering). */
export declare function loadKnow(): Promise<Know | null>;
export declare function know(): Know | null;
export declare function forgetKnow(): Promise<void>;
/** Takes one file out of what was learned across your files (forget.ts): its facts, definitions, quotes, and the
 *  names only it gave. Whether anything went. */
export declare function forgetKnowFrom(path: string): Promise<boolean>;
/** What was learned, without what came from the files `isIt` picks. */
export declare function withoutFiles(k: Know, isIt: (path: string) => boolean): Know;
/** `differ`: the files say different things of it; every one is shown with its file, none picked */
export interface Found {
    text: string;
    cites: Src[];
    differ?: boolean;
}
/** An answer from what Ask has learned, or null. Reads only questions of a few shapes: who or what someone or something
 *  is, what a word means, a fact about someone ("Sam Lee's phone", "the father of Ophelia"), everything about a name,
 *  where else a name comes up, and what your books say about something. */
export declare function askKnow(q: string, k?: Know | null): Found | null;
