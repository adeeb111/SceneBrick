/** The sentence as it now stands, and whether it corrects. */
export declare function correctionOf(text: string): {
    text: string;
    fix: boolean;
};
/** The sentence as a correction every reader takes: "actually …" when it corrects, else as it was. */
export declare const asFix: (text: string) => string;
