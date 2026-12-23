import { type State } from './facts';
import { type Worked } from './compare';
export declare function askTold(question: string, s: State, now?: Date): Worked | null;
