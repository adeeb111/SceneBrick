import { type Answer, type Book } from './types';
export interface RecallHooks {
    known(b: Book): Map<string, string>;
    subjectAt(ws: string[], names: Map<string, string>): {
        k: string;
        n: number;
        generic: boolean;
        props: string[];
    } | null;
    isKind(b: Book, k: string): boolean;
    derivedLines(b: Book, k: string, props: string[], kind: boolean, names: Map<string, string>): {
        text: string;
        how: string;
    }[];
}
/** the guess a kept thing rests on, when the answer repeats what was kept */
export declare function readIn(b: Book, text: string): string | undefined;
/** what a sentence says besides its words: its modal, whether it is past, and whether it holds only at times, of most, as a choice or as a bound */
export declare function marks(text: string): {
    mod: string;
    past: boolean;
    loose: string[];
};
/** whether a sentence says what a question asks, as far as `marks` goes */
export declare function sameMarks(said: string, asked: string): boolean;
/** No structure fits: the taught (or worked-out) sentence whose words cover the question best, quoted as it was said. */
export declare function recall(b: Book, t: string, full: string, hooks: RecallHooks): Answer | null;
