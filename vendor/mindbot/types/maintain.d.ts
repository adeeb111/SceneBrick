import { type Hygiene } from './retention';
/** Drops what expired, in every store whose keys are on disk (loading its module only then). At most once an hour
 *  per namespace unless `force`. Never throws. */
export declare function maintain(o?: {
    now?: number;
    space?: string;
    force?: boolean;
}): Promise<Hygiene>;
/** Every key the namespace keeps on disk, by the kind that declared it: bytes (two a character, as stored) and keys.
 *  `undeclared`: keys no policy names (a store that skipped this table). */
export declare function census(keys?: string[], get?: (k: string) => string | null): Record<string, {
    bytes: number;
    keys: number;
}>;
