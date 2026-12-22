import type { Statement } from '../meaning/statement';
import type { RelProp } from '../relprops';
import { adjish, advish } from '../reading';
export interface Told {
    said: string;
    at: number;
    /** a guess it rests on, made when it was told ("I read \u201cShe\u201d as \u201cMina\u201d"): said with every answer that uses it, for as long as it is kept */
    read?: string;
    /** who taught it: absent for you; a teacher's name for what a teacher taught and enough of them agreed on */
    src?: string[];
}
/** A fact (q "one": about one named thing) or a rule about a kind (q "all"), or a limit ("notall": not every one). */
export interface Claim extends Told {
    q: 'one' | 'all' | 'notall';
    s: string;
    ss: string;
    /** relation: "isa", "be" (a property), a verb's base form, with its modal ("can fly") */
    v: string;
    /** the verb as a base form, as said ("need", "run"); "" for "isa" and "be" */
    vl: string;
    o: string;
    os: string;
    why?: string;
    whys?: string;
    /** only for those of the kind that are so ("that are sick", "with white tails", "in Pell"): the words' stems */
    r?: string[];
    /** only so when this holds ("Gruffins can fly if it is warm"), or always so unless it holds (`unless`) */
    if?: string;
    unless?: boolean;
    /** "most": so for most of the kind, not all: a member probably is */
    most?: boolean;
    /** how often, as said ("sometimes", "usually", "often"): never dropped, so "birds sometimes fly" is no rule */
    freq?: string;
    /** "only": this and nothing else of the relation ("Alpha only eats fish": not meat) */
    only?: boolean;
    /** said of the past ("flew", "has flown", "was"): not an answer to what holds now, nor the other way */
    past?: boolean;
    neg: boolean;
}
export interface Cause extends Told {
    c: string[];
    cs: string;
    e: string[];
    es: string;
    /** only while this holds ("when the safety system works") */
    w?: string;
}
/** what to do when (`k` absent), before doing something ("before"), after it ("after"), or how to tell it worked ("check": `a` is the sign) */
export interface Advice extends Told {
    c: string[];
    cs: string;
    a: string;
    k?: 'before' | 'after' | 'check';
}
export interface Steps extends Told {
    g: string[];
    gs: string;
    steps: string[];
}
export interface Pref extends Told {
    a: string;
    b?: string;
    sign: 1 | -1;
}
/** something that held and no longer does ("Dorrin used to guard the gate"): `base` is it said as if it still held */
export interface Was extends Told {
    base: string;
    bc: string[];
}
/** something tried and how it went ("I trimmed the wick and it did not help"); `ok` null: not said; `ctx`: what it was tried for */
export interface Tried extends Told {
    act: string;
    ac: string[];
    ok: boolean | null;
    ctx: string[];
}
/** one thing like another ("a Brindle is like a Morrow"): what holds for one may hold for the other, never surely */
export interface Like extends Told {
    a: string;
    as: string;
    b: string;
    bs: string;
}
/** something said, but not as so ("Alan might be young", "Petra will own the bakery"): the claims inside it, as they
 *  would read if it held, kept apart from what is so (meaning/statement.ts) and never reasoned from as a fact */
