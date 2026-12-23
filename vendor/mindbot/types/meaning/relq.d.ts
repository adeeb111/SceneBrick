export type RelQuery = {
    kind: 'relq';
    ask: 'married';
    a: string;
    b?: string;
} | {
    kind: 'relq';
    ask: 'chain';
    from: string;
    relation: 'manager';
    steps: number;
    said: string;
} | {
    kind: 'relq';
    ask: 'direct';
    from: string;
    relation: 'manager';
} | {
    kind: 'relq';
    ask: 'what-to';
    a: string;
}
/** "how is June related to Nicolas?", "what is June to Nicolas?": what b is to a */
 | {
    kind: 'relq';
    ask: 'relation';
    a: string;
    b: string;
} | {
    kind: 'relq';
    ask: 'who';
    of: string;
    word: string;
};
/** The question as a relation query, or null when it is none of these shapes. `name` and `word` are the patterns for
 *  a person's name and a relation word (kin.ts NAME and WORD); "my" is read as "you". */
export declare function readRel(q: string, name: string, word: string): RelQuery | null;
