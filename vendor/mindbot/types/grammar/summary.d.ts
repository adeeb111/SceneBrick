export interface Source {
    s: string;
    page: number; /** a heading or a line with no sentence in it */
    heading?: boolean;
}
export interface Line {
    text: string;
    page: number; /** the sentence it was taken from */
    from: string;
}
/** The lines of a summary of these sentences, at most `budget` words. */
export declare function summaryLines(sents: Source[], budget: number): Line[];
/** Two lines in a row whose sentences have the same subject said the same way become one ("The update is ready." "The
 *  update will be installed tonight." -> "The update is ready, and will be installed tonight."): the subject is said
 *  once, every other word stays the document's. Uses the parse, so the tables are loaded for these lines only. */
export declare function joinSameSubject(lines: Line[]): Promise<Line[]>;
