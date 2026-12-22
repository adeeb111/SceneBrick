/** Directly adds a fact to the entity knowledge graph (from Memory / SDK graph editing). Returns its id, or null. */
export declare function addEntityFact(name: string, rel: string, o: string, opts?: {
    negated?: boolean;
    when?: string;
}): string | null;
/** Renames an entity node in the graph, merging its facts into the target entity if one already has that name. */
export declare function renameEntity(from: string, to: string): boolean;
/** Consolidates entity memory: deduplicates identical normalized facts (keeping newest) and prunes orphaned entities. */
export declare function consolidateEntities(): {
    deduplicated: number;
    prunedEntities: number;
};
/** Merges one entity node into another existing or named target entity, deduplicating resulting facts. */
export declare function mergeEntities(from: string, into: string): boolean;
/** Edits the relation and/or object value of an existing entity fact by id. */
export declare function editEntityFact(id: string, patch: {
    rel?: string;
    o?: string;
    negated?: boolean;
    when?: string;
}): boolean;
