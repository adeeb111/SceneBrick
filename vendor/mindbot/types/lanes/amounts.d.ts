import { type Reply, type Sources } from '../chat';
/** A message told or asked, before the other readers (lanes/taught.ts): they keep the sentence in their own way too. */
export declare function amountsFirst(text: string, src: Sources, ask: boolean): Promise<Reply | null>;
/** Two numbers compared, days between dates and percents, worked out (moved from lanes/steps.ts, in the same order). */
export declare function numbersTurn(t: string, lo: string, src: Sources, note: (s: string) => void): Promise<Reply | null>;
/** Units, times, the calendar and plain numbers, asked on their own (lanes/steps.ts). */
export declare function plainTurn(t: string, src: Sources): Promise<Reply | null>;
/** The reply to a message an amount was kept from, when nothing else took it or took only part: said as kept. */
export declare function keptSaid(x: Reply, kept: string[], text: string): Reply;
/** A day or a date worked out from today, or by the calendar's rules (day-math.ts), in words. */
export declare const dayTurn: (t: string, src: Sources) => Promise<string | null>;
