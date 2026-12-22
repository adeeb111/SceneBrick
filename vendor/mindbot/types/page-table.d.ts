import { type Item } from './contracts';
import type { Kept } from './space';
export type Engine = 'v1' | 'v2';
export declare const INDEX = "facts.index", PAGE = "facts.page.", DAMAGED = "facts.damaged.", JOURNAL = "facts.journal";
interface Index {
    v: 1;
    gen: number;
    dirty?: 1;
    pages: Record<string, number>;
    derived?: Record<string, 1>;
}
/** The parts of the table besides the two engines: what you told, by kind (developmental/paged-store.ts), and what
 *  study read in files (stages/scholar-learned.ts). */
export declare const TOLD_KINDS: readonly ['said', 'answers', 'life', 'glossary', 'pins', 'entities', 'lessons'];
export type Part = Engine | typeof TOLD_KINDS[number] | 'study';
/** Every row as kept says what kind of fact it is (F04): its standing, worked out from where it came from when not given. */
export declare const stood: <T extends Item>(r: T) => T;
/** The pages of the table in one namespace. Holds only its index in memory; every read goes to the store. Throws
 *  when there is no store to read (plain Node without one): callers keep what they have for the session. */
export declare class PageTable<R extends Item = Item> {
    protected readonly kept: Pick<Kept, 'getItem' | 'setItem' | 'removeItem' | 'keys'>;
    constructor(kept: Pick<Kept, 'getItem' | 'setItem' | 'removeItem' | 'keys'>);
    protected seen: {
        raw: string;
        ix: Index;
    } | null;
    protected own(): Index;
    protected index(): Index;
    /** Moves with every write, from any reader of the same namespace. */
    gen(): number;
    /** The index as kept, word for word: changes with every write, and with any change another reader of the namespace
     *  made to it (a reader holding pages in memory lets them go when it moves). */
    stamp(): string;
    protected aside(key: string, raw: string | null): void;
    protected page(key: string): R[];
    /** Pages that could not be read and were moved aside, kept for recovery. */
    damaged(): string[];
    protected write(given: Map<string, Item[]>): number;
    protected withDependents(changed: Map<string, Item[]>): Map<string, Item[]>;
    protected replay(gen: number): boolean;
    protected pages(engine?: Part): string[];
    /** The rows of one page, by its key ("said.417"): for the parts that find their own pages (paged-store.ts). */
    pageRows<T extends Item = R>(key: string): T[];
    /** Writes several pages, by key, as one change (journal, then pages, then a clean index); a page given no rows goes.
     *  Facts worked out from rows that go, go with them. The new generation. */
    writePages(changed: Map<string, Item[]>): number;
    /** The keys of the pages of one part ("said", "study", "v1") that hold rows. Reads the index only. */
    pageKeys(part: Part): string[];
    /** How many rows each page of the table holds (the index, as kept). */
    pageCounts(): Record<string, number>;
    /** How many rows (of one engine, or all). Reads the index only. */
    count(engine?: Part): number;
}
export {};
