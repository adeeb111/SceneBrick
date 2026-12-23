import type { Query, Agg } from './query';
type Got = Partial<Query>;
export declare const ORDER: RegExp;
/** The relation a question asks, or a frame over records of cover; undefined when it joins no two things. */
export declare function relationOf(q: string): Got | Query | undefined;
export type { Agg };
