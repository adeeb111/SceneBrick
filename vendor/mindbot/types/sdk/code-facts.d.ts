export type { Lang } from '../domains/code-langs';
export interface CodeFacts {
    lang: string;
    purpose?: string;
    facts: {
        field: string;
        items: {
            text: string;
            line: number;
        }[];
    }[];
}
/** What a file of code is for and what it touches, each with its line; undefined for an ending no row reads. */
export declare function codeFacts(name: string, text: string, comments?: {
    line: number;
    text: string;
}[]): CodeFacts | undefined;
/** The facts as lines a person reads, each with the lines it comes from. */
export declare function factLines(f: CodeFacts): {
    text: string;
    line: number;
}[];
