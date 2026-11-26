export interface ContextProvider {
    getEagerProperties(): Promise<Record<string, unknown>> | Record<string, unknown>;
    getEagerPropertiesFor?(names: readonly string[]): Promise<Record<string, unknown>> | Record<string, unknown>;
    getLazyProperties?(): Record<string, () => unknown>;
}
export interface TemplateSubstitution {
    readonly value: unknown;
    readonly text: string;
    readonly directHelper?: string;
}
export type TemplateRenderer = (strings: readonly string[], substitutions: readonly TemplateSubstitution[]) => string;
export interface ResolverOptions {
    escapeValue?: (value: string) => string;
    formatArray?: (values: readonly unknown[], escapeValue: (value: string) => string) => string;
    formatDate?: (value: Date) => string;
    prefix?: string;
    bindings?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    customHelpers?: Record<string, unknown>;
    helpersName?: string;
    strict?: boolean;
}
export interface ResolveResult {
    result: string;
    warnings: string[];
    hasUnresolved: boolean;
    diagnostics: ResolveDiagnostic[];
}
export type ResolveDiagnostic = {
    kind: 'evaluation-error';
    placeholder: string;
    expression: string;
    message: string;
} | {
    kind: 'unresolved-placeholder';
    placeholder: string;
    expression?: never;
    message?: never;
};
export declare class PlaceholderError extends Error {
    constructor(message: string);
}
//# sourceMappingURL=types.d.ts.map