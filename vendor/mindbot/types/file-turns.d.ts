import { type Doc, type Answer, whatHead } from './find';
import type { Meaning } from './meaning';
/** A word the documents of this turn have, as typed ("vpls" where a file says VPLS), is theirs: never "fixed" to a
 *  common word. The plain-words changes that undo none of those, and the text with the documents' words put back
 *. Only the words plain() would change are looked for. */
export declare function keepDocWords(text: string, changes: [string, string][], docs: Doc[]): {
    text: string;
    changes: [string, string][];
};
/** The words of the turn's documents, then of every indexed file (`knows`), kept as typed. */
export declare function ownWords(text: string, changes: [string, string][], docs: Doc[], index?: {
    knows?: (words: string[]) => Promise<string[]>;
}): Promise<{
    text: string;
    changes: [string, string][];
}>;
/** The same for words any indexed file has (the folder index's own list of words, `knows`), not only the files read
 *  for this turn. */
export declare function keepIndexWords(text: string, changes: [string, string][], knows: (words: string[]) => Promise<string[]>): Promise<{
    text: string;
    changes: [string, string][];
}>;
/** A word English has, by WordNet, that was only guessed to be a slip stays as typed: "roofer" is a roofer, never a
 *  "woofer". A known slip from the table is still read as meant. */
export declare function keepEnglish(text: string, changes: [string, string][], guessed: string[]): Promise<{
    text: string;
    changes: [string, string][];
}>;
/** Words the app's tools are named or described by, as this turn's sources hand them (Sources.tools), stay as typed. */
export declare function keepToolWords(text: string, changes: [string, string][], tools: (q: string) => {
    id: string;
    label: string;
    about: string;
}[] | Promise<{
    id: string;
    label: string;
    about: string;
}[]>): Promise<{
    text: string;
    changes: [string, string][];
}>;
/** The app's own words stay as typed too: its name, Host.words.own, the names of its features, and any word its
 *  findTools knows ("redact" is not "react"). */
export declare function keepAppWords(text: string, changes: [string, string][], h: {
    name?: string;
    words?: {
        own?: string[];
    };
    appMap?(): unknown;
    findTools?(q: string): unknown;
}): Promise<{
    text: string;
    changes: [string, string][];
}>;
/** A thing called by the name you gave it ("is bgp up on the ottawa core" after "the ottawa core is PE1-OTT"): the
 *  question with the name in its place, which is what the files say; the text as it was otherwise. */
export declare function byNames(text: string, names: {
    called: string;
    name: string;
}[], note: (s: string) => void): string;
/** The question with its state word swapped for the opposite ("is bgp up on PE1" -> "is bgp down on PE1"), or null
 *. */
export declare function oppositeState(q: string): string | null;
/** A yes or no about a state ("is bgp up on PE1"): the lines that say the opposite state of the same thing answer it
 *  too, and are added to the answer, never left out because they lack the word asked. */
export declare function withOpposite(q: string, a: Answer, docs: Doc[], k: number, m: Meaning | null | undefined, note: (s: string) => void): Promise<Answer>;
export { whatHead };
/** The words no file has that are what is asked about, so the lines with the other words are about something else
 *: the action of an order ("erase the case folder", "ssh into the router"), and the last word of a question
 *  whose lines hold just one other word of it ("router" for "my router password"; "net pay this period" found by "net
 *  pay" is the answer), and with kindToo the kind a "what is the …" asks for (whatHead). Empty when none. */
export declare function absentHeads(question: string, absent: string[], kindToo?: boolean): string[];
