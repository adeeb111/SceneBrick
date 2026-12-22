export declare const CODE_ASKED: RegExp;
/** The words of a question about a novel */
export declare const NOVEL_ASKED: RegExp;
/** A question a studied subject works out (subject/ask.ts): a dependency, a layer, amounts compared, two things side by side */
export declare const SUBJECT_ASKED: RegExp;
/** A question about what is in your own files or records, or what you paid (lanes/search.ts): with no file anywhere,
 *  nothing else can answer it. Never how to do something, why, or an error pasted in: those have answers of their own. */
export declare const ABOUT_FILES: (t: string) => boolean;
/** A question about commands: it says so, or names an everyday command. */
export declare const EVERYDAY_WORDS: string[];
/** A question for the built-in Linux command guide (lanes/search.ts command()). */
export declare const linuxy: (q: string) => boolean;
/** A question about the Stoics: only that one reads the Stoic texts (lanes/search.ts). */
export declare const STOICAL: RegExp;
/** Words that name a part of a document, not what it says: "the cancellation clause" is the line about cancelling. */
export declare const PART_WORDS: RegExp;
/** Asking to see where the answer above came from: "show me the supporting page", "open the source", "where does it
 *  say that" (sdk/ui.ts opens the newest earlier answer's first source). */
export declare const SHOW_SOURCE: RegExp;
/** Asking for the answer above again in plainer, shorter words: "explain that in simpler terms", "say that simpler",
 *  "in plain words", "what does that mean" (sdk/ui.ts). */
export declare const SAY_SIMPLER: RegExp;
/** "Why?" said alone after an answer: why that answer (sdk/ui.ts answers from the answer above). */
export declare const WHY_ABOVE: RegExp;
/** A question about the file in front of the person: "what is this document about?". */
export declare const THIS_FILE: RegExp;
/** A question for one fact of a file, not its text: its length in pages (the host's own facts bring their own words). */
export declare const PAGE_COUNT: RegExp;
/** A question for what differs between two files. */
export declare const DIFFERS: RegExp;
/** A file asked about by its name: "what does router-notes say?", "what's in lease.txt?", "what is lease.pdf about?",
 *  "tell me about lease.pdf" (lanes/ask.ts sums it up). The name is the first group that matched. */
export declare const FILE_NAMED_ASK: RegExp;
