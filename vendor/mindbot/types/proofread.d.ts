export type Kind = 'spelling' | 'grammar' | 'punctuation' | 'flow';
export interface Issue {
    /** where it starts in the text, and how long the part with the mistake is */
    at: number;
    len: number;
    kind: Kind;
    /** the words as written */
    said: string;
    /** what to write instead; none when there is no single fix (a long sentence) */
    fix?: string;
    /** why, in a few plain words */
    why: string;
    /** right whatever the sentence means: safe to fix without asking */
    sure: boolean;
    /** found only once another fix was made: its place is in the fixed text, not the text as written */
    later?: boolean;
}
export interface Proofread {
    issues: Issue[];
    fixed: string;
    words: number;
    sentences: number;
}
/** Each misspelling the table fixes, and whether the fix is forced (sure). A word the dictionary knows is never a sure
 *  fix: tests/review-f11-proofread-words.test.ts checks every row against the word tables. */
export declare const spellingFixes: () => [said: string, fix: string, sure: boolean][];
/** Checks one text. `own`: it is MindBot's own text, so what it quotes from your files is not checked. */
export declare function proofread(text: string, own?: boolean): Proofread;
/** The text with the given fixes made, the earlier one winning where two overlap. */
export declare function apply(text: string, issues: Issue[]): string;
/** MindBot's own sentence with the sure fixes made (a/an, a doubled word, spacing, a capital to start). Quotes from
 *  your files are left exactly as they are. */
export declare function tidy(text: string): string;
/** The reply to "check my grammar: …" ('check'), "fix my grammar: …" ('fix': the text corrected, then what changed) or
 *  "make this read better: …" ('better'). */
export declare function proofreadReply(text: string, mode: 'check' | 'better' | 'fix'): string;
/** "Is it 'a university' or 'an university'?": the one written right, and why. Null when it can't tell them apart
 *  (both right, both wrong, or not a question about writing). */
export declare function whichIsRight(a: string, b: string): string | null;
/** The check an app's "Check grammar" uses with no model (MindBot.grammar): the word tables loaded for the text first,
 *  so verbs and comparatives are known. Never throws. */
export declare function grammar(text: string): Promise<{
    issues: Issue[];
    fixed: string;
}>;
