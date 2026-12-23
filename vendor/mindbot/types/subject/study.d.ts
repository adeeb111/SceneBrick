export interface Src {
    doc: string;
    where: string;
    text: string;
}
export type Rel = 'kind' | 'uses' | 'at' | 'is' | 'does';
export interface Fact {
    a: string;
    rel: Rel;
    b: string;
    no?: boolean;
    src: Src;
}
export interface Rule {
    kind: string;
    rel: Rel;
    b: string;
    no?: boolean;
    src: Src;
}
export interface Subject {
    facts: Fact[];
    rules: Rule[];
    amounts: Map<string, {
        n: number;
        unit: string;
        src: Src;
    }>;
    ports: Map<string, {
        n: number;
        src: Src;
    }>;
    things: Set<string>;
}
/** A thing's name as kept: no article, small letters, a plural said once ("routers" is "router"). */
export declare const norm: (s: string) => string;
/** The relations a set of books says, read once. */
export declare function study(docs: {
    path: string;
    name: string;
    units: {
        where: string;
        text: string;
    }[];
}[]): Subject;
