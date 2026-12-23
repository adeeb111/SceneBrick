/** The parts of speech a word can be, most used first ("nv", "a"), or "" when the table doesn't have it. */
export declare function posOf(w: string): string;
/** Loads what reading these texts needs. */
export declare function prepare(...texts: string[]): Promise<void>;
export declare const isNoun: (w: string) => boolean;
export declare const isVerb: (w: string) => boolean;
export declare const isAdj: (w: string) => boolean;
export declare const isAdv: (w: string) => boolean;
/** Whether the tables for every word of this text are loaded (`prepare` was awaited for it). */
export declare const ready: (text: string) => boolean;
/** the words a form may come from, by its ending ("stopped" stop, "tries" try, "making" make) */
export declare function stems(w: string): string[];
export type VForm = 'base' | 's' | 'past' | 'part' | 'ing' | 'pastpart';
export interface Reading {
    tag: 'N' | 'V' | 'ADJ' | 'ADV';
    base: string;
    form?: VForm;
    many?: boolean;
}
/** Every reading of an open-class word, from the tables, most likely first. */
export declare function readings(w: string): Reading[];
/** The forms of a verb: [-s, past, participle, -ing] */
export declare function verbForms(base: string): {
    s: string;
    past: string;
    part: string;
    ing: string;
};
/** A noun's plural ("box" boxes, "city" cities, "child" children). */
export declare function pluralOf(n: string): string;
