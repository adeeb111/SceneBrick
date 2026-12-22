/** Verbs and nouns that carry no subject of their own: how it is asked, never something a line must say. */
export declare const LIGHT: Set<string>;
/** What each superlative or comparative picks by: the most or the least of which kinds of value. */
export declare const PICKS: [RegExp, 1 | -1, string[], string][];
/** A cost asked for, with no "how much". */
export declare const COSTS: RegExp;
export declare const ADDS: RegExp;
export declare const RISES: RegExp;
export declare const DIFFERS: RegExp;
export declare const SPENDS: RegExp;
/** A line that says no, and one that forbids or rules out without the word "not". */
export declare const SAYS_NO: RegExp;
export declare const SAYS_OK: RegExp;
/** A later line that changes what an earlier one said. */
export declare const CHANGES: RegExp;
/** A line that proposes or turns down, never settles. */
export declare const PROPOSES: RegExp;
export declare const PLACES: RegExp;
export declare const CAUSES: RegExp;
/** Words that end a name's line by what they are, never a person ("Sunday", "March", "Suite"). */
export declare const NOT_A_PERSON: Set<string>;
/** People named by what they are, not by a name. */
export declare const ROLES: RegExp;
/** Something left out of a total: which files that means is for the reader of the files' records to say. */
export declare const LEAVES_OUT: RegExp;
/** Asked over several records, with no "total" said. */
export declare const OVER_ALL: RegExp;
/** A reply that gave no answer but says what it found and what it did not: more use than lines, so it stays. */
export declare const INFORMS: RegExp;
/** What one thing is, asked by its name alone: only a line that says what it is answers. */
export declare const DEFINES: RegExp;
/** A line that only says what may be so. */
export declare const HEDGED: RegExp;
/** A column that holds who: a name in it answers "who". */
export declare const WHO_COLUMN: RegExp;
/** A column headed by a unit of time holds lengths of time, though its cells are bare numbers. */
export declare const TIME_COLUMN: [RegExp, number][];
/** A share or an exception said of some of those a line is about ("seniors pay half"). */
export declare const SHARES: RegExp;
/** "May" that allows, not one that doubts. */
export declare const ALLOWS: RegExp;
