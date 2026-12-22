import type { Num } from './exact';
export { sumShaped } from './turn';
/** What a unit word measures and its size in that kind's base unit, exactly ("cm": length, 0.01 of a metre); null when it
 *  is no unit. The one table of units: src/amounts/read.ts reads every amount with it. */
export declare function sizeOf(word: string): [string, Num] | null;
/** The money a sum is in: its currency as shown ("$", "€", "CA$"), 'mixed' when it adds two currencies (never added
 *  without a rate), or null when it names none. */
export declare function moneyOfSum(text: string): {
    sign: string;
} | 'mixed' | null;
/** What a sum's answer rests on that is not exact or not the only reading: an average month or year, a unit with more
 *  than one size, a percent read as a share of the number before it, and a result rounded to the digits shown
 *. */
export declare function calcNote(formula: string, result?: string): string | undefined;
/** The formula a message asks for, or null when it is not a sum. */
export declare function formulaOf(text: string): string | null;
/** Why a formula has no answer, in plain words ("Dividing by zero has no answer."), or null when it has one or is
 *  not a sum MindBot reads. */
export declare function whyNoAnswer(formula: string): string | null;
/** The result written so a sum that goes on from it ("double it") starts from the exact value ("1/3", not 0.3333). */
export declare function keptResult(formula: string, shown: string): string;
/** The formula worked out at once: by MindBot's own exact sums when they cover it (so a large whole number or a
 *  fraction is never rounded on the way), else by the host's spreadsheet engine when it answers at once, else by
 *  MindBot's own. */
export declare const calculate: (formula: string) => string | null;
/** The same, waiting for a host that answers with a promise (an app running MindBot in a worker). */
export declare const calculateAsync: (formula: string) => Promise<string | null>;
/** "is 0.8 bigger than 0.75?", "which is larger, 0.7 or 0.65?", "is -3 less than -5?": two numbers compared, exactly
 *  (decimals by their value, not their length). Null when the message isn't that. */
export declare function compareNumbers(text: string): string | null;
/** "2 meters + 30 centimeters", "1 km plus 250 m", "1 hour + 30 minutes": amounts with units added or taken away,
 *  exactly, in the first unit said. A unit that measures something else is said, not added. Null when the message is
 *  not that. */
export declare function unitSum(text: string): string | null;
