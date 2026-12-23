import { PARTS } from '../domains/amount-words';
import { stem, wordsOf, lemma } from './words';
import { number, type Amount, type Clock, type Day, type Num, type Value } from './read';
export interface Prop {
    v: Value;
    said: string[];
    was?: Value;
}
export interface Thing {
    name: string;
    you?: boolean;
    p: Map<string, Prop>;
}
export interface Pool {
    noun: string;
    words: string[];
    v: Num;
    who?: string;
    pred?: string[];
    at?: string[];
    said: string[];
    changed?: boolean;
}
export interface State {
    things: Thing[];
    pools: Pool[];
    each: {
        holder: string;
        noun: string;
        v: Num;
        said: string;
    }[];
    groups: {
        names: string[];
        pred: string[];
        said: string;
    }[];
    full: {
        thing: Thing;
        v: Num;
        said: string;
    }[];
    last?: Thing;
    lastNoun?: string;
    unread: number;
}
/** The thing these words name: all of its words, or all of theirs; null when two fit as well. */
export declare function thing(s: State, words: readonly string[], ok?: (t: Thing) => boolean): Thing | null;
/** Keeps the sentences of a message that measure, count or time something. Which ones. */
export declare function tellAmounts(text: string, at?: number): string[];
/** What holds after everything told, in order. */
export declare function state(said?: readonly string[]): State;
/** The state a set of lines says, read and dropped: a file's own sentences (reason-bridge.ts). */
export declare const stateOf: (lines: readonly string[]) => State;
export { stem, wordsOf, lemma, number, PARTS, type Amount, type Clock, type Day };
