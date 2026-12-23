import { keptNow, lastKept } from './told-last';
export { keptNow, lastKept };
import { madeBetween } from './told-made';
export { madeBetween };
/** Forgets what the last kept sentence made, in every store, by when it was made (from the start of its turn), not
 *  by its words: an older fact that shares them stays. Returns how many things went. */
export declare function forgetLast(): Promise<number>;
/** Whether the last forget of told knowledge took everything out of every store (false: some of it is still kept). */
export declare const forgotWhole: () => boolean;
/** Forgets what was made from `from` to `to` (one turn, from its start to its end), in every store of told knowledge:
 *  what one reply kept, for "forget that" and for Undo (index.ts, a reply's `undo` "told <from> <to>"). How many went;
 *  forgotWhole() says whether every store let it go. */
export declare function forgetBetween(from: number, to: number): Promise<number>;
/** What a sentence would make if it were told now: read by `read` (the same steps as any turn) into an empty memory
 *  of its own, with this conversation's notes put back after. Nothing of the reading stays. */
export declare function madeBy(sentence: string, read: (s: string) => Promise<unknown>): Promise<Set<string>>;
/** Forgets what a sentence says (`said`), read the way it was read when told, so its own facts go wherever they are kept
 *  and in whatever words they were told, and a fact that only shares its words stays; or everything told about a name
 *  or a thing (`about`), where that name is one of the fact's parts. Returns how many things went. */
export declare function forgetTold(o: {
    said?: string;
    about?: string;
}, read?: (s: string) => Promise<unknown>): Promise<number>;
/** Erases everything you told MindBot, for good, from every store of told knowledge: what you said about yourself and
 *  your people, notes, dates, names, taught answers, lessons with what they replaced, named people and things, your
 *  standing rules, and what this conversation was on. Nothing is copied anywhere first. Returns how many facts and
 *  lessons went (notes and the rest are cleared whole). */
export declare function purgeTold(): Promise<number>;
/** "Forget everything I told you about Sam": every fact you stated with Sam as who or what it is about, from the
 *  paged store and the old part together (said.ts forgetSaid), and the notes those facts were kept from. How many
 *  facts went. Never throws. */
export declare function forgetAbout(what: string): Promise<number>;
