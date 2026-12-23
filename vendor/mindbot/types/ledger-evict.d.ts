import type { LedgerRow } from './lifecycle';
export declare function evict(b: {
    rows: Record<string, LedgerRow>;
    ev?: string;
}, most: number): void;
