import { type Reply } from '../chat';
/** A sum, worked out and never searched for: a sum that goes on from the last one ("and times 2?", "now double it",
 *  "minus 5"), a sum in any script's digits, or one shaped like a sum that cannot be read (said so). Null when the
 *  message is not a sum. Asked early in a turn (lanes/steps.ts respondTo), before anything else reads the words, and
 *  again at the front of answering (answerFront). */
export declare function sumTurn(said: string, note: (s: string) => void): Promise<Reply | null>;
/** "2 meters + 30 centimeters": amounts with units added in the first unit (calc.ts unitSum). Only a message with a
 *  number and a + - or "plus" in it is read. */
export declare function unitSumTurn(said: string, note: (s: string) => void): Reply | null;
/** Digits of any script (Bengali, Arabic-Indic, Persian, Devanagari, full width and others) as 0 to 9, and the minus sign as "-":
 *  read the same as the digits on an English keyboard. */
export declare function asciiDigits(text: string): string;
