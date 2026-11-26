export interface SqlLexToken {
    readonly kind: 'word' | 'identifier' | 'literal' | 'punctuation' | 'comment' | 'number' | 'parameter' | 'blob' | 'placeholder';
    readonly value: string;
    readonly start: number;
    readonly end: number;
}
export declare function lexSql(sql: string): readonly SqlLexToken[];
//# sourceMappingURL=sqlLexer.d.ts.map