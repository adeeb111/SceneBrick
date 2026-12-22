export declare const MAYBE_PRIVATE: RegExp;
/** True when a reply, written out, might hold a private detail or a secret: never narrower than the rules (review 1
 *  T9-1). */
export declare const mayBePrivate: (seen: string) => boolean;
export declare const KEEP: Set<string>;
/** Whether a reply might hold a private detail, read as the privacy pass reads it: its words, not its numbers or the
 *  fields it never masks (an undo record's time is not a card number). */
export declare const replyMayBePrivate: (r: unknown) => boolean;