export interface Unsure extends Told {
    way: Statement['way'];
    core: string;
    likely?: boolean;
    claims: Claim[];
}
/** a teacher's sentence not yet accepted: who said it, and why it waits */
export interface Pending {
    said: string;
    at: number;
    src: string[];
    why: string;
}
/** what was replaced or revoked, and by what */
export interface Revision {
    said: string;
    at: number;
    by: string;
    src?: string[];
}
/** a question it could not answer, kept so it knows its own gaps */
export interface Gap {
    q: string;
    at: number;
}
export interface Prop extends Told, RelProp {
}
/** A relation: the situation (a FrameNet frame), each role's words, said as no or as past, and the sentence it was read from. */
export interface Rel extends Told {
    root: string;
    roles: Record<string, string>;
    neg: boolean;
    past: boolean;
}
export interface Book {
    claims: Claim[];
    causes: Cause[];
    advice: Advice[];
    steps: Steps[];
    prefs: Pref[];
    was: Was[];
    tried: Tried[];
    likes: Like[];
    pending: Pending[];
    history: Revision[];
    gaps: Gap[];
    rels?: Rel[];
    props?: Prop[];
    /** what was said, but not as so */
    unsure?: Unsure[];
}
export type Read = {
    claim: Claim;
} | {
    cause: Cause;
} | {
    advice: Advice;
} | {
    steps: Steps;
    at?: number;
} | {
    pref: Pref;
} | {
    was: Was;
} | {
    tried: Tried;
} | {
    like: Like;
} | {
    props: Prop[];
} | {
    unsure: Unsure;
};
export interface Answer {
    text: string;
    why: string;
    /** the files it rests on, when only files taught it */
    files?: string[];
}
export interface Study {
    asked: string[];
    accepted: string[];
    waiting: string[];
    rejected: {
        said: string;
        why: string;
    }[];
    failed: string[];
    shared?: number;
}
export declare const LISTS: readonly ['claims', 'causes', 'advice', 'steps', 'prefs', 'was', 'tried', 'likes', 'pending', 'history', 'gaps', 'rels', 'props', 'unsure'];
export declare const TAUGHT: readonly ['claims', 'causes', 'advice', 'steps', 'prefs', 'was', 'tried', 'likes', 'props', 'unsure'];
export declare const taught: (b: Book) => Told[];
export declare const empty: () => Book;
export declare const clean: (s: string) => string;
export declare const toks: (s: string) => string[];
export declare const DET: Set<string>;
export declare const head0Named: (ws: string[]) => boolean;
/** a noun phrase's key: lower case, no leading articles, the last word singular ("the blue Crystals" -> "blue crystal") */
export declare function key(ws: string[]): string;
export declare const STOP: Set<string>;
export declare const stem: (w: string) => string;
export declare const content: (s: string) => string[];
export declare const stems: (s: string) => string[];
export declare const MODAL: Set<string>;
export declare const BE: Set<string>;
export declare const NEG_AUX: Record<string, [string, string]>;
export declare const SEMI_NO: RegExp;
export declare const SEMI: RegExp;
export declare const AUXISH: (w: string) => true;
export declare const canVerb: (w: string) => true;
export declare const isAdj: typeof adjish;
export declare const isAdv: typeof advish;
/** the same word, or another form of it ("chases", "chase"): never only a sense two words share */
export declare function sameForm(a: string, b: string): boolean;
/** the same word, another form of it, or a word sharing one of its common senses ("bloom", "flower") */
export declare function same(a: string, b: string): boolean;
export declare function share(need: string[], have: string[]): number;
export declare const FAIL_WORD: RegExp;
export declare function covers(need: string[], have: string[]): boolean;
export declare const sameWords: (a: string[], b: string[]) => boolean;
export declare const SKIP: Set<string>;
export declare const MOSTLY: RegExp;
export declare const AT_TIMES: RegExp;
export declare const PRIVATIVE: RegExp;
export declare const relKey: (modal: string, base: string) => string;
export declare const bare: (v: string) => string;
export declare const relParts: (r: string) => {
    neg: boolean;
    past: boolean;
    mod: string;
    base: string;
};
export declare const modClass: (m: string) => string;
export declare function modalSays(h0: string, a0: string): boolean;
export declare const relEq: (have: string, asked: string) => boolean;
export declare function denies(a: Claim, b2: Claim): boolean;
export declare const COUNT: RegExp;
export declare const otherCount: (a: string, b: string) => boolean;
export declare function passesOn(v: string): boolean;
export declare const leadless: (ws: string[], prep: RegExp) => string[];
export declare const BOUND: RegExp;
export declare const LINK: Set<string>;
export declare const objEq: (have: string, asked: string, neg?: boolean) => boolean;
export declare const tensed: (w: string) => string;
export declare const cap: (s: string) => string;
export declare const FIX: RegExp;
export declare const unfix: (s: string) => string;
export declare function quote(said: string): string;
export declare const yours: (said: string) => string;
export declare const list: (xs: string[]) => string;
export declare const PARTICIPLE: RegExp;
export declare function verbBase(w: string): string | null;
export declare function doerVerb(n: string): string | null;
export declare const PAST_Q: RegExp;
