/** The sentence before, kept for the next turn only when it says family: anything else said (a password, a key) is
    never written to the session's store. */
export declare function keepPrev(text: string, family: boolean): void;
/** The family a statement says, kept; what was kept, said as plain sentences. */
export declare function keptFamily(text: string): Promise<string[]>;
