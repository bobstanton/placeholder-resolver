const lineBreak = /[\r\n\u2028\u2029]/;
function literalEnd(source, start, delimiter) {
    let inClass = false;
    for (let i = start + 1; i < source.length; i++) {
        const ch = source[i];
        if (delimiter !== '`' && /[\n\r]/.test(ch))
            return -1;
        if (delimiter === '/' && lineBreak.test(ch))
            return -1;
        if (ch === '\\') {
            i++;
            if (delimiter === '/' && lineBreak.test(source[i]))
                return -1;
            if (source[i] === '\r' && source[i + 1] === '\n')
                i++;
        }
        else if (delimiter === '/' && ch === '[') {
            inClass = true;
        }
        else if (delimiter === '/' && ch === ']') {
            inClass = false;
        }
        else if (delimiter === '`' && source.startsWith('${', i)) {
            return i + 2;
        }
        else if (ch === delimiter && !inClass) {
            return i + 1;
        }
    }
    return -1;
}
const operandKeyword = /^(?:return|throw|void|case|typeof|delete|yield|await|new|instanceof|in|extends|else|do)$/;
const controlKeyword = /^(?:if|while|for|with|switch|catch)$/;
export function* expressionTokens(source) {
    const trivia = /(?:\s+|\/\/[^\n\r\u2028\u2029]*|\/\*[\s\S]*?(?:\*\/|$))+/y;
    const identifier = /#?(?:[$_\p{ID_Start}]|\\u(?:\{[\da-fA-F]+\}|[\da-fA-F]{4}))(?:[$_\p{ID_Continue}\u200c\u200d]|\\u(?:\{[\da-fA-F]+\}|[\da-fA-F]{4}))*/uy;
    const number = /(?:0[xX][\da-fA-F_]+n?|0[bBoO][\d_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?n?)/y;
    const operator = /(?:\.\.\.|\?\.(?!\d)|\+\+|--|=>|[\s\S])/y;
    const regexFlags = /[\p{ID_Continue}$\u200c\u200d]*/uy;
    const templates = [];
    const controlParens = [];
    let expectOperand = true;
    let previous = '';
    let previousWasControl = false;
    let lastTokenEnd = 0;
    let end = 0;
    while (end < source.length) {
        trivia.lastIndex = end;
        if (trivia.test(source)) {
            end = trivia.lastIndex;
            continue;
        }
        const start = end;
        const ch = source[start];
        const frame = templates.length - 1;
        const resumesTemplate = ch === '}' && templates[frame] === 0;
        let type;
        let closed;
        let control = false;
        identifier.lastIndex = number.lastIndex = operator.lastIndex = start;
        if (ch === '`' || resumesTemplate) {
            end = literalEnd(source, start, '`');
            closed = end >= 0;
            if (!closed)
                end = source.length;
            const interpolates = closed && source[end - 1] === '{';
            if (interpolates && !resumesTemplate)
                templates.push(0);
            if (!interpolates && resumesTemplate)
                templates.pop();
            if (resumesTemplate)
                type = interpolates ? 'TemplateMiddle' : 'TemplateTail';
            else
                type = interpolates ? 'TemplateHead' : 'NoSubstitutionTemplate';
            expectOperand = interpolates;
        }
        else if (ch === '"' || ch === "'" || (ch === '/' && expectOperand)) {
            end = literalEnd(source, start, ch);
            closed = end >= 0;
            if (!closed)
                end = source.length;
            type = ch === '/' ? 'RegularExpressionLiteral' : 'StringLiteral';
            if (ch === '/' && closed) {
                regexFlags.lastIndex = end;
                regexFlags.test(source);
                end = regexFlags.lastIndex;
            }
            expectOperand = false;
        }
        else if (identifier.test(source)) {
            end = identifier.lastIndex;
            type = ch === '#' ? 'PrivateIdentifier' : 'IdentifierName';
            const word = source.slice(start, end);
            const standalone = previous !== '.' && previous !== '?.';
            control = standalone && controlKeyword.test(word);
            expectOperand = standalone && operandKeyword.test(word);
        }
        else if (number.test(source)) {
            end = number.lastIndex;
            type = 'NumericLiteral';
            expectOperand = false;
        }
        else {
            operator.test(source);
            end = operator.lastIndex;
            type = 'Punctuator';
            const op = source.slice(start, end);
            if (op === '(')
                controlParens.push(previousWasControl);
            if (frame >= 0 && op === '{')
                templates[frame]++;
            if (frame >= 0 && op === '}')
                templates[frame]--;
            if (op === ')')
                expectOperand = controlParens.pop() === true;
            else if (op === '++' || op === '--') {
                expectOperand || (expectOperand = lineBreak.test(source.slice(lastTokenEnd, start)));
            }
            else {
                expectOperand = op !== ']' && op !== '.' && op !== '?.';
            }
        }
        previous = source.slice(start, end);
        previousWasControl = control;
        lastTokenEnd = end;
        yield { type, value: previous, end, closed };
    }
}
//# sourceMappingURL=expressionTokens.js.map