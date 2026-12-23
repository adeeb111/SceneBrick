import type { Doc, Corpus } from './find';
/** The index's figures when it gives none (an app's own index): how many files there are, so a
 *  word in a few of the files given, or in a few guides, is weighed as rare among all of them. Its word counts are
 *  not known: none is assumed beyond the files given. */
export declare function sizedCorpus(ix: {
    size?(): number | Promise<number>;
}, given: Doc[]): Promise<Corpus | null>;
type Index = {
    around(question: string, o?: {
        files?: number;
    }): Promise<{
        docs: Doc[];
        corpus: Corpus | null;
    }>;
    all(): Promise<Doc[]>;
    size?(): number | Promise<number>;
    facts?(): Promise<Doc[]>;
    docs?(paths: string[]): Promise<Doc[]>;
};
export declare function everyFile(ix: Index, text: string, now: Date): Promise<Doc[]>;
export declare function joinFiles(mine: Doc[], more: Doc[]): Doc[];
/** Files cut to keep the folder index in its space are not among every file: said, and true (the list is then not
 *  every file, and nothing is taken back for the files it lacks). */
export declare function cutSaid(ix: {
    cut?(): Promise<string[]>;
}, why?: string[]): Promise<boolean>;
export {};
