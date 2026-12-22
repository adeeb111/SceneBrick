/** Whether a line or a question is negated, for the steps that ask only that (lines.ts, facts.ts): every contraction
 *  ("can't", "won't", "shouldn't"), with a straight or a curly apostrophe, and the words that negate without "not". */
export declare const NEGATION: RegExp;
/** The match of `re` in `text` that is said as so, or null: one whose clause has no "no" before it (a match that says
 *  its own no, "not working", "doesn't load", is so as it is), that is not followed by "-free", and, with `event`, whose
 *  clause does not call it off or put it in the past. */
export declare function saidSo(text: string, re: RegExp, event?: boolean): RegExpExecArray | null;
/** The message with what it says no to taken out: each "not", "no", "never", "without" (and the like) and the words
 *  it reaches in its clause (the next five, as `saidSo` reads them), so a step that looks for the words wanted finds
 *  only those said as so ("copy a folder without deleting it" wants copy and folder, not deleting). A no that is the
 *  whole first clause ("no, ...", "no problem, ...") answers what came before and reaches nothing. */
export declare function saidSoWords(text: string): string;
/** Whether the message says no to anything: a "not", "no", "never", "without", "except" inside what it asks, not a
 *  "no" that is the whole first clause, answering what came before ("no problem, how much was it?"). */
export declare function saysNo(text: string): boolean;
