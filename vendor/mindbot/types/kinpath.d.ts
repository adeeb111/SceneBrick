export type Told = [string, string, string];
export declare function shorten(steps: string): {
    steps: string;
    guess: boolean;
};
/** What `b` is to `a`, as a family word, from what was told: the word, whether it rests on the usual family, and
 *  the chain of people it goes through. Undefined when nothing joins them or the steps name no family word. */
export declare function relationOf(told: Told[], sexOf: (k: string) => 'm' | 'f' | '' | undefined, a: string, b: string): {
    word: string;
    guess: boolean;
    via: string[];
    other?: {
        word: string;
        via: string[];
    };
} | undefined;
/** Everyone who is `a`'s <word> by the steps, with whether each rests on the usual family. */
export declare function whoAre(told: Told[], sexOf: (k: string) => 'm' | 'f' | '' | undefined, a: string, word: string): {
    who: string;
    guess: boolean;
}[];
