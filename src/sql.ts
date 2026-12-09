import { PlaceholderResolver } from './PlaceholderResolver.js';
import { escapeSqlString, formatSqlSequence } from './helpers.js';
import { lexSql } from './sqlLexer.js';
import type { ContextProvider, ResolverOptions, ResolveResult, TemplateRenderer } from './types.js';

export { lexSql, type SqlLexToken } from './sqlLexer.js';
export { escapeSqlString, formatSqlSequence } from './helpers.js';

type SqlOptions = Omit<ResolverOptions, 'escapeValue' | 'formatArray'>;

export function resolveSqlTemplate(sql: string, context: ContextProvider, options?: SqlOptions): Promise<string> {
  return sqlResolver(context, options).resolve(sql, renderSqlTemplate);
}

export function resolveSqlTemplateWithDetails(sql: string, context: ContextProvider, options?: SqlOptions): Promise<ResolveResult> {
  return sqlResolver(context, options).resolveWithDetails(sql, renderSqlTemplate);
}

function sqlResolver(context: ContextProvider, options?: SqlOptions): PlaceholderResolver {
  return new PlaceholderResolver(context, { ...options, escapeValue: escapeSqlString, formatArray: formatSqlSequence });
}

const renderSqlTemplate: TemplateRenderer = (strings, substitutions) => {
  const needsSqlContext = substitutions.some(({ directHelper, value }) =>
    directHelper === 'sqlLiteral' || directHelper === 'sqlIn' || directHelper === 'sqlEscape' || value === null || value === undefined);
  const tokens = needsSqlContext ? lexSql(strings.join('?')) : [];
  let sql = strings[0];
  let offset = sql.length;
  let tokenIndex = 0;

  for (const [index, { directHelper, value, text }] of substitutions.entries()) {
    while (tokenIndex < tokens.length && tokens[tokenIndex].end <= offset) tokenIndex++;
    const token = tokens[tokenIndex];
    const escapedString = directHelper === 'sqlEscape' && token?.kind === 'literal';
    const bare = token?.kind === 'parameter' && token.start === offset && token.end === offset + 1;
    const sqlValue = (directHelper === 'sqlLiteral' || directHelper === 'sqlIn') && bare;
    const sqlNull = (value === null || value === undefined) && text === '' && bare;
    const next = strings[index + 1];

    sql += (sqlNull ? 'NULL' : typeof value === 'string' && (escapedString || sqlValue) ? value : text) + next;
    offset += 1 + next.length;
  }

  return sql;
};
