import type { Doc } from './find';
export interface Warm {
    fit: () => Promise<{
        light: boolean;
    }>;
    docs?: () => Promise<Doc[]>;
    /** indexing's share of one core */
    share: number;
    /** runs work on the MindBot's turn line */
    mine: (work: () => Promise<void>) => Promise<void>;
    /** a question is waiting behind this read-ahead */
    waiting: () => boolean;
}
export declare function warmUp(w: Warm): Promise<void>;
