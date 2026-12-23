/** The short form of a unit as written ("litres", "L": "l"), or undefined for a word that is none. */
export declare const unitOf: (w: string) => string | undefined;
/** What a unit measures, and the words people ask for it with: "how heavy" is a mass, "how warm" a temperature. */
export declare const MEASURES: {
    units: RegExp;
    words: string;
}[];
