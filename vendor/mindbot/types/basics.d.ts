export interface Sense {
    text: string;
    why: string;
}
export declare function sense(question: string): Promise<Sense | null>;
