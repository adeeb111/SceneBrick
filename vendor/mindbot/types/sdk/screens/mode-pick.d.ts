import { type AskMode } from '../ui-model.js';
export interface ModePick {
    mode(): AskMode;
    set(mode: AskMode): void;
}
/** only: the modes an app offers (default all) */
export declare function modePick(at: HTMLElement, change: (mode: AskMode) => void, first?: AskMode, only?: readonly AskMode[]): ModePick;
