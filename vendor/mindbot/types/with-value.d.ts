/** The question with the thing it names put as the line's value, and that value; or null when the line holds no value,
 *  or no words of the question name what the line is about. */
export declare function withFileValue(question: string, line: string): {
    asked: string;
    value: string;
} | null;
