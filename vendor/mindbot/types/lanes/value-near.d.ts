import { type Doc } from '../find';
import { type asksFor } from '../evidence';
export declare function valueNear(docs: Doc[], c0: {
    path: string;
    where: string;
}, unsaid: string, wants: ReturnType<typeof asksFor>, ends: boolean): Promise<{
    near: {
        d: Doc;
        u: Doc['units'][number];
    } | null;
    mv: boolean;
}>;
