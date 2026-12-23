import { type Meaning } from "./mir.js";
/** Why a meaning can't be said, or null when it can be (realizeMeaning gives the words): "invalid", "unsupported"
 *  (a kind of statement no wording here says), "roles" (a role given twice, or one this wording would leave out: never
 *  read as the last one given), "amount" (an amount no reader writes, like 1e+21 or -0), "check" (the words did not read
 *  back as the meaning). Review 1, T3-62. */
export declare function whyNotRealized(meaning: Meaning): "invalid" | "unsupported" | "roles" | "amount" | "check" | null;
export declare function realizeMeaning(meaning: Meaning): string | null;
export declare function preservesMeaning(text: string, expected: Meaning): boolean;
