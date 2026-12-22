export declare function wholeFollow(prev: string, text: string): string | null;
/** "who sent it?" after "how much is the plumbing invoice?" (no name: the thing it asked about), and "how many kids does
 *  she have?" after a question about "my sister": the question with that one in place of the pronoun, or null. */
export declare function pronounFollow(prev: string, text: string): string | null;
