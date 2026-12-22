/** The words of a text, with "'s" apart: "Dale's son" is Dale, 's, son. */
export declare const tokens: (s: string) => string[];
/** The skeleton of a sentence for two names and a family word, by their places in it. */
export declare function skeleton(ts: string[], x: number, y: number, r: number, isName: (i: number) => boolean): string;
/** A learned way of saying: how often it was right and wrong. */
export interface KinModel {
    v: 1;
    ways: Record<string, [right: number, wrong: number]>;
}
/** Whether a skeleton was right often enough to use: seen 3 times or more, right 9 times in 10 or better. */
export declare const trusted: (m: KinModel, s: string) => boolean;
/** The family a text says by the learned ways (each "Y is X's R"), for the family words the reader knows. */
export declare function kinWays(text: string, m: KinModel, isKin: (w: string) => boolean): {
    x: string;
    r: string;
    y: string;
}[];
