/** A thing asked about as the cause: "is my DNS the problem", "could the router be the culprit", "is it the VPN causing
 *  this" (trouble.ts: a what's-wrong question). */
export declare const IS_THE_CAUSE: RegExp;
/** How one's own thing is now, asked: "is my wifi bad", "is the internet ok right now", "is everything ok", "is my
 *  connection working" (trouble.ts: measured, never answered from a sentence told). */
export declare const STATE_ASKED: RegExp;
/** Plain words of a complaint, beyond how a thing fails (trouble.ts): "internet sucks rn", "text is too small", "my plan
 *  is 500 mbps but i get 90", "the wifi is garbage". */
export declare const COMPLAINED: RegExp;
