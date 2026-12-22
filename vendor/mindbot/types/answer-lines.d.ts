/** Of these, the ones whose text holds a value of the kind asked. For money, a plain number counts only when nothing
 *  holds money ("14,812.36" with no currency is an amount; next to "$80.20" it is not the one asked). */
export declare function holdingAsked<T>(kind: string, xs: T[], text: (x: T) => string): T[];
/** Passages that hold a value of the kind asked first, when the first one holds none (a blank form's field names what
 *  is asked and holds nothing); never hidden. Null when the order stays. */
export declare function askedFirst<T extends {
    text: string;
}>(wants: 'date' | 'money' | 'count', ps: T[]): T[] | null;
/** A question for an amount, a date or a count is answered line by line: the lines that hold none of that kind are left
 *  out, though another line beside them holds one. Null when every line holds one, or none does. */
export declare function answeringLines<T>(wants: 'date' | 'money' | 'count', cites: T[], lines: string[]): {
    cites: T[];
    text: string;
} | null;
/** Of the words of a question no file has, those that name something the files would have to say: not the question's
 *  own verbs ("do we pay", "did we put down", reading.ts questionVerbs) nor a word naming the kind of value asked
 *  ("date", evidence.ts askedValue). */
export declare function notAsked(q: string, absent: string[]): Promise<string[]>;
