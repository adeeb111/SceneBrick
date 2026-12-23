import type { Teacher } from './host';
import { LISTS, type Advice, type Answer, type Book, type Cause, type Claim, type Gap, type Like, type Pending, type Pref, type Prop, type Rel, type Revision, type Steps, type Study, type Tried, type Unsure, type Was, quote, taught } from './lessons/types';
export { LISTS, taught, quote, type Unsure };
export type { Advice, Answer, Book, Cause, Claim, Gap, Like, Pending, Pref, Prop, Rel, Revision, Steps, Study, Tried, Was };
export declare function book(): Book;
export declare const save: (b: Book) => void;
/** One way of saying each relation, for a sentence taught (a clause, no question mark) */
export declare function oneWay(t: string): string;
/** The same for a question: "Is X Ved by Y?" is "Does Y V X?", "Who is X Ved by?" and "Who does X work for?" are "Who
 *  Vs X?", "Who is X's employer?" is "Who employs X?" */
export declare function oneWayAsked(t: string): string;
/** Whether a sentence can be kept as taught (its words' dictionary pages loaded): what the message is was read once,
 *  for every step (turn.ts). */
export declare function keepable(text: string): Promise<boolean>;
/** Reads what you taught, keeps it, and says back what was kept; null when nothing in it reads as a lesson. */
export declare function learn(text: string, now?: number, src?: string[]): Promise<string | null>;
export declare const OWN: readonly ['claims', 'causes', 'advice', 'steps', 'tried', 'was'];
export type Newest = {
    said: string;
    at: number;
};
export declare const newestOf: (b: Book) => Newest;
/** Keeps what a sentence says only as possible ("round people are said to be kind"), read by another reader into plain
 *  ones ("If someone is round then they are kind."): an answer that rests on it is said as possible. Whether it was kept. */
export declare function learnUnsure(text: string, plain: readonly string[], now?: number): Promise<boolean>;
export declare function absorb(b: Book, text: string, now: number, src?: string[], newest?: Newest): {
    said: string[];
    notes: string[];
} | null;
/** Forgets what was taught about something ("forget that every Zeron requires a blue crystal", "forget what I taught
 *  you about Zerons"); the number of things forgotten, or null when the request names nothing taught. */
export declare function forget(text: string): Promise<number | null>;
/** Forgets every taught thing, and every situation read from one, whose sentence has all these words (lower case,
 *  no little words): forget-told.ts, for every store at once. How many went. */
/** Erases everything taught, with its history (purgeTold in forget-told.ts). */
export declare function purgeLessons(): void;
/** A question answered with what you taught and, for this question only, the sentences of the file lines that may
 *  answer it (`lines`, each with its file's name), read by the same grammar into the same reasoning: "Machine A is a
 *  Velon" in one file and "every Velon uses a crystal" in another answer "what does Machine A use?". Nothing of the
 *  files is kept. Null when the files' lines add nothing to what you taught. At most 16 sentences are read. */
export declare function _withScratch<T>(fn: (api: {
    hasMine: boolean;
    reset: (given?: string[]) => void;
    setBudget: (b?: {
        maxMs?: number;
        signal?: AbortSignal;
    }) => void;
    sentencesOf: (s: string) => string[];
    learn: typeof learn;
    answer: typeof answer;
    claims: () => readonly Claim[];
}) => Promise<T>): Promise<T>;
export declare function answerWithLines(question: string, lines: {
    text: string;
    from: string;
    modified?: number;
}[], opts?: {
    signal?: AbortSignal;
    maxMs?: number;
}): Promise<(Answer & {
    from: string[];
    disagree?: boolean;
}) | null>;
/** Forgets what was taught at or after a time (`since`, the start of the turn that kept it) and up to `until` (its
 *  end, for Undo of one reply): what one sentence made, found by when it was made rather than by its words, so nothing
 *  else that shares them goes. No copy is kept. */
