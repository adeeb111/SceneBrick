export type VerbRel = 'paid' | 'billed' | 'due' | 'received' | 'usage' | 'coverage';
/** The relation one word says, by its own form, else by the dictionary's base form of it. */
export declare function verbRel(word: string, lemma?: (w: string) => string | undefined): VerbRel | undefined;
/** Every relation the words of a question say, first said first ("did I pay what they billed": paid, billed). Two-word
 *  verbs ("shell out") are read before their words alone. */
export declare function verbsOf(text: string, lemma?: (w: string) => string | undefined): VerbRel[];
