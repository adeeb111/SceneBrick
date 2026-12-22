import type { MindBot, MindFact } from '../../index.js';
export interface MemoryPane {
    draw(about?: string | null): Promise<void>;
}
/** "Your sister: Mia", "Sarah's age: 29". */
export declare const factLine: (f: Pick<MindFact, 's' | 'rel' | 'o' | 'negated' | 'label'>) => string;
export declare function memoryPane(o: {
    el: HTMLElement;
    bot: Promise<MindBot>;
    shown: () => boolean;
    learned: () => void;
    mapEmpty?: string;
}): MemoryPane;
