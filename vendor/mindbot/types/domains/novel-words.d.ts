export declare const CHAPTER: RegExp;
/** How two people stand, each said by its own shape: the kind, and the shape with the two names in it. */
export declare const TIES: [string, RegExp][];
/** How a tie reads as better or worse, to say how a relationship changed */
export declare const TIE_WARM: Set<string>;
export declare const TIE_COLD: Set<string>;
export declare const BELIEVE: RegExp;
export declare const KNOW: RegExp;
export declare const TELL: RegExp;
export declare const MOVE: RegExp;
export declare const BECAUSE: RegExp;
/** Capitalised words that are no one's name: a sentence's first word, a day, a month, a title alone. */
export declare const NOT_NAMES: Set<string>;
/** Past forms that don't end in -ed, to their plain form, so "why did Rourke leave" finds "Rourke left" */
export declare const PAST: Record<string, string>;
