import { type Meaning } from '../meaning';
import type { Ask, Term } from './ask';
import type { Line } from './lines';
export interface Ranked {
    l: Line;
    score: number; /** how much of the question the line and its file say, 0 to 1 */
    cover: number; /** each word's best likeness in the line itself */
    fit: number[]; /** and with the file's name, title and heading */
    wide: number[];
    weight: number[];
}
/** Whether a text has a name or a code whole: "INV-104" is not in "INV-1046", "Wi-Fi" is in "wifi", and "Larch" in "Larch's". */
export declare function says(text: string, raw: string): boolean;
/** How alike two words must be to count as the same thing said otherwise. */
export declare const SAME = 0.5;
export declare class Words {
    private readonly m;
    private readonly held;
    private readonly lists;
    private readonly whole;
    constructor(m: Meaning | null);
    get model(): Meaning | null;
    vec(w: string): Float32Array | null;
    text(s: string): Float32Array | null;
    list(s: string): string[];
    /** 1 the same word, else how near in meaning when near enough to be the same thing, else 0. */
    near(t: Term, w: string): number;
    /** (`others`: the question's other words; a word of the line that is one of those does not stand for this one too) */
    best(t: Term, text: string, others?: Set<string>): number;
}
/** The best lines for a question, best first. */
export declare function rank(a: Ask, lines: Line[], W: Words, holds?: (text: string) => boolean, most?: number): Ranked[];
