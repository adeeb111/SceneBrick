import type { Doc } from '../find';
import type { Meaning } from '../meaning';
/** A file's rows, packed: for each part the numbers, for the folder index to keep. */
export declare function signature(d: Doc, m: Meaning): string;
/** How near a question is to a file: its nearest part, and which of how many parts that is. Read straight off the packed letters,
 *  from..to in a page of many files: a question looks at every file, and unpacking each took memory that grew with the folder. */
export declare function nearness(packed: string, q: Float32Array, from?: number, to?: number): {
    score: number;
    part: number;
    parts: number;
};
