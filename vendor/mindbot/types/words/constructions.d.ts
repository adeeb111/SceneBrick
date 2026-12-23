export type Pair = {
    text: string;
    who?: string;
    facts?: string[];
    rule?: {
        if: string[];
        then: string;
    };
};
type Counts = {
    n: Record<string, number>;
    f: Record<string, Record<string, number>>;
    tot: Record<string, number>;
    v: number;
};
export type Model = {
    v: 1;
    words: string[];
    names: string[];
    notNames: string[];
    cue: string[];
    fact: Counts;
    rule: Counts;
};
export type Read = {
    facts: [string, string][];
    rule?: {
        if: string[];
        then: string;
    };
};
/** Learn from sentences and what they were confirmed to mean. */
export declare function learn(pairs: Pair[]): Model;
/** Read one sentence by what was learned: facts about a name ("he" and "she" are the last name, given as last), or
 *  one rule; null when it says neither in a way the model knows. */
export declare function read(m: Model, text: string, last?: string): Read | null;
/** The same ways of saying, for words it never read: what was learned is how the words around a property mark its part, so each property word of the
 *  sentence (`isProperty`, from the word list) stands in for one it knows, and each name for a name it knows, for the reading; then each is put back. Null when there are more than it has places for. */
export declare function readAny(m: Model, text: string, isProperty: (w: string) => boolean, last?: string): Read | null;
/** What was read, in the plain sentences the reader of lessons reads ("Alan is young.", "If someone is kind and round
 *  then they are red."). */
export declare const plainly: (r: Read) => string[];
export {};
