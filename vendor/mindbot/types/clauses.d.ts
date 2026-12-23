export interface Clause {
    text: string;
    subj?: string;
    hedge: boolean;
    neg: boolean;
}
export declare const HEDGED: RegExp;
/** The subject of a clause: the words before its first verb (at most six), or undefined. */
export declare function subjectOf(text: string): string | undefined;
/** The clauses of one sentence. `prev` is the subject the sentence before had (or the heading it sits under), taken by a
 *  clause that opens with "it", "they", "this protocol" or the like; `isSubject` says whether a phrase can stand for
 *  one (a novel: a person it knows), else any. */
export declare function clausesOf(sentence: string, prev?: string, isSubject?: (s: string) => boolean, distribute?: boolean): Clause[];
