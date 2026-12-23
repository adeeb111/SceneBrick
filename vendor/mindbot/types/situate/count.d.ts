import type { Ask } from './answer';
import { type Clause } from './read';
interface With {
    near(a: string, b: string): number;
    best(w: string, l: readonly string[]): number;
    now: Date;
    on: Map<Clause, unknown>;
}
export declare function amounts(a: Ask, cs: Clause[], o: With): {
    text: string;
    by: string[];
} | null;
export {};
