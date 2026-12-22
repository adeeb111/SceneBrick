import { type FieldWords } from './domains/fields';
import type { Doc } from './find';
export { fieldAsked } from './domains/fields';
/** Whether a line holds the field: its label, and a value of its kind after the label. */
export declare function holdsField(line: string, f: FieldWords): boolean;
/** The line of a file that holds the field asked: the first one (a statement's later "Total" lines are its parts).
 *  A unit of many lines (a page) is read line by line; a page read as one run of text gives the label and what follows
 *  it, up to its value. */
export declare function fieldLine(d: Doc, f: FieldWords): {
    where: string;
    page?: number;
    text: string;
} | undefined;
/** A line that runs several fields together, "Invoice number: BW-7731 Invoice date: November 3, 2026 Payment due:
 *  December 3, 2026" (a page read as one run of text), cut to the one whose label is at `at`: from its label (with the
 *  word before a label that starts small, "Payment due") to the label of the next field. A line of one field is kept. */
export declare function ownField(line: string, at: number): string;
export declare function valueIn(line: string, f: FieldWords, question?: string): string | undefined;
/** The rate a question asks ("each month") when the line states its amounts per another one only ("Annual premium",
 *  "$384.00 a year") and none per the one asked. */
export declare function otherUnit(line: string, question: string): {
    asked: string;
    has: string;
} | undefined;
export declare function columnCell(d: Doc, asked: string[]): {
    where: string;
    page?: number;
    text: string;
    cell: string;
    column: string;
} | undefined;