export declare function forgetSince(since: number, until?: number): number;
/** What you taught (not a teacher), one line per time it was kept (a sentence, or the sentences of one message),
 *  said back as about you: for Memory (my-mind.ts) and "what did I tell you", so nothing taught is kept unseen. */
export declare function toldLessons(): {
    at: number;
    label: string;
}[];
/** Each thing taught, as what it says (its list and its parts, not when or in what words it was said), so the same
 *  thing read from another sentence can be found: forget-told.ts forgets by this. */
export declare function taughtShapes(): {
    shape: string;
    at: number;
}[];
/** Forgets what was taught whose shape is one of these, with what it replaced; how many went. */
export declare function forgetShapes(shapes: Set<string>): number;
export declare function forgetWords(want: string[]): Promise<number>;
/** Keeps what a statement says as situations with its roles (for a statement another store kept, such as a fact
 *  about someone named): nothing else of it is read or kept here. Returns how many were kept. */
/** The situations kept from the words a fact about a named thing was told in (keepRel): taken away when that fact is
 *  corrected or forgotten in Memory, so the two copies never disagree. */
export declare function dropRelsSaidIn(said: string): number;
export declare function keepRel(text: string, now?: number): Promise<number>;
/** A question asked of the situations kept, by their roles; null when none answers it. */
export declare function askRel(question: string): Promise<Answer | null>;
export declare function answer(question: string): Promise<Answer | null>;
/** An answer named by the files it rests on, when files taught anything ("your file team.txt says", never "you told me"). */
export declare const fileNamed: <T extends {
    text: string;
    why: string;
}>(a: T) => Promise<T>;
/** Whether a message names something you taught (a thing, a kind, something like it): then what was taught is asked
 *  first, before small talk ("are krells afraid of thunder?") or files. */
/** Names you gave a thing ("the ottawa core is PE1-OTT", "our main office is HQ-2"): what you called it and the name,
 *  for reading the next question by the name. A name is one word written with a capital, a
 *  digit or a dash; "the creek is cold" gives none. */
export declare function namesGiven(): {
    called: string;
    name: string;
}[];
export declare function mentions(text: string): boolean;
/** A turn about what was taught rather than teaching: "study Tambers" (with the host's teachers), "confirm that",
 *  "forget what Ada taught you", "how well do you know Tambers?", "why can't you tell me whether ...". */
export declare function about(text: string, teachers: Teacher[]): Promise<Answer | null>;
/** An answer to a question asked as so, said as the answer to it asked with a no: "Yes" is "No", "Probably" is
 *  "Probably not", "Possibly" "Possibly not"; an answer that says neither ("I don't know", two that disagree) stays. */
export declare function turned(text: string): string;
/** Studies something with the host's teachers: asks each for what it lacks (an explanation, exceptions,
 *  counterexamples, the questions it couldn't answer), reads the replies as lessons, and keeps only what
 *    - enough teachers said (two; with one teacher, nothing is kept until you confirm it),
 *    - no teacher contradicts, and nothing you told contradicts (what you told always wins),
 *    - and passes an exam it sets itself, offline, with no teacher: everything you taught is asked again with the new
 *      thing taken in, and must answer the same, and the new thing must answer as taught.
 *  The rest waits ("not qualified") or is turned away, with why. Taken in, it carries the teachers' names. */
export declare function study(about: string, teachers: Teacher[], timeoutMs?: number): Promise<Study>;
/** "confirm that" / "reject what Ada said": what teachers said in the last study, waiting for you. Only those words:
 *  "keep it" or "drop it" may be about anything. */
export declare function settle(text: string): Promise<string | null>;
/** "forget what Ada taught you": Ada's word taken back. What only Ada said goes; what others agreed with goes back to
 *  waiting, since fewer teachers now say it; what you confirmed stays, as yours; what of Ada's waits is dropped. */
export declare function revoke(text: string): Promise<string | null>;
/** Says what a study did, plainly. */
export declare function studied(about: string, s: Study): string;
