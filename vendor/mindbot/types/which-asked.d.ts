/** Keeps the choices of a "which one?" just asked: each choice and the question it makes. */
export declare function askWhich(choices: [string, string][]): void;
/** The question a reply to the last "which one?" makes, or null: the reply names one choice and says little else. */
export declare function whichAnswered(text: string): string | null;
