type Rec = [kinds: string, wholes?: string, opposites?: string, topics?: string, frames?: string, brings?: string, forms?: string, like?: string];
/** Loads what weighing these names needs. A page that fails to load says nothing of its words. */
export declare function loadReference(names: Iterable<string>): Promise<void>;
/** A word's record as its page has it, once loaded. */
export declare const recOf: (w: string) => Rec | undefined;
/** What the pack says of two names for a field: 1 they may well be one (each word of the shorter has a like word in the
 *  other, or one is the other's first letters), -1 they are opposites and otherwise alike ("opening balance", "closing
 *  balance"), 0 nothing. */
export declare function weighNames(a: string, b: string): -1 | 0 | 1;
export {};
