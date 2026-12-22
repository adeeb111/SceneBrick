import { type Tag } from '../grammar/parse';
export declare const FUNCTION: Set<Tag>;
export declare const LIGHT: Set<string>;
export declare const TIME_WORDS: RegExp;
export declare const ORDINAL: RegExp;
export type NameRole = 'function' | 'value' | 'flow' | 'light' | 'asking' | 'name';
/** A word's role apart from the book, by its part of speech and the closed tables of a question. */
export declare function wordRole(w: string, tag: Tag, base: string): NameRole;
/** The words of a phrase that name a record or a company ("the plumber's January visit": plumber). */
export declare const nameWords: (phrase: string) => string[];
