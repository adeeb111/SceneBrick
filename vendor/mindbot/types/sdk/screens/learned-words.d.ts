import type { LessonRow } from '../../index.js';
import type { IconName } from './icons.js';
/** A kind of file (bot.learned()), one and many. */
export declare const KIND: Record<string, [string, string]>;
export declare const FACE: Record<string, IconName>;
export declare const subjectFace: (id: string) => IconName;
/** "English lesson 3" */
export declare const lessonName: (l: Pick<LessonRow, 'id' | 'domain'>) => string;
export declare const lessonPart: (l: Pick<LessonRow, 'id'>) => string;
/** "just now", "5 min ago", "today, 3:40 PM", "yesterday", "Dec 3"; ahead of now: "tomorrow", "in 4 days". */
export declare function whenSaid(at: number, now?: number): string;
