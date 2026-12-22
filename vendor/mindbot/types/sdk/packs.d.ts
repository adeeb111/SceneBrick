import type { MindBotV2 } from '../developmental/v2.js';
import { LICENCES, PACKAGE_FORMAT, packageDigest, validatePackage, type EducationPackage, type InstallOptions, type InstalledPackage, type Licence, type SignedPackage } from '../developmental/package.js';
export { LICENCES, PACKAGE_FORMAT, packageDigest, validatePackage, type EducationPackage, type InstallOptions, type InstalledPackage, type Licence, type SignedPackage, };
export interface PackValidationResult {
    valid: boolean;
    digest?: string;
    id?: string;
    title?: string;
    domain?: string;
    release?: string;
    facts?: number;
    error?: string;
}
/** Validates an untrusted knowledge pack object (or JSON string) without mutating memory. */
export declare function validateKnowledgePack(input: unknown): Promise<PackValidationResult>;
/** Imports and installs a validated knowledge pack into a MindBotV2 engine. */
export declare function importKnowledgePack(mind: MindBotV2, input: EducationPackage | SignedPackage | string, options?: InstallOptions): Promise<{
    id: string;
    release: string;
    digest: string;
    facts: number;
}>;
/** Removes an installed knowledge pack and retracts its facts cleanly. */
export declare function removeKnowledgePack(mind: MindBotV2, id: string): Promise<boolean>;
/** Rolls an installed knowledge pack back to its archived previous release. */
export declare function rollbackKnowledgePack(mind: MindBotV2, id: string): Promise<boolean>;
/** Lists currently installed knowledge packs. */
export declare function listKnowledgePacks(mind: MindBotV2): InstalledPackage[];
export interface SelectivePackEntry {
    id: string;
    domain: string;
    title: string;
    load: () => Promise<EducationPackage | SignedPackage>;
}
export interface SelectivePackLoader {
    catalog(): readonly {
        id: string;
        domain: string;
        title: string;
        loaded: boolean;
    }[];
    loadedIds(): string[];
    loadPack(id: string, mind: MindBotV2, options?: InstallOptions): Promise<{
        id: string;
        release: string;
        digest: string;
        facts: number;
    }>;
    loadDomain(domain: string, mind: MindBotV2, options?: InstallOptions): Promise<string[]>;
    unloadPack(id: string, mind: MindBotV2): Promise<boolean>;
}
/** Selective on-demand pack loader: keeps pack payloads out of memory until explicitly requested. */
export declare function createSelectivePackLoader(entries: readonly SelectivePackEntry[]): SelectivePackLoader;
