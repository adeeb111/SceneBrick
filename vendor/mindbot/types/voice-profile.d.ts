export interface Profile {
    name: string;
    long: boolean;
    join: string;
    so: string;
    contractions: boolean; /** joins its facts with semicolons */
    semi?: boolean;
}
export declare const PLAIN: Profile;
/** A profile learned from a text: how long its sentences run, the joining words it uses most, whether it contracts. */
export declare function profileOf(name: string, text: string): Profile;
/** Facts said in a profile's voice: each fact as it is, joined; then checked, and said plainly when the check fails. */
export declare function compose(facts: string[], conclusion: string, p?: Profile): string;
