import type { Doc } from '../find';
export interface Line {
    d: Doc;
    i: number;
    text: string;
    where: string;
    page?: number; /** the file's name and title, and the heading above */
    head: string; /** the paragraph a sentence is from */
    para?: string; /** a table's row: its cells by column */
    cells?: [string, string][]; /** the header row itself */
    header?: true;
}
export declare const bare: (name: string) => string;
/** The lines of one file, in order. */
export declare function linesOf(d: Doc): Line[];
