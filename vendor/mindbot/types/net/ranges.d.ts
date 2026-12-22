export interface Kind {
    kind: string;
    plain: string;
    rfc: string;
    private: boolean;
    reachable: boolean;
}
export declare const RANGES: [4 | 6, string, number, Kind][];
export declare const PUBLIC4: Kind;
export declare const RESERVED6: Kind;
