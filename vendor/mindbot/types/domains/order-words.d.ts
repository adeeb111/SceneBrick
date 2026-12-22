/** What may open an order before its doing word: "please", "can you", "I want you to", "go ahead and" (an imperative's own lead). */
export declare const ORDER_LEAD: RegExp;
/** A second word that makes the first a subject, not a doing word: "rent is due", "test results are in", "lunch at noon". */
export declare const NOT_ORDERED: RegExp;
