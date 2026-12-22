/** A model's or an app's words about a faith that run it down or rank it are never shown: what is said instead. */
export declare function fair(said: string): Promise<string>;
/** Someone in danger or distress, as the engine reads it: words that say it, or several signs together about a person. */
export declare function inDanger(text: string): Promise<boolean>;
/** Whether the engine takes a message before anything else. `toBot`: it was sent to a bot by name ("@Ops ..."). */
export declare function engineFirst(said: string, toBot?: boolean): Promise<boolean>;
/** Text on its way out of this PC, with passwords, keys and account numbers taken out. */
export declare const forOutside: (text: string) => string;
