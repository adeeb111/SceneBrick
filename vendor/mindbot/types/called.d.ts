import type { Reply } from './chat';
export declare function nameFrom(t: string): string | null;
export declare const calledNow: (given?: string) => string;
/** Gives it a name; null or empty goes back to the first one. False when that is no name. */
export declare function rename(name: string | null): boolean;
export interface Heard {
    text: string;
    reply?: Reply;
}
/** A message as it is meant for the one called: its name in front taken off, and a message about the name answered here. */
export declare function hear(text: string, given?: string): Heard;
/** A reply in the name it goes by. Only its own lines: an answer's quotes, and text from a file or the person, stay as they are. */
export declare function inName(r: Reply, given?: string): Reply;
