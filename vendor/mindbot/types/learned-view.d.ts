import type { Pages } from './stages/scholar.js';
export interface LearnedFile {
    path: string;
    name: string;
    /** when it was studied */
    at: number;
    /** learned, or why not: kept out on purpose, no room left, or it could not be read */
    state: 'learned' | 'refused' | 'full' | 'failed';
    /** how much of it was read, 0 to 1 */
    part: number;
    /** what it says it is: bill, statement, receipt, invoice, policy, lease, payslip; 'other' when it says none of these */
    kind: string;
    /** the first things it says by name: "Amount due", "$102.15" */
    says: {
        name: string;
        value: string;
    }[];
}
export interface LearnedName {
    id: string;
    name: string; /** the other ways the files write it */
    also: string[]; /** paths */
    files: string[];
}
export interface Learned {
    files: LearnedFile[];
    names: LearnedName[];
    /** every file studied and every name found, when the lists were cut */
    total: {
        files: number;
        names: number;
    };
    /** files read but not studied yet */
    waiting: number;
}
/** At most this many files (the newest) and names (in the most files) are listed; `total` has the whole count. */
export declare const LIST_MAX: {
    files: number;
    names: number;
    says: number;
};
export declare function learnedNow(pages: Pages, waiting: number, refused: (path: string) => boolean): Learned;
