export type Op = 'go' | 'leave' | 'put' | 'bring' | 'get' | 'give' | 'lose';
/** `who` does it (or is moved), `what` is moved, `to` where or with whom it ends, `pp` how it is there ("on", "under") */
export interface Event {
    op: Op;
    who: string[];
    what?: string[];
    to?: string;
    from?: string;
    pp?: string;
    verb: string;
}
/** The verb a form is of and what it leaves behind, or null. */
export declare function verbOf(form: string): {
    verb: string;
    ops: string[];
} | null;
/** a thing's name as compared: without "the", "his", in small letters unless it is a name */
export declare const bare: (np: string) => string;
/** What the reader of a clause needs to know of the story so far. */
export interface Known {
    holds(who: string, what: string): boolean;
    place(x: string): boolean;
    person(x: string): boolean;
    last(pronoun: string): string[] | null;
}
/** One clause (no conjunction between verbs) as an event, or null when it is none. `subj` when the clause has none of
 *  its own ("and went to the hall"). `plain`: the verb in its plain form ("did Ana take the key"). An event is said as
 *  done: "swims in the lake" is what someone does, no event, but "holds the key" is so now. */
export declare function eventOf(clause: string, known: Known, subj?: string[], plain?: boolean): Event | null;
/** A sentence as its clauses: "Ana took the key and went to the hall" is two, the second hers too. */
export declare function clausesOf(sentence: string): string[];
