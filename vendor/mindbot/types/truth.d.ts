/** Evidence for and against a fact, counted in sources (a table cell about 9, a sentence of prose about 2.3). */
export interface Ev {
    pos: number;
    neg: number;
}
/** The evidence one more source would add: how open a belief stays to change. */
export declare const K = 1;
export declare const frequency: (e: Ev) => number;
export declare const confidence: (e: Ev) => number;
export declare const expectation: (e: Ev) => number;
/** The evidence a confidence stands for (one source, all of it for the fact unless `f` says otherwise). */
export declare function fromTruth(f: number, c: number): Ev;
/** Two bodies of evidence from distinct sources, as one. */
export declare const revise: (a: Ev, b: Ev) => Ev;
/** A conclusion from two facts it rests on: f = f1 f2, c = f1 f2 c1 c2 (never surer than either). */
export declare function deduce(a: Ev, b: Ev): Ev;
/** A fact's evidence: kept on it, or the one source its confidence stands for. */
export declare const evOf: (x: {
    ev?: Ev;
    confidence?: number;
}) => Ev;
export interface Weighed<T> {
    value: string;
    items: T[];
    ev: Ev;
}
/** What sources say of one thing, value by value: each value's evidence is that of the sources saying it (a source
 *  counted once, by its strongest saying) and against it that of the sources saying something else. Most to rely on
 *  first. `same` says when two values are one written two ways; `src` names a fact's source. */
export declare function weigh<T extends {
    o: string;
    ev?: Ev;
    confidence?: number;
}>(items: readonly T[], same: (o: string) => string, src: (x: T) => string): Weighed<T>[];
