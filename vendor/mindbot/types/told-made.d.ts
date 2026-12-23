export interface Listed {
    at: number;
    words: string[];
    undo: () => boolean;
}
export declare function listed(/** called when a store cannot be read: the forget is not whole */ fail?: () => void): Promise<Listed[]>;
/** Whether a turn (from `from` to `to`) kept anything told: a fact about you or your people, a fact about something
 *  named, a lesson, a taught answer, a card, a word, a pinned answer or a standing rule. Stores whose keys did not
 *  change in the turn (`touched`) are not read, so a turn that kept nothing costs nothing here. */
export declare function madeBetween(from: number, to: number, touched: {
    said?: boolean;
    entities: boolean;
    lessons: boolean;
    told?: boolean;
}): Promise<boolean>;
