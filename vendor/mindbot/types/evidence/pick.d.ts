import type { Ask } from './ask';
import { type Ranked, type Words } from './rank';
import { names, type Val } from './values';
export interface Pick {
    r: Ranked; /** the sentence that answers */
    text: string;
    value?: Val;
    yes?: boolean; /** how well it says what is asked */
    s: number; /** a later message that changed it */
    later?: true; /** a limit in the line decided the yes or no */
    limit?: true;
}
export interface Picked {
    exact?: Pick;
    lines: Ranked[]; /** words of the question nothing near says */
    missing: string[]; /** held-to words (a name, a number, a date) the file doesn't have */
    keysMissing: string[]; /** no value of the kind asked in any line shown */
    noKind: boolean;
    all: {
        text: string;
        s: number;
        blocked: boolean;
        echo: boolean;
        off: boolean;
        keys: number[];
        r: Ranked;
    }[];
}
export declare const title: (l: Ranked['l']) => boolean;
export declare function pick(a: Ask, rs0: Ranked[], W: Words, opposite: (x: string, y: string) => boolean, whole: (r: Ranked) => Ranked[]): Picked;
export { names };
