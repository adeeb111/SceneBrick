export interface Limit {
    over: boolean;
    n: number;
    unit: string; /** the number itself counts too */
    open: boolean;
}
export interface Clause {
    subj: string;
    verb: string;
    pred: string;
    neg: boolean;
    modal: string; /** every word that says something, plain */
    s: string[];
    p: string[];
    when?: {
        text: string;
        w: string[]; /** what is said of it, without who or what */
        key: string[];
        neg: boolean;
        limit?: Limit; /** holds for whoever or whatever does it */
        who?: boolean; /** "only": without it, not so */
        only?: boolean;
    };
    /** what the sentence leaves out of it */ but?: string[]; /** said besides: "before printing" */
    ctx: string[];
    why?: string; /** this clause's own words */
    text: string; /** so unless something said of it is: no answer on its own */
    unless?: string; /** set against the clause before it with "but" */
    against?: boolean;
    said: string;
    at: number; /** which sentence, and its place in it */
    in: number;
    i: number;
}
export interface Steps {
    goal: string[];
    steps: string[];
    said: string;
    at: number;
}
export declare const toks: (s: string) => string[];
export declare const lemma: (w0: string) => string;
/** The words that say something, each in its plain form. */
export declare const content: (s: string) => string[];
export declare const num: (w: string) => number | null;
/** Where the verb that says it stands, or -1. */
export declare function verbAt(ws: string[], from?: number): number;
/** The clauses of one told sentence. */
export declare function parts(said: string, at?: number, n?: number): Clause[];
/** The steps a sentence gives, in order, and what they are for; null when it gives none. */
export declare function stepsOf(said: string, at?: number): Steps | null;
