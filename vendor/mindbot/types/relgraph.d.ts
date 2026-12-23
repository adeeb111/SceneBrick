import type { TV } from './tv';
export interface Edge {
    from: string;
    to: string;
    type: string;
    said: string;
}
export type Sex = 'm' | 'f' | '';
export declare const keyOf: (name: string) => string;
export declare class RelGraph {
    private out;
    /** how each key was first written */
    readonly names: Map<string, string>;
    readonly sex: Map<string, Sex>;
    /** names whose edges cannot all be about one person, and why */
    readonly ambiguous: Map<string, string>;
    /** every family sentence read, as (a, word, b): b is a's <word> (kinpath.ts works relations out from these) */
    readonly told: [string, string, string][];
    name(n: string): string;
    setSex(k: string, s: Sex): void;
    add(from: string, type: string, to: string, said?: string): void;
    remove(from: string, type: string, to?: string): void;
    /** Where the edges of these types from `x` go. */
    next(x: string, types: string | string[]): string[];
    /** Where edges of these types come into `x` from. */
    prev(x: string, types: string | string[]): string[];
    has(k: string): boolean;
    /** Follows one step type `steps` times from `start` (a chain: manager of manager of …), each step one edge. A step
     *  with more than one edge is conflicting; a step with none ends the chain; a chain that comes back is conflicting. */
    chain(start: string, type: string, steps: number, limit?: number): {
        reached: string[];
        value: TV;
        why?: string; /** stopped by the step limit, not by what is known */
        cut?: boolean;
    };
}
