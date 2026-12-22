import type { Reply } from '../chat-types';
import type { ShellTool } from '../host';
/** The command that looks a question names: all the words of its name said (as they stand, "can I start"; or each, with one
 *  that tells, "agents", "passport"), two words or one long one. The one naming most wins. None for what something means,
 *  how it works or why. */
export declare function namedCommand(text: string, catalog: ShellTool[]): ShellTool | null;
/** A question that names a command that looks: that command run, its reading the answer. Null when none is named, or its
 *  inputs can't all be read from the question. */
export declare function byNamedCommand(text: string, o?: {
    why?: string[];
    signal?: AbortSignal;
}): Promise<Reply | null>;
/** At most this long for an Ask turn (milliseconds): past it, nothing more is waited for and the turn goes on. */
export declare const SHELL_TURN_MS = 6000;
export declare function byShell(text: string, o?: {
    why?: string[];
    signal?: AbortSignal;
    files?: string[];
}): Promise<Reply | null>;
