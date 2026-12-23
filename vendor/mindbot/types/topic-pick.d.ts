export declare const asksHistory: (text: string) => boolean;
/** The topic the question asks, or undefined. `topics` are in list order (narrower first). */
export declare function pickTopic<T extends {
    re: RegExp;
}>(text: string, topics: readonly T[]): T | undefined;
