export type Way = 'so' | 'possible' | 'future' | 'denied' | 'open' | 'condition' | 'choice' | 'reported' | 'over';
export interface Statement {
    way: Way;
    /** the plain claim inside, said as if it held ("Alan might be young": "Alan is young"); only for possible, future,
     *  denied and open ("would be", "should be": said, but not whether it is) */
    core?: string;
    /** possible: said as likely ("probably", "I think"), not only as possible */
    likely?: boolean;
    /** on a condition said as "if" whatever word said it ("provided that", "as long as"): the one form its reader knows */
    form?: string;
    /** on a condition that may not hold ("if", "unless", "provided"), not only at a time ("when", "until") */
    iffy?: boolean;
    /** so, but only this part of the sentence (the rest is someone's word for why) */
    main?: string;
    /** the modal it was said with, when there is one ("may", "will") */
    modal?: string;
}
/** whether a verb's plain form is one of saying or believing */
export declare const says: (verb: string) => boolean;
export declare const PLACE_TO: RegExp;
/** How one sentence is said, and the plain claim inside it. */
export declare function statementOf(sentence: string): Statement;
/** Whether a text not said as so may still say a rule about anyone: with "if", with "will", or as likely ("if someone is
 *  kind they will surely be red"); never as only possible, as someone's word, denied or over. */
export declare const asRule: (text: string) => boolean;
/** A text without what is in it only as someone's word for why. */
export declare const soPart: (text: string) => string;
/** Whether every sentence of a text is said as so: only then may a reader that keeps plain facts read it. */
export declare const asSo: (text: string) => boolean;
