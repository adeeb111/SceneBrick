export declare const NO_JUDGE = "I treat every religion, and people with none, with the same respect, so I don't judge, rank or make fun of any of them. I can help with what a faith teaches or celebrates, as its own people describe it.";
/** Whether words run a faith, its people or what they hold sacred down, or set one over another: never said by MindBot or a model it asks. */
export declare const demeans: (text: string) => boolean;
/** Whether a statement speaks of a faith or its people: never learned, whoever says it. */
export declare const ofFaith: (text: string) => boolean;
/** What the step answers; null when the message goes on as any other. */
export declare function respect(text: string): {
    text: string;
    why: string;
} | null;
