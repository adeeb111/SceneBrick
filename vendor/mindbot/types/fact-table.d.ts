import type { Item } from './contracts';
import { PageTable, type Engine } from './page-table';
import type { Fact as V2Fact } from './developmental/v2';
import type { Pair, Shown } from './names';
import type { ProseClaim } from './developmental/paragraphs';
export { TOLD_KINDS, stood, type Part, type Engine } from './page-table';
/** One fact as kept: an Item, the source it came from (`src`, the key a forget uses) and the engine that learned it. */
export interface FactRow extends Item {
    engine: Engine;
    src: string;
    /** v1: the line the fact was read from, and the file's name */
    evidence?: string;
    file?: string;
    /** v2: the research engine's own fact, kept whole */
    v2?: V2Fact;
    /** v2: order of learning (the engine reads its facts back in this order) */
    n?: number;
    /** v1: which reader wrote it, when not store.ts ('knowledge': knowledge.ts, rows of spreadsheets, who is whose,
     *  places). Each reader replaces only its own rows of a source; a forget of the source takes them all. */
    via?: 'knowledge';
}
/** Pages per engine. */
export declare const BUCKETS = 256;
/** The one-time move of the research engine's facts out of its snapshot (developmental/fact-store.ts). */
export declare const V2_MOVED = "facts.v2.moved";
export declare const pageOf: (engine: Engine | 'study', src: string) => string;
export declare const STUDY_HEADS = "facts.study.heads";
/** What study read in one file (stages/scholar-learned.ts), as rows of the table: one for the file itself (`head`: the
 *  revision read, and whether it teaches nothing at it) and one for each claim, kept whole. In the page of its source,
 *  so a forget of the file takes them with its other rows. */
export interface StudyRow extends Item {
    src: string;
    study: {
        head?: true;
        refused?: true;
        blocked?: true;
        claim?: ProseClaim;
        line?: {
            where: string;
            text: string;
            n?: number;
        };
        name?: string;
        modified?: number;
        read?: number;
        total?: number;
        field?: Pair;
        fields?: number;
        ties?: Shown['ties'];
        title?: string;
    };
}
/** The fact table in one namespace, on the table's pages (page-table.ts): the engines' rows by source, and what study
 *  read in files. Holds only its index in memory; every read goes to the store. Throws when there is no store to read
 *  (plain Node without one): callers keep what they have for the session. */
export declare class FactTable extends PageTable<FactRow> {
    /** Every row of an engine that holds now, one page at a time; `fn` returning false stops. Nothing read stays in
     *  memory. `replaced`: the rows of the version before too (what it was before, what changed). */
    scan(engine: Engine, fn: (r: FactRow) => boolean | void, o?: {
        replaced?: boolean;
    }): void;
    rows(engine: Engine): FactRow[];
    /** The rows of one source that hold now (one page read for each engine asked). */
    ofSource(src: string, engine?: Engine): FactRow[];
    /** The rows of one source from its version before the one read now: what it said before. */
    before(src: string, engine?: Engine): FactRow[];
    /** Every source with rows (of one engine, or all). */
    sources(engine?: Engine): string[];
    /** Puts in place the rows of these sources, for one engine: what each source had before goes in the same change
     *  (a source with no rows given loses all it had). The new generation. */
    replaceSources(engine: Engine, bySource: Map<string, FactRow[]>, via?: FactRow['via']): number;
    /** A source changed: what it says now becomes what it said before (marked replaced, kept one version back), ready
     *  for the rows of its new version. Rows of an older version still kept go. How many rows were marked. */
    retire(src: string, engine?: Engine): number;
    /** Every row of one source, from both engines and from what study read in it. How many went. */
    forget(src: string): number;
    /** What study kept of one file: its head row and its claims (one page read). */
    studyOf(src: string): StudyRow[];
    /** Puts in place what study kept of these files, as one change: the rows given (none: the file's go). The heads
     *  are worked out again when next read (study-table.ts keeps them as it writes). */
    setStudy(bySrc: Map<string, StudyRow[]>): number;
    /** Every row of one engine (or all). */
    clear(engine?: Engine): number;
    /** The research engine's facts, written as a whole: rows not in `facts` go, changed ones are written, the rest are
     *  left as they are (so a save that changed one source writes one page). Order of learning kept in `n`. */
    setV2(facts: readonly V2Fact[]): number;
    /** The research engine's facts, in the order it learned them. */
    v2Facts(): V2Fact[];
    /** Rows whose relation holds every word of `label` ("rent" finds "monthly rent"), and, given `about`, whose subject
     *  is it. Read a page at a time. */
    find(engine: Engine, label: string, about?: string): FactRow[];
}
/** A label read into words: lower case, punctuation and the joins of an engine's names ("monthly-rent") as spaces. */
export declare const words: (s: string) => string[];
/** The research engine's fact as a row: subject, relation and the rest of its arguments as the object. */
export declare function fromV2(f: V2Fact, n: number): FactRow;
/** A file's path as a research-engine source: the path itself when it fits (128 characters, no leading "$"), else its
 *  end (the file's name) with a fingerprint of the whole path, so a long Windows path is seen, never left out, and two
 *  long paths that end alike stay two sources. */
export declare function sourceToken(src: string): string;
/** Prefix of the ids the research engine sees the basic engine's file facts under: a view, never written back. */
export declare const V1_VIEW = "v1-";
/** A file fact (engine v1) as the research engine sees it, or null when it can't be one of its facts. */
export declare function v1AsV2(r: FactRow): V2Fact | null;
