import { type ContextProvider, type ResolverOptions, type ResolveResult, type TemplateRenderer } from './types.js';
type SyntaxOptions = Pick<ResolverOptions, 'prefix' | 'helpersName' | 'bindings'>;
export declare function hasPlaceholders(input: string, options?: SyntaxOptions): boolean;
export declare function referencedProperties(input: string, root: string, options?: SyntaxOptions): ReadonlySet<string> | null;
export declare class PlaceholderResolver {
    private readonly contextProvider;
    private readonly strict;
    private readonly escapeValue;
    private readonly formatArray;
    private readonly formatDate;
    private readonly bindingValues;
    private readonly helpers;
    private readonly cache;
    constructor(contextProvider: ContextProvider, options?: ResolverOptions);
    resolve(input: string, render?: TemplateRenderer): Promise<string>;
    resolveWithDetails(input: string, render?: TemplateRenderer): Promise<ResolveResult>;
    resolveSyncWithDetails(input: string, render?: TemplateRenderer): ResolveResult;
    private beginDetails;
    private finishDetails;
    private rejectUnterminated;
    hasPlaceholders(input: string): boolean;
    private evaluateMatches;
    private loadContext;
    private loadLazyContext;
    private evaluate;
    private formatValue;
}
export {};
//# sourceMappingURL=PlaceholderResolver.d.ts.map