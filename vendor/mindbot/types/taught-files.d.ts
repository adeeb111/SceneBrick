import type { Answer, Book } from './lessons';
import type { Sources } from './chat';
/** Takes out of `b` what one file taught (a record only it taught goes; one others taught too keeps them). How many
 *  records went. */
export declare function untaughtIn(b: Book, path: string): number;
/** Takes back everything one file taught, when the file is forgotten, deleted or changed. How many records went. */
export declare function forgetTaughtBy(path: string): number;
/** What files taught, named in an answer: each file by its name ("zoo.txt taught me" says "your file zoo.txt says"), and
 *  an answer resting only on files never says "you told me": you said none of it. */
export declare function fromFiles(a: Answer): Answer;
/** What a given file taught when it was studied, left out of a copy of what was taught (answerWithLines: the file's
 *  lines given this turn say it, and are cited). `names`: the given files' names. */
export declare function leaveOut(b: Book, names: string[]): void;
/** Whether a file that taught it is given this turn (not only kept by study): then the file answers, its lines cited
 *  (chat.ts: the stages, then the lines read with what you taught), and what study kept of it only when nothing does. */
export declare const fileGiven: (files: string[], src: Sources) => Promise<boolean>;
