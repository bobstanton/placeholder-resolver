import { type Token } from './expressionTokens.js';
export declare function recordReferences(tokens: Token[], references: Map<string, Set<string> | null>): void;
export declare function scanExpression(source: string, helpersName?: string): {
    end: number;
    tokens: Token[];
    directHelper?: string;
};
//# sourceMappingURL=expressionScanner.d.ts.map