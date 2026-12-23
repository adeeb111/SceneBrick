export interface Said {
    text: string;
    why: string;
}
export declare function gate(text: string, ask: boolean): Promise<Said | null>;
