export { sentencesOf } from './sentences';
/** Each sentence with where it starts. `anyCase`: a stop and a space end a sentence whatever comes next, and so does
 *  a new line (a checker must see "it rains. so we stay" as two sentences to say the second wants a capital); a short
 *  form ("Inc.", "e.g.", an initial) still never ends one. */
export declare function sentenceSpans(t: string, anyCase?: boolean): {
    at: number;
    text: string;
}[];
export declare const PAST: Record<string, string>;
export declare const IRREG: Record<string, string>;
/** a verb's base form: "requires" -> "require", "flies" -> "fly", "reaches" -> "reach", "wound" -> "wind" */
export declare function lemma(w: string): string;
/** a noun's singular, as written ("Crystals" -> "Crystal", "wolves" -> "wolf", "children" -> "child") */
export declare const sing: (w: string) => string;
/** whether a word is written as more than one ("cats", "children"), not "glass" or "status" */
export declare const pluralForm: (w: string) => boolean;
/** more than one, or one word for many that may take a plural verb ("cats", "children", "my team", "the police") */
export declare const manyOrGroup: (w: string) => boolean;
/** the third person: "need" -> "needs", "fly" -> "flies", "have" -> "has" */
export { third } from './third';
export declare function bases(w: string): string[];
/** the base form WordNet knows, the first of the candidates, or the word itself */
export declare const baseOf: (w: string) => string;
/** may be a verb, in any of its forms ("overheats", "rang") */
export declare const verbish: (w: string) => boolean;
/** may describe a thing ("noisy"), by WordNet or, with its page not loaded, by its ending */
export declare const adjish: (w: string) => boolean;
/** may describe how ("quickly") */
export declare const advish: (w: string) => boolean;
export interface Word {
    said: string; /** lower case, straight apostrophe */
    w: string;
    at: number;
}
export interface Sentence {
    at: number;
    text: string;
    words: Word[]; /** a question */
    asks: boolean; /** says no to something ("not", "never", "can't") */
    no: boolean;
}
export interface Reading {
    text: string;
    sentences: Sentence[];
    words: Word[];
}
/** The reading of a text: read once, then shared by every part that asks in the same turn. */
export declare function read(text: string, anyCase?: boolean): Reading;
/** The verbs a question asks with, not things the files must say: after "do", "did", "will" and the like and their
 *  subject ("do we pay", "did we put down", "does the office lease terminate"), a word that may be a verb and ends its
 *  clause, with its particle. Lower case. The word tables for the question's words must be loaded (lexicon.ts). */
export declare function questionVerbs(q: string): Set<string>;
