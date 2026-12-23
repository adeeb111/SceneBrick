/** The words that answer an asked word (itself included), lower case. */
export declare const sameAs: (w: string) => string[];
export declare const holdsFor: (question: string) => (a: string) => boolean;
export declare const latest: (kept: string[]) => string[];
