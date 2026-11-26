export declare function isThenable(value: unknown): value is PromiseLike<unknown>;
export declare function memoize<T>(compute: () => T): () => T;
export declare function mergeContexts(sources: readonly Record<string, unknown>[], names?: readonly string[]): Record<string, unknown>;
export declare function overlayContext(eager: Record<string, unknown>, entries: [string, unknown][], directNames: readonly string[] | null): Record<string, unknown>;
//# sourceMappingURL=utils.d.ts.map