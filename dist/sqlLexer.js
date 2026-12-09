import { scanExpression } from './expressionScanner.js';
function identifierStart(code) {
    return code >= 65 && code <= 90 || code >= 97 && code <= 122 || code === 95 || code > 127;
}
function identifierPart(code) {
    return identifierStart(code) || code >= 48 && code <= 57 || code === 36;
}
const PLACEHOLDER_OPENER = /\{(?:[A-Za-z_$][\w$]*[.[]|\()/y;
function opensPlaceholder(sql, index) {
    PLACEHOLDER_OPENER.lastIndex = index;
    return PLACEHOLDER_OPENER.test(sql);
}
const SQL_NUMBER = /(?:0[xX][0-9a-fA-F]+(?:_[0-9a-fA-F]+)*|(?:[0-9]+(?:_[0-9]+)*(?:\.[0-9]*(?:_[0-9]+)*)?|\.[0-9]+(?:_[0-9]+)*)(?:[eE][+-]?[0-9]+(?:_[0-9]+)*)?)/y;
function consumeSqlQuotedToken(sql, start) {
    const close = sql[start] === '[' ? ']' : sql[start];
    let index = start + 1;
    while (index < sql.length) {
        if (sql[index++] !== close)
            continue;
        if (close !== ']' && sql[index] === close)
            index++;
        else
            break;
    }
    return index;
}
export function lexSql(sql) {
    const tokens = [];
    for (let index = 0; index < sql.length;) {
        const char = sql[index];
        const code = sql.charCodeAt(index);
        const start = index;
        let kind = 'punctuation';
        if (code === 32 || code >= 9 && code <= 13 || code > 127 && /\s/.test(char)) {
            index++;
            continue;
        }
        if (char === '-' && sql[index + 1] === '-') {
            const end = sql.indexOf('\n', index + 2);
            index = end < 0 ? sql.length : end;
            kind = 'comment';
        }
        else if (char === '/' && sql[index + 1] === '*') {
            const end = sql.indexOf('*/', index + 2);
            index = end < 0 ? sql.length : end + 2;
            kind = 'comment';
        }
        else if (char === "'" || char === '"' || char === '`' || char === '[') {
            index = consumeSqlQuotedToken(sql, index);
            kind = char === "'" ? 'literal' : 'identifier';
        }
        else if ((char === 'x' || char === 'X') && sql[index + 1] === "'") {
            index = consumeSqlQuotedToken(sql, index + 1);
            kind = 'blob';
        }
        else if (char === '{' && sql[index + 1] === '{') {
            const end = sql.indexOf('}}', index + 2);
            index = end < 0 ? sql.length : end + 2;
            kind = 'placeholder';
        }
        else if (char === '{' && opensPlaceholder(sql, index)) {
            const end = scanExpression(sql.slice(index + 1)).end;
            index = end < 0 ? sql.length : index + 1 + end;
            kind = 'placeholder';
        }
        else if (char === '?' || [':', '@', '$'].includes(char) && identifierPart(sql.charCodeAt(index + 1))) {
            index++;
            while (index < sql.length && !/\s/.test(sql[index]) && (char === '?' ? /[0-9]/.test(sql[index]) : identifierPart(sql.charCodeAt(index))))
                index++;
            if (char === '$') {
                while (sql.slice(index, index + 2) === '::') {
                    index += 2;
                    while (index < sql.length && identifierPart(sql.charCodeAt(index)) && !/\s/.test(sql[index]))
                        index++;
                }
                if (sql[index] === '(') {
                    const end = sql.indexOf(')', index + 1);
                    index = end < 0 ? sql.length : end + 1;
                }
            }
            kind = 'parameter';
        }
        else if (code >= 48 && code <= 57 || char === '.' && /[0-9]/.test(sql[index + 1] ?? '')) {
            SQL_NUMBER.lastIndex = index;
            index += SQL_NUMBER.exec(sql)[0].length;
            kind = 'number';
        }
        else if (identifierStart(code)) {
            index++;
            while (index < sql.length && identifierPart(sql.charCodeAt(index)) && !/\s/.test(sql[index]))
                index++;
            kind = 'word';
        }
        else
            index++;
        const raw = sql.slice(start, index);
        tokens.push({ kind, value: kind === 'word' ? raw.replace(/[a-z]/g, letter => letter.toUpperCase()) : raw, start, end: index });
    }
    return tokens;
}
//# sourceMappingURL=sqlLexer.js.map