export type Example = {
    text: string;
    relation: string;
    subject: string;
    object: string;
};
export type Meaning = {
    relation: string;
    subject: string;
    object: string;
};
export declare class DevelopmentalLab {
    private patterns;
    private blocked;
    private observations;
    private readonly enabled;
    constructor(enabled?: boolean);
    observe(e: Example): boolean;
    interpret(text: string): Meaning | undefined;
    /** Blocks every pattern the text fits (its fixed words in place, slots of one or more words). */
    reject(text: string): void;
    /** Takes back a rejection: the patterns blocked by that text alone are open again. */
    allow(text: string): void;
    private rejected;
    stats(): {
        observations: number;
        candidates: number;
        eligible: number;
    };
    clear(): void;
}
