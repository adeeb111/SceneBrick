import type { Doc } from './find';
import { type Names, type Pair, type Shown } from './names';
import { type Pages } from './stages/scholar.js';
/** Whether a message may ask something of what files say: a question, or asking to be shown. */
export declare const CUE: RegExp;
type L = {
    where: string;
    text: string;
    n?: number;
};
/** Kept lines as the file's own pages; a text file (in parts, as the indexer splits it) line by line. */
export declare function unitsOf(ls: readonly L[]): {
    where: string;
    text: string;
}[];
/** A file's fields and how it opens (its first lines that are no field: who it is from, what it is). */
export declare function fieldsOf(d: Pick<Doc, 'path' | 'name'>, lines: readonly L[], whole?: readonly {
    where: string;
    text: string;
}[]): {
    shown: Shown;
    title: string;
};
export interface KnownFile {
    path: string;
    name: string;
    title: string;
    pairs: Pair[]; /** the words it opens with, is named by and holds as names (field-question.ts, worked out once) */
    has?: Set<string>;
    issuer?: string;
}
export interface Known {
    files: KnownFile[];
    names: Names;
}
export declare function known(pages: Pages, refused: (d: Doc) => boolean, said: readonly string[]): Known;
export {};
