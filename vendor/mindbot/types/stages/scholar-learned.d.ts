import type { Doc } from '../find';
import { type Pages } from './scholar.js';
import { type StudyState, type SourceStatus } from '../lifecycle';
/** Where each file's study stands (sources()): waiting for a pass, being read now, read in part (a cap cut it), read
 *  whole, not studied (past the disk budget, or aimed at AI tools), or failed to read. `waiting`: the files waiting in
 *  memory; those waiting on disk are read here. */
export declare function studyStates(kept: Pages, waiting: Iterable<string>): Map<string, StudyState>;
/** The sources with where each one's study stands; a file the indexer took is in no ledger row, and is listed by its
 *  study alone (at 0). */
export declare function withStates(s: SourceStatus[], kept: Pages, waiting: string[]): SourceStatus[];
/** Documents whose claims were learned in the background and kept. */
export declare const learnedPaths: (kept: Pages) => string[];
/** Forgets what the background learned from one document (forget.ts). Whether it had any; throws when it could not be
 *  forgotten (storage refused the write), so the forget says it failed. */
export declare function forgetLearned(kept: Pages, path: string): boolean;
/** Loads what a forget needs to take back what files taught (forget.ts calls it before forgetLearned). */
export declare const ready: () => Promise<void>;
/** Keeps that a document teaches nothing at its revision (the indexer saw it refused, with its bytes), so neither a
 *  study pass nor a turn learns from it, even where a turn can't run the check. */
export declare function refuseLearned(kept: Pages, d: Doc, now?: number): boolean;
/** Reads documents the background indexer took (a study pass, never a turn): their claims are kept so a later turn
 *  needs no reading. Nothing from a document aimed at AI tools (refusal(); hidden PDF text is checked when the indexer
 *  takes the bytes). How many documents were read, and the documents not reached (busy, or past this pass's share),
 *  for the caller to keep waiting. */
export declare function learnQueued(kept: Pages, docs: Doc[], idle?: () => boolean, now?: number): Promise<{
    read: number;
    left: Doc[];
}>;
