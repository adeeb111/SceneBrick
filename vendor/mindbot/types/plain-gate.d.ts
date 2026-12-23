/** The words the reader leaves as typed, written out from the front-coded list (each starts with how many letters it
 *  shares with the word before, 0-9a-z). */
export declare function safeWords(): string[];
/** false: the reader would leave this message exactly as typed; true: it may change something */
export declare function mayChange(text: string): boolean;
