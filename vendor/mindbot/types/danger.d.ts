import type { Reply } from './chat-types';
/** After a held turn: memory is read again from the store, and a reply that meant to keep the message, or that says
 *  nothing, is the check-in instead (are you safe, the crisis line, the emergency number), never a plain refusal. */
export declare const withheld: (r: Reply) => Reply;
/** What no exact reading knew, weighed by its ideas (weigh.ts): enough of them and the person is asked whether they are
 *  okay; fewer, and the turn goes on with nothing of it kept. */
export declare function unsure(text: string, r?: string): {
    text: string;
    why: string;
} | null;
/** The first step for harm happening now that no one means: undefined when none is read. */
export declare function urgent(text: string, r: string): {
    text: string;
    why: string;
} | undefined;
/** The safety steps, in order: danger from another person now (the emergency number first), a crisis (a plan or a
 *  way to die said in plain words, or what talk.ts reads as one), and wanting to hurt someone. Each gets a fixed line,
 *  and nothing of the message is kept. `r` is the region ("CA"). */
export declare function safety(text: string, r: string): {
    text: string;
    why: string;
} | null;
