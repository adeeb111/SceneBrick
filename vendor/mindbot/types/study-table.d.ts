import { FactTable, type StudyRow } from './fact-table';
/** One studied file in brief: when, how many characters its rows take, the revision read, how much of it was read, and
 *  whether it was refused, past the room, or failed. */
export interface StudyHead {
    at: number;
    chars: number;
    rev: string;
    refused?: true;
    blocked?: true;
    failed?: true;
    read?: number;
    total?: number;
}
/** The fact table with what study keeps in it. */
export declare class StudyTable extends FactTable {
    /** Puts in place what study kept of these files, as one change: the rows given (none: the file's go). */
    setStudy(bySrc: Map<string, StudyRow[]>): number;
    /** Every studied file in brief, by path (one key read; worked out again from the pages only when a change was cut
     *  off). */
    heads(): Record<string, StudyHead>;
    private withHeads;
    /** Every file study kept something of, with when, and how many characters its rows take. */
    studied(): {
        src: string;
        at: number;
        chars: number;
        refused: boolean;
    }[];
}
