import type { Reply } from './chat';
/** What a reply says, as text, with what the screen shows of how far it can be trusted: the line before it, a closest
 *  or disagreeing state, the files a sum left out, and where it came from. Kinds with nothing to say (a tool list, a
 *  tips card) give a short line naming them. */
export declare function replyText(r: Reply): string;
/** The line said above steps, without a step it repeats: "Label a crate: Write the date" over the step "Write the
 *  date" is "Label a crate" (review 1, H10-31: an exact match only missed a title before it). */
export declare function stepsHead(text: string, steps: string[]): string;
/** A plan's head and the steps to list under it. A plan whose one step is the plan itself ("Speed test") says it once:
 *  "Here is what I'd do: Speed test." with no list (adeeb111/MindBot#3, the same idea as stepsHead). */
export declare function planHead(name: string | undefined, labels: string[], any: boolean): {
    head: string;
    list: string[];
};
