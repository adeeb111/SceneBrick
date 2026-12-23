/** What was learned from it, in words, or null when it is no plain teaching. */
export declare function teachFirst(asked: string): Promise<string | null>;
/** A statement that teaches a rule, a cause or a meaning, once nothing of general knowledge answered it. */
export declare function teachAfter(asked: string): Promise<string | null>;
