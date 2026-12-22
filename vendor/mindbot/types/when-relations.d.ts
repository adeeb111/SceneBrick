export type Rel = 'before' | 'after' | 'meets' | 'met-by' | 'overlaps' | 'overlapped-by' | 'starts' | 'started-by' | 'during' | 'contains' | 'finishes' | 'finished-by' | 'equals';
export interface Times {
    from: number;
    to: number;
}
/** How span a stands to span b. Times on one day count as the same time (a file's dates are days). */
export declare function relation(a: Times, b: Times): Rel;
