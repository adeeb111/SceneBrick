import type { Offer } from '../host.js';
import type { Ability, Finding } from './apps.js';
import type { BotProfile } from './bots.js';
import { type ModelEntry, type Models, type Msg } from './models.js';
export interface Reach {
    tools: Ability[];
    nameOf(app: string): string;
    look(a: Ability, args: Record<string, unknown>): Promise<Finding>;
    offer(a: Ability, args: Record<string, unknown>): Offer;
}
export interface Thought {
    text: string;
    offers: Offer[]; /** what was looked at, in order */
    looked: string[];
    usd: number;
    calls: number; /** nothing was looked at: it is the model's own knowledge */
    own: boolean;
}
/** Only the inputs a tool has, each of its own kind; what is missing that it must have. */
export declare function checkedArgs(a: Ability, x: unknown): {
    args: Record<string, unknown>;
    missing: string[];
};
export declare function unfounded(text: string, given: string): string[];
export declare function think(models: Models, e: ModelEntry, question: string, reach: Reach | null, o?: {
    bot?: BotProfile | null; /** text to answer from, with where it is from */
    passages?: {
        from: string;
        text: string;
    }[]; /** what was said before, newest last */
    before?: Msg[];
    signal?: AbortSignal;
    step?(what: string): void; /** how many times it may look or propose (6) */
    steps?: number;
}): Promise<Thought>;
