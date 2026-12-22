/** words that open a sentence or follow its subject and say only that it came next */
export declare const NEXT: RegExp;
export declare const THEN: RegExp;
/** a time of day a sentence is set in, in the order the day runs; yesterday comes before today's */
export declare const PHASES: [RegExp, number][];
/** the four directions and their one-letter forms */
export declare const DIRS: readonly ['north', 'south', 'east', 'west'];
export declare const OPPOSITE: Record<string, string>;
/** a need a person feels, the place it sends them and the thing they take for it: what everyone knows of hunger and
 *  tiredness (the ordinary world, not anything told) */
export declare const NEEDS: Record<string, {
    place: string;
    thing: string[];
}>;
/** colours a thing can be said to be */
export declare const COLOURS: RegExp;
/** words for how many, said back */
export declare const COUNT: string[];
/** the words a story's questions open with, read by world.ts */
export declare const Q: {
    where: RegExp;
    whenWhere: RegExp;
    firstWhere: RegExp;
    isIn: RegExp;
    whatIn: RegExp;
    holding: RegExp;
    whoHas: RegExp;
    whoHadBefore: RegExp;
    hasIt: RegExp;
    howMany: RegExp;
    gaveTo: RegExp;
    received: RegExp;
    gaveWhat: RegExp;
    gaveWhom: RegExp;
    path: RegExp;
    relOf: RegExp;
    ofRel: RegExp;
    willGo: RegExp;
    whyGo: RegExp;
    whyGet: RegExp;
    colour: RegExp;
};
