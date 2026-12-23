export interface FieldWords {
    name: string;
    asked: RegExp;
    label: RegExp; /** party: the company or person the file is from (its facts), on the line that names it */
    value: 'amount' | 'number' | 'date' | 'party'; /** the field to read when a document has no line for this one (a bill with no "amount due" line bills its total) */
    else?: string;
}
export declare const FIELDS: FieldWords[];
/** The field a question asks for, or undefined when it asks for none of the known ones. A bill named and nothing
 *  else ("hydro for march 2026?", "the Koodo bill?") asks what it comes to: its amount due. */
export declare const fieldAsked: (question: string) => FieldWords | undefined;
