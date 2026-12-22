import type { Reply } from '../chat-types';
import type { ResearchDialogue } from './dialogue';
import type { MindBotV2 } from './v2';
export interface ResearchParts {
    research: {
        curriculum: string;
        refresh?: () => Promise<void>;
        prepare?: () => Promise<void>;
        sourceName?: (id: string) => string;
    };
    engine(): Promise<MindBotV2>;
    ledgerOf(): Promise<{
        refused(path: string): boolean;
    }>;
    advancedLine(): Promise<string>;
    get(): ResearchDialogue | undefined;
    set(d: ResearchDialogue): void;
}
/** A /study command, or a question in plain words; null when it has nothing to say. */
export declare function researchAnswer(c: ResearchParts, text: string, explicit: boolean): Promise<Reply | null>;
