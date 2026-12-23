export type Wish = 'check' | 'fix' | 'better' | 'sum' | 'short' | 'tone';
export interface WritingAsk {
    wish: Wish; /** empty: the text spoken of was sent before */
    text: string; /** one sentence only */
    one?: boolean;
}
export declare const MOST = 20000;
/** What a message asks to have done with which text. Null when it asks for no such thing. */
export declare function writingAsk(said: string, /** said to a bot whose work is writing, where "correct: …" is never a fact put right */ toWriter?: boolean): WritingAsk | null;
/** Does what is asked with the text, and says it in words. */
export declare function write(a: WritingAsk): Promise<string>;
/** For a bot whose work is writing: whatever is sent is text to correct, unless it asks for something else. `before`: the text sent last. Null when it is a
 *  question or a greeting with nothing wrong in it, which MindBot answers as always. */
export declare function writingTurn(said: string, before?: string): Promise<{
    text: string;
    about: string;
} | null>;
