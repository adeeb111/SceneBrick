import { type IconName } from './icons.js';
export interface Choice {
    id: string;
    label: string;
    hint: string;
    icon: IconName;
}
export interface Pick {
    draw(): void;
    set(id: string): void;
}
/** `data`: the attribute each choice carries. `add`: a last row that is not a choice (connect a model). */
export declare function pickFrom(at: HTMLElement, o: {
    name: string;
    data: string;
    choices(): readonly Choice[];
    now(): string;
    choose(id: string): void;
    add?: {
        label: string;
        run(): void;
    };
}): Pick;
