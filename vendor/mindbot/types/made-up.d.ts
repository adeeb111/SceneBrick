/** A short message of made-up words ("asdkjh qwe", "fjfj kdkd"): one at least is mashed keys (gibberish), and none
 *  is a word the dictionary (WordNet, lexicon.ts) or the plain-words list knows. */
export declare function mashed(text: string): Promise<boolean>;
/** A message of one made-up word: a single letter, or letters with no vowel, a long run of consonants, or a row of
 *  the keyboard from its start ("asdf", "qwerty", "zxcvb"; never "property" or "liberty"). */
export declare function gibberish(text: string): boolean;
