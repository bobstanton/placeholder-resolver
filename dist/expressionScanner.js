import { expressionTokens } from './expressionTokens.js';
const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };
function decode(raw) {
    if (!raw.includes('\\'))
        return raw;
    return raw.replace(/\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|(\r\n|[\s\S]))/g, (_match, codePoint, unicode, hex, char = '') => {
        const digits = codePoint ?? unicode ?? hex;
        if (digits !== undefined) {
            const code = parseInt(digits, 16);
            return code <= 0x10ffff ? String.fromCodePoint(code) : '';
        }
        return /^[\n\r\u2028\u2029]/.test(char) ? '' : escapes[char] ?? char;
    });
}
function memberAccess(token) {
    return token?.value === '.' || token?.value === '?.';
}
function groupingParen(tokens, index) {
    const previous = tokens[index - 1];
    if (!previous)
        return true;
    if (previous.type === 'IdentifierName') {
        return /^(?:return|throw|yield|await|typeof|void|delete|new|in|instanceof|case)$/.test(previous.value) && !memberAccess(tokens[index - 2]);
    }
    if (previous.type === 'TemplateHead' || previous.type === 'TemplateMiddle')
        return true;
    return previous.type === 'Punctuator' && ![')', ']', '}', '?.', '++', '--'].includes(previous.value);
}
function propertyName(tokens, index) {
    let start = index - 1;
    while (['get', 'set', 'async', '*'].includes(tokens[start]?.value))
        start--;
    if (!['{', ','].includes(tokens[start]?.value))
        return false;
    if (tokens[index + 1]?.value === ':')
        return true;
    if (tokens[index + 1]?.value !== '(')
        return false;
    let depth = 1;
    for (let i = index + 2; i < tokens.length; i++) {
        if (tokens[i].value === '(')
            depth++;
        if (tokens[i].value === ')' && --depth === 0)
            return tokens[i + 1]?.value === '{';
    }
    return false;
}
function literalKey(tokens, bracket) {
    let i = bracket + 1;
    let parens = 0;
    while (tokens[i]?.value === '(') {
        i++;
        parens++;
    }
    const key = tokens[i++];
    if (key?.type !== 'StringLiteral' && key?.type !== 'NoSubstitutionTemplate')
        return undefined;
    while (parens-- > 0)
        if (tokens[i++]?.value !== ')')
            return undefined;
    if (tokens[i]?.value !== ']')
        return undefined;
    return decode(key.value.slice(1, -1).replace(/\r\n?/g, '\n'));
}
function referencedField(tokens, index) {
    let left = index - 1;
    let right = index + 1;
    while (tokens[left]?.value === '(' && tokens[right]?.value === ')' && groupingParen(tokens, left)) {
        left--;
        right++;
    }
    if (memberAccess(tokens[right])) {
        const key = tokens[++right];
        if (key?.type === 'IdentifierName')
            return decode(key.value);
    }
    return tokens[right]?.value === '[' ? literalKey(tokens, right) : undefined;
}
export function recordReferences(tokens, references) {
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token.type !== 'IdentifierName' || memberAccess(tokens[i - 1]) || propertyName(tokens, i))
            continue;
        const root = decode(token.value);
        const fields = references.get(root);
        if (fields === null)
            continue;
        const field = referencedField(tokens, i);
        if (field === undefined)
            references.set(root, null);
        else if (fields)
            fields.add(field);
        else
            references.set(root, new Set([field]));
    }
}
function tokenizeExpression(source) {
    const tokens = [];
    const ambiguous = [];
    let depth = 0;
    for (const token of expressionTokens(source)) {
        const end = token.end;
        const start = end - token.value.length;
        const previous = tokens[tokens.length - 1];
        if (token.type === 'RegularExpressionLiteral') {
            if (['}', ')', '++', '--'].includes(previous?.value)) {
                ambiguous.push({ start, goal: 'maybe-division' });
            }
        }
        else if (token.value === '/' && previous?.value === 'of' && !memberAccess(tokens[tokens.length - 2])) {
            ambiguous.push({ start, goal: 'maybe-regex' });
        }
        if (token.closed === false)
            break;
        if (token.type === 'Punctuator') {
            if (token.value === '{')
                depth++;
            if (token.value === '}') {
                if (depth === 0)
                    return { end, tokens, ambiguous };
                depth--;
            }
        }
        tokens.push(token);
    }
    return { end: -1, tokens, ambiguous };
}
function validExpression(source) {
    try {
        new Function('"use strict"; return (' + source + ');');
        return true;
    }
    catch (error) {
        if (!(error instanceof SyntaxError))
            throw error;
        return false;
    }
}
function directHelperName(tokens, helpersName) {
    let start = 0;
    let end = tokens.length;
    while (tokens[start]?.value === '(' && tokens[end - 1]?.value === ')') {
        start++;
        end--;
    }
    if (tokens[start]?.value !== helpersName || tokens[start + 1]?.value !== '.'
        || tokens[start + 2]?.type !== 'IdentifierName' || tokens[start + 3]?.value !== '(')
        return undefined;
    let depth = 0;
    for (let i = start + 3; i < end; i++) {
        if (tokens[i].value === '(')
            depth++;
        if (tokens[i].value === ')' && --depth === 0) {
            return i === end - 1 ? tokens[start + 2].value : undefined;
        }
    }
    return undefined;
}
export function scanExpression(source, helpersName) {
    let lexicalSource = source;
    let scan = tokenizeExpression(source);
    let previous = -1;
    for (let i = 0; i < scan.ambiguous.length; i++) {
        const { start, goal } = scan.ambiguous[i];
        if (start <= previous)
            continue;
        previous = start;
        let replacement = '%';
        if (goal === 'maybe-regex') {
            const [regex] = expressionTokens(source.slice(start));
            if (regex?.type !== 'RegularExpressionLiteral' || !regex.closed)
                continue;
            replacement = '0'.padEnd(regex.value.length);
        }
        const candidate = lexicalSource.slice(0, start) + replacement + lexicalSource.slice(start + replacement.length);
        const alternative = tokenizeExpression(candidate);
        if (alternative.end > 0 && validExpression(candidate.slice(0, alternative.end - 1))
            && validExpression(source.slice(0, alternative.end - 1))) {
            lexicalSource = candidate;
            scan = alternative;
            i = -1;
        }
    }
    return { end: scan.end, tokens: scan.tokens, directHelper: helpersName === undefined ? undefined : directHelperName(scan.tokens, helpersName) };
}
//# sourceMappingURL=expressionScanner.js.map