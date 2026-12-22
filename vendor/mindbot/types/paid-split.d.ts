import type { Doc } from './find';
import { type Facts } from './ontology';
export declare function paidSplit<T extends {
    d: Doc;
    f: Facts;
}>(rows: T[], text: string): {
    rows: T[];
    lead?: string;
    label?: 'suspected';
};
