import type { Know } from './knowledge';
import type { Graph } from './graph';
import type { Vocab } from './vocab';
export declare const isStr: (x: unknown) => x is string;
export declare const isNum: (x: unknown) => x is number;
export declare const isObj: (x: unknown) => x is Record<string, unknown>;
/** The items of a list that have the shape; [] for what is not a list. */
export declare const listOf: <T>(x: unknown, ok: (v: unknown) => v is T) => T[];
/** The entries of a table that have the shape, in a table with no object parts behind it; empty for what is not one. */
export declare function tableOf<T>(x: unknown, ok: (v: unknown) => v is T): Record<string, T>;
/** An object whose named parts are strings. */
export declare const strings: <T = Record<string, string>>(...names: string[]) => (v: unknown) => v is T;
export declare const strList: (v: unknown) => v is string[];
export declare function knowShape(x: unknown): Know | null;
export declare function graphShape(x: unknown): Graph | null;
export declare function vocabShape(x: unknown): Vocab | null;
