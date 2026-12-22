export type Keep = 'turn' | 'session' | 'bounded' | 'days' | 'review' | 'gaps' | 'permanent' | 'source' | 'never';
export interface Policy {
    kind: string;
    what: string;
    keep: Keep;
    days?: number;
    max?: number;
    keys?: string[];
    /** loads the module that keeps it, so its expiry is registered (only when its keys, or the keys in `on`, are on disk) */
    load?: () => Promise<unknown>;
    on?: string[];
}
export declare const RETENTION: readonly Policy[];
/** A store's entry limit from the table (fallback when it is not declared). */
export declare const limit: (kind: string, fallback: number) => number;
/** How many days a store keeps a record, or Infinity for what is kept until corrected or forgotten. */
export declare const days: (kind: string) => number;
/** Whether records of a kind may be dropped for age or a cap (false: only a correction or a forget removes them). */
export declare const mayExpire: (kind: string) => boolean;
export declare const sweepers: Map<string, (now: number) => number>;
/** A store registers how to drop what expired; returns how many records went. */
export declare function onExpire(kind: string, sweep: (now: number) => number): void;
export interface Hygiene {
    ran: boolean;
    dropped: Record<string, number>; /** bytes of disk given back */
    freed?: number;
}
/** Drops what expired, in every store whose keys are on disk. At most once an hour per namespace unless `force`.
 *  Never throws. (Its code, maintain.ts, is loaded only when it runs: never on a message's path.) */
export declare const maintain: (o?: {
    now?: number;
    space?: string;
    force?: boolean;
}) => Promise<Hygiene>;
