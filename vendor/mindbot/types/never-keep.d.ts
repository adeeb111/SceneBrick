/** A warning sign of the one writing, said without a word of dying: never kept, and a gentle check-in (danger.ts). */
export declare const sign: (text: string) => boolean;
/** Tier 1: never write anything of this message (wide: health, medicine, weapons, dying, a body hurt, being held). */
export declare function screen(text: string): boolean;
/** Tier 2: an event that calls for help now: a substance, more than a dose of it, the one writing, and taken or about
 *  to be. 'done' (the emergency number first), 'intent' (the crisis line first), null: not all four. A means with no
 *  amount (a rope, a bridge) is read by danger.ts INTENT, in the words of a plan. */
export declare function score(text: string): 'done' | 'intent' | null;
