import type { ContextProvider } from './types.js';
type Context = Record<string, unknown>;
export declare class CompositeContextProvider implements ContextProvider {
    private readonly providers;
    constructor(providers: readonly ContextProvider[]);
    getEagerProperties(): Promise<Context> | Context;
    getEagerPropertiesFor(names: readonly string[]): Promise<Context> | Context;
    private collect;
    getLazyProperties(): Record<string, () => unknown>;
}
export {};
//# sourceMappingURL=CompositeContextProvider.d.ts.map