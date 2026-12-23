import type { Reply } from '../chat-types.js';
import type { Shell, ShellTool } from '../host.js';
import { commandLine } from '../investigate.js';
export { pathKey, samePath, inFolder, inFolders } from '../paths.js';
export type { Reply, Cite } from '../chat-types.js';
export type { Shell, ShellRun, ShellTool, ShellInput } from '../host.js';
export type { Investigation, Step, Evidence } from '../investigate.js';
/** The shell line for a command and its inputs (the one the planner writes): `name --input value`, positional ones bare. */
export { commandLine };
/** Off, Look or Act, as the person sets agents in the app. */
export type AgentAccess = 'off' | 'look' | 'act';
/** The app's state for an agent: whether answers are ready, and how far the reading of its files is. */
export interface AgentStatus {
    ready: boolean;
    reading?: {
        done: number;
        total: number;
    } | null;
    runs?: number;
    note?: string;
}
/** A file an agent may use, as list_files gives it. */
export interface AgentFile {
    name: string;
    path: string;
    type?: string;
    size?: number;
    pages?: number;
    modified?: number;
    text?: boolean;
}
/** MindBot's own abilities, by id: never a command's (a command with one of these names is left out). */
export declare const OWN: readonly ['ask', 'status', 'list_files', 'investigate'];
/** The `ask` answer: the reply, then each source as file, page and the line it rests on. */
export declare function askResult(r: Reply): {
    text: string;
    data: unknown;
};
/** An app's sources kept to some folders, for an agent's question: the files listed, the workbooks and what may be
 *  read are only those inside them (by inFolders: any way of writing a path). An item with no path is not a file
 *  and cannot be shown to be inside, so it is left out. The rest of the sources as they are. */
export declare function keptToFolders<S extends {
    docs?: () => Promise<{
        path?: string;
    }[]>;
    books?: (text: string) => Promise<{
        path?: string;
    }[]>;
    read?: (path: string) => Promise<Uint8Array>;
}>(src: S, folders: readonly string[]): S;
/** A command's name as an AppDoor id: lower case, letters, digits, _ and -, starting with a letter. */
export declare const abilityId: (name: string) => string;
export interface AbilitiesOptions {
    /** The app's id for AppDoor ("pdfbrick") and its version. */
    app: string;
    version: string;
    /** Its title, in the words of MindBot's abilities ("PDFBrick"). */
    title?: string;
    /** The app's shell commands: one ability each. */
    catalog?: ShellTool[];
    /** Which of MindBot's own abilities the app gives (as it gives agentCalls the hooks for them). */
    ask?: boolean;
    status?: boolean;
    files?: boolean;
    investigate?: boolean;
    /** What the app answers from, for the agent ("the person's own files", the default). */
    from?: string;
    /** The data the app's answers hold: personal unless said. */
    dataClass?: 'general' | 'personal';
    /** The app's look for AppDoor's yes card (its accent colour, icon...), passed to AppDoor as the manifest's `brand`. */
    brand?: Record<string, unknown>;
}
/** The manifest AppDoor opens with: the app's commands and MindBot's abilities, and its shell over the commands. */
export declare function abilitiesOf(o: AbilitiesOptions): Record<string, unknown>;
/** Off, Look and Act as AppDoor's settings for agents on this PC (remote agents keep their own switch, in AppDoor). `folders`: the
 *  folders agents may use (full paths), AppDoor's scope "folder": a command's file, files and folder inputs are held to them, and
 *  with none given such a command is refused. */
export declare const settingsFor: (a: AgentAccess, folders?: string[]) => {
    on: boolean;
} | {
    on: boolean;
    max_level: string;
    personal: boolean;
    groups: {
        '*': boolean;
    };
    tools: {
        '*': string;
    };
    scopes?: {
        folder: string[];
    } | undefined;
};
export interface AgentCallsOptions {
    title?: string;
    /** The app's shell: its commands run here as lines, and investigate plans over them. */
    shell?: Shell;
    /** Asks the app's MindBot, with the app's own sources kept to `folders` when given (keptToFolders). */
    ask?: (question: string, signal: AbortSignal, scope: {
        folders?: string[];
    }) => Promise<Reply>;
    /** The folders agents may use, read on every call (none given: all the app's own). */
    folders?: () => string[] | undefined;
    status?: () => Promise<AgentStatus>;
    files?: (o: {
        words?: string;
        folder?: string;
        type?: string;
        limit: number;
    }) => Promise<AgentFile[]>;
}
/** One call from AppDoor: the ability's id, its inputs (checked by AppDoor), and whether it is a dry run. */
export interface AgentCall {
    tool: string;
    args: Record<string, unknown>;
    signal?: AbortSignal;
    preview?: boolean;
}
export type AgentAnswer = {
    ok: boolean;
    result: unknown;
};
/** AppDoor's `work` callback for an app with MindBot: what each ability does. */
export declare function agentCalls(o: AgentCallsOptions): (c: AgentCall) => Promise<AgentAnswer>;
/** What to put in each AI app's settings to reach the app (`YourApp.exe --mcp`, AppDoor's helper): Claude Desktop,
 *  VS Code, Cursor and Claude Code (its command line, and its .mcp.json), with where it goes. */
export declare function setupSnippets(o: {
    name: string;
    command: string;
    args?: string[];
}): {
    app: string;
    file: string;
    json: string;
}[];
