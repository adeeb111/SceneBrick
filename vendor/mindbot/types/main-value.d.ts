export declare function mainLine<U extends {
    text: string;
}>(units: U[], fits: (u: U) => boolean, asked: Set<string>, named: Set<string>): U | null;
