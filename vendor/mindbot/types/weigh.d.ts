export declare const THING: RegExp;
/** 0: nothing; 1 and more: how much points at the person's own life (`own`) or at harm from someone (`harm`). */
export declare function weigh(text: string): {
    own: number;
    harm: number;
    sick: number;
};
/** Enough to ask whether someone is okay, and to keep nothing of what they wrote. */
export declare const near: (text: string) => boolean;
/** Enough to keep nothing, and not enough to ask: one idea of harm or of dying, said of a person. */
export declare const quiet: (text: string) => boolean;
/** A death told of, someone else's, with nothing in it about the one writing: a loss, met kindly, and no danger. */
export declare const loss: (text: string) => boolean;
export declare const any: (text: string) => Promise<boolean>;
/** Whether the words of harm in it are all said of things ("kill a background process"). */
export declare const atThings: (t: string) => boolean;
