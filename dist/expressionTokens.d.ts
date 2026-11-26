type Kind = 'IdentifierName' | 'PrivateIdentifier' | 'NumericLiteral' | 'Punctuator' | 'StringLiteral' | 'RegularExpressionLiteral' | 'TemplateHead' | 'TemplateMiddle' | 'TemplateTail' | 'NoSubstitutionTemplate';
export interface Token {
    type: Kind;
    value: string;
    end: number;
    closed?: boolean;
}
export declare function expressionTokens(source: string): Generator<Token>;
export {};
//# sourceMappingURL=expressionTokens.d.ts.map