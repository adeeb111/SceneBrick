import type { Meaning } from './meaning';
/** The shipped model, read once and kept until memory is asked back; null when its file can't be read (then a search is by
 *  words only, as before). */
export declare function smallMeaning(): Promise<Meaning | null>;
