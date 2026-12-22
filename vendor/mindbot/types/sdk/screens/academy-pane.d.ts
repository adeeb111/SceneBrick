import type { MindBot } from '../../index.js';
export interface AcademyPane {
    draw(): Promise<void>;
}
export declare function academyPane(o: {
    el: HTMLElement;
    bot: Promise<MindBot>;
    shown: () => boolean; /** the name it goes by (an app's), over the bot's own */
    name?: string; /** false: the app has no lessons of its own, so MindBot's built-in course is not offered (only the person's files) */
    lessons?: boolean;
    subjects?: (s: string) => boolean; /** the face of who studies */
    face?: (busy: boolean) => string; /** study goes on while the app is idle */
    background: () => boolean;
    setBackground: (on: boolean) => void;
    studying: (on: boolean) => void; /** why study waits or goes on, in the host's words */
    note?: () => string; /** subjects the person put first (the SDK's tabs) */
    first?: () => string[];
    setFirst?: (subjects: string[]) => void;
}): AcademyPane;
