export interface Known {
    text: string;
    from: string;
}
/** What a word is a kind of, by its first two meanings, nearest first (src/situate/). */
export declare const kindsOf: (w: string) => Promise<string[]>;
/** last: everything else had its turn, so kinds and plain meanings may be said too; before that only a thing's own facts. */
export declare function askWorld(question: string, last?: boolean): Promise<Known | null>;
