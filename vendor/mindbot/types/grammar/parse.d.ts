import { type Tok } from './tokens';
import { type Reading, type VForm } from './words';
export type Tag = 'DET' | 'POSS' | 'PRON' | 'PREP' | 'CONJ' | 'SUB' | 'WH' | 'REL' | 'AUX' | 'MOD' | 'NEG' | 'TO' | 'EX' | 'PART' | 'N' | 'PROPN' | 'V' | 'ADJ' | 'ADV' | 'NUM' | 'FIG' | 'PUNCT';
export interface Word extends Tok {
    tag: Tag;
    /** the word's base form (a verb's, a noun's singular) */ base: string;
    /** for a verb: which form */ form?: VForm;
    /** for a noun: written as more than one */ many?: boolean;
    /** every reading the tables gave, for checks that weigh another */ alts: Reading[];
}
export type Num = 'one' | 'many' | 'i' | 'you' | 'either';
export interface NounPhrase {
    start: number;
    end: number;
    head: number;
    num: Num;
    det?: string;
    text: string;
}
export interface VerbGroup {
    start: number;
    end: number;
    /** the first verb, the one that agrees with the subject */ finite: number;
    /** the verb that says what happens */ main: number;
    tense: 'past' | 'present' | 'future' | 'none';
    aspect: 'simple' | 'progressive' | 'perfect' | 'perfect-progressive';
    voice: 'active' | 'passive';
    modal?: string;
    sure?: 0 | 1 | 2;
    neg: boolean;
    /** "set up", "turn off" */ particle?: number;
}
export type ClauseKind = 'main' | 'condition' | 'reason' | 'time' | 'contrast' | 'relative' | 'reported' | 'other';
export interface Clause {
    verb: VerbGroup;
    subject?: NounPhrase;
    subjectWord?: string;
    kind: ClauseKind;
    agent?: NounPhrase;
    hedged: boolean;
}
export type SentenceType = 'statement' | 'yes-no' | 'wh' | 'embedded' | 'command' | 'exclamation';
export interface Parse {
    text: string;
    words: Word[];
    phrases: NounPhrase[];
    verbs: VerbGroup[];
    clauses: Clause[];
    type: SentenceType;
}
/** One sentence read. Load the tables first (`prepare` in words.ts). */
export declare function parse(sentence: string, base?: number): Parse;
