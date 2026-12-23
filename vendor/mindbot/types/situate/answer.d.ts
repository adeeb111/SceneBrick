import { isAdjWord } from '../lexicon';
export interface Told {
    said: string;
    at: number;
}
export interface Situated {
    text: string;
    why: string; /** not known, only what is near it */
    open?: boolean;
}
export declare const near: (a: string, b: string) => number;
export interface Ask {
    q: string;
    facts: string[];
    kind: 'who' | 'where' | 'when' | 'often' | 'long' | 'many' | 'much' | 'why' | 'how' | 'what' | 'which' | 'colour' | 'yes' | 'meaning' | 'happens' | 'look';
    noun?: string;
    w: string[];
    ctx: string;
}
export declare function askOf(text: string): Ask | null;
export declare function situate(text0: string, told: Told[], now?: Date): Promise<Situated | null>;
export { isAdjWord };
