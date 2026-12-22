import type { Issue } from '../proofread';
import { type NounPhrase } from './parse';
/** The issues the parse finds in a text (its sentences one by one). `masked` is the text with quotes and code
 *  blanked (proofread's mask): nothing there is read. */
export declare function grammarIssues(text: string, masked?: string): Issue[];
export type { NounPhrase };
