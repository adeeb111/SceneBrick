import type { Worked } from './compare';
/** A question about what was told, worked out; null when it is not one. */
export declare const askOfTold: (q: string, now?: Date) => Worked | null;
/** Keeps what a message measures, counts or times; nothing of one that holds a password, a PIN or a card number. */
export declare function tell(text: string): Promise<string[]>;
