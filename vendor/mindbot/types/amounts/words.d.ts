export declare const stem: (w: string) => string;
export declare const wordsOf: (s: string) => string[];
export declare const lemma: (w: string) => string;
/** Two names of one kind of thing: the same, or one is the other's last word ("red apple", "apple"). */
export declare const sameNoun: (a: string, b: string) => boolean;
