import type { HostProblem } from './host';
/** The words of a complaint or a goal that say what it is about, each read as its group's word ("laggy" is lag): the
 *  words that only say how or when it is asked are left out. The planner (investigate.ts) reads goals the same way. */
export declare const readWords: (text: string) => string[];
/** The app's problem a complaint is about: its id, and whether it is sure (as AdeeboMeter's Ask was: the nearest
 *  example close, clearly nearer than another problem's, and more than half of the words known: in "net pay" it is the other half that says what it is about). Undefined when none is close. */
export declare function problemOf(question: string, of: HostProblem[] | undefined): {
    kind: string;
    sure: boolean;
} | undefined;
/** problemOf for Host.measure's context, with the step said */
export declare function problemFor(question: string, of: HostProblem[], note: (s: string) => void): {
    kind: string;
    sure: boolean;
} | undefined;
