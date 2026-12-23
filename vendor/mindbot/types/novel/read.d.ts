export interface Sent {
    ch: number;
    i: number;
    text: string;
    where: string;
}
export interface Event {
    who: string;
    did: string;
    to?: string;
    place?: string;
    why?: string;
    s: Sent;
}
export interface Belief {
    who: string;
    that: string;
    s: Sent;
    kind: 'believe' | 'know';
}
export interface Tie {
    a: string;
    b: string;
    kind: string;
    s: Sent;
}
/** Every name the book gives, typed: a person, a place, or a thing (a ship, a house), with where it first comes in. All
 *  of them are the book's: none is said to be real (fail review c). */
export interface Entity {
    name: string;
    kind: 'person' | 'place' | 'thing';
    first: Sent;
    count: number;
}
export interface Novel {
    title: string;
    chapters: {
        n: number;
        title: string;
    }[];
    people: Map<string, {
        name: string;
        first: Sent;
        count: number;
    }>;
    events: Event[];
    beliefs: Belief[];
    ties: Tie[];
    entities: Map<string, Entity>;
}
/** Whether a document reads as a book of chapters: two or more chapter headings. */
export declare const isNovel: (units: {
    text: string;
}[]) => boolean;
/** A novel, read once. */
export declare function readNovel(title: string, units: {
    where: string;
    text: string;
}[]): Novel;
