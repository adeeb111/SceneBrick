export type Kind = 'word' | 'num' | 'money' | 'date' | 'time' | 'pct' | 'link' | 'abbr' | 'mark';
export interface Tok {
    /** as written */ s: string;
    /** lower case, straight apostrophes; for a contraction's part, the word it stands for ("n't" not, "'re" are) */ w: string;
    at: number;
    end: number;
    kind: Kind;
    /** a part of a contraction: the other part's index is next to it */ part?: boolean;
    /** "Ana's", "the router's": owned by */ poss?: boolean;
}
/** The tokens of one sentence or line. `base` is where it sits in a longer text. */
export declare function tokenize(text: string, base?: number): Tok[];
/** Whether a token is a figure a summary must keep exactly: money, a number, a percent, a date, a time. */
export declare const isFigure: (t: Tok) => boolean;
export declare const MONTH_RX: RegExp;
