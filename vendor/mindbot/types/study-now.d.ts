export interface StudyStep {
    what: 'file' | 'lesson' | 'review'; /** a file's path, a lesson's id */
    id: string;
    name: string;
    at: number;
}
/** Says what is being studied; null when it has ended, and then it is the newest of `lately`. */
export declare function studying(step: Omit<StudyStep, 'at'> | null, at?: number): void;
/** `name` is the memory's own (space()). */
export declare const studyingNow: (name: string) => {
    now: StudyStep | null;
    lately: StudyStep[];
};
/** A forgotten file (or all of them) is not named here either. */
export declare function unstudied(gone: (id: string) => boolean): void;
