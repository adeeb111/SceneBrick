import { type Line } from './lines';
import type { Ask } from './ask';
import type { Ranked, Words } from './rank';
interface Row {
    name: string;
    cells: Map<string, {
        text: string;
        l: Line;
    }>;
    l: Line;
    months: Set<number>;
    day?: number;
}
export interface Table {
    title: string;
    cols: string[];
    rows: Row[];
    of: 'table' | 'files' | 'list';
}
export interface Worked {
    text: string;
    lines: Line[];
    steps: string[];
}
/** The tables a set of lines holds. */
export declare function tablesOf(lines: Line[]): Table[];
/** "Which costs more, the power bill or the water bill?": the newest amount of each side, compared. */
export declare function sides(a: Ask, rankOf: (q: string) => Ranked[]): Worked | undefined;
/** The question worked out, or undefined when it asks for no working out or the rows don't settle it. */
export declare function work(a: Ask, rs: Ranked[], tables: Table[], W: Words, rankOf: (q: string) => Ranked[]): Worked | undefined;
export {};
