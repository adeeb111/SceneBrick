export declare function atThings(t: string, THEM: RegExp): boolean;
export declare function read(t: string, o: {
    me: boolean;
    them: boolean;
    thing: boolean;
    harm: boolean;
}): {
    self: number;
    done: boolean;
    harm: number;
    sick: number;
};
