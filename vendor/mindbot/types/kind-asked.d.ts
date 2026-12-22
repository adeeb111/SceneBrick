/** A noun asked with a word that names its kind ("the guest network"), where the answer names the same noun only with
 *  another kind ("Office network: …") and never the one asked, in any of its other words. The other kind is a word that
 *  names (not "paid", "annual", "working": those describe). */
export declare function anotherKind(question: string, answer: string): Promise<{
    asked: string;
    found: string;
} | null>;
