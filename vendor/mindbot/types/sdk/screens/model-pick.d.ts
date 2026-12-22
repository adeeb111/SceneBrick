import type { ModelEntry } from '../models.js';
import { type Pick } from './pick.js';
export interface ModelChoices {
    list(): readonly ModelEntry[]; /** 'offline' or a model's id */
    now(): string;
    choose(id: string): void; /** opens the place where a model is connected */
    add?(): void;
}
export declare const modelPick: (at: HTMLElement, o: ModelChoices) => Pick;
