/** Calls `fn` when another tab of this app wrote or deleted `key` in the namespace in use (the module drops its copy). */
export declare const onKvChange: (key: string, fn: (forget: boolean) => void) => void;
/** A value kept under a name, or null. */
export declare function kvGet<T>(key: string): Promise<T | null>;
/** How many times this key was forgotten, in any tab: read when a pass of learning begins, given back to kvSet. */
export declare function kvEpoch(key: string): Promise<number>;
/** Keeps a value under a name; `cap` is how much of localStorage it may use when IndexedDB cannot be opened. True when
 *  it was kept (false: this session only). `forget`: it takes something away (counted, kvEpoch). `since`: the count
 *  read when the pass that made it began; a forget since then refuses it (false, and `stale` is called). */
export declare function kvSet(key: string, value: unknown, cap?: number, o?: {
    forget?: boolean;
    since?: number;
    stale?: () => void;
    check?: boolean;
}): Promise<boolean>;
/** Deletes a value; true when it is gone (review 1, H1-8: a forget hears when a delete did not land, and is tried again) */
export declare function kvDel(key: string): Promise<boolean>;
/** Throws when a write or delete did not land: a forget's store then counts as not reached (forget.ts journal) */
export declare function landed(ok: boolean, what: string): void;
