import type { Reply } from '../chat-types';
import { type Subject, type Fact } from './study';
import { type Profile } from '../voice-profile';
export declare const subjectOf: (docs: {
    path: string;
    name: string;
    units: {
        where: string;
        text: string;
    }[];
}[]) => Subject;
/** The thing a phrase names: the subject's own name for it, the longest one the phrase holds. */
export declare function thingOf(S: Subject, phrase: string): string | undefined;
/** A question on the subject, answered; `all` says every answer (MindBot B of the P6 gate: studied, search off), else
 *  only one worked out over two steps or more (MindBot A, the files lane: lanes/search.ts). */
export declare function subjectAnswer(text: string, S: Subject, all?: boolean, voice?: Profile): Reply | undefined;
export type { Fact };
