/** True when the text says a problem is gone ("my internet is not slow anymore", "the wifi stopped dropping"): no
 *  problem to measure or troubleshoot. A question ("why is it not slow?") is not a report, and neither is one that
 *  says another problem too ("it isn't slow, it keeps dropping"). */
export declare function gone(text: string, note?: (s: string) => void): boolean;
/** True when the text is clearly not a complaint to measure via a sure Host.problems match (issue #6): a definition,
 *  how-to, who/which/list question, or a "fine now" statement. */
export declare function notComplaint(text: string): boolean;
