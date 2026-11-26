import type { ContextProvider, ResolverOptions, ResolveResult } from './types.js';
export { lexSql, type SqlLexToken } from './sqlLexer.js';
export { escapeSqlString, formatSqlSequence } from './helpers.js';
type SqlOptions = Omit<ResolverOptions, 'escapeValue' | 'formatArray'>;
export declare function resolveSqlTemplate(sql: string, context: ContextProvider, options?: SqlOptions): Promise<string>;
export declare function resolveSqlTemplateWithDetails(sql: string, context: ContextProvider, options?: SqlOptions): Promise<ResolveResult>;
//# sourceMappingURL=sql.d.ts.map