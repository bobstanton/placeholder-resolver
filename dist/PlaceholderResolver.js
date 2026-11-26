import { PlaceholderError } from './types.js';
import { mergeHelpers, textOrEmpty } from './helpers.js';
import { isThenable, overlayContext } from './utils.js';
import { recordReferences, scanExpression } from './expressionScanner.js';
const EXPRESSION_GLOBALS = {
    Date,
    Math,
    Array,
    Object,
    String,
    Number,
    Boolean,
    JSON,
};
const EXPRESSION_GLOBAL_NAMES = Object.keys(EXPRESSION_GLOBALS);
const EXPRESSION_GLOBAL_VALUES = Object.values(EXPRESSION_GLOBALS);
const COMPILED_EXPRESSION_CACHE_LIMIT = 1000;
const PARSED_TEMPLATE_GENERATION_SIZE = 128;
const PARSED_TEMPLATE_GENERATION_CHARS = 2 * 1024 * 1024;
const PARSED_TEMPLATE_MAX_LENGTH = 65536;
const LONG_TEMPLATE_LENGTH = 16 * 1024;
const SHORT_TEMPLATE_TAIL = 256;
const SYNTAX_CACHES = new Map();
const directField = /\w+\}/y;
function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function getSyntaxCache(options) {
    const prefix = options.prefix ?? 'this';
    const helpersName = options.helpersName ?? 'h';
    const names = Object.keys(options.bindings ?? {}).sort();
    const key = JSON.stringify([prefix, helpersName, ...names]);
    let cache = SYNTAX_CACHES.get(key);
    if (!cache) {
        for (const name of names) {
            if (!/^[A-Za-z_$][\w$]*$/.test(name) || name === prefix || name === helpersName || EXPRESSION_GLOBAL_NAMES.includes(name)) {
                throw new PlaceholderError(`Invalid placeholder binding name: ${name}`);
            }
            try {
                new Function(name, '"use strict";');
            }
            catch {
                throw new PlaceholderError(`Invalid placeholder binding name: ${name}`);
            }
        }
        const roots = [prefix, ...names].map(escapeRegex).join('|');
        const openerRegex = new RegExp(String.raw `\{(?:(?:${roots})[.\[]|${escapeRegex(helpersName)}\.|\()`, 'g');
        const paramNames = prefix === 'this' ? [helpersName, ...names] : [prefix, helpersName, ...names];
        cache = {
            prefix, helpersName, bindingNames: names, paramNames, directOpener: `{${prefix}.`, openerRegex,
            templates: new Map(), previousTemplates: new Map(), templateChars: 0, expressions: new Map(),
        };
        SYNTAX_CACHES.set(key, cache);
    }
    return cache;
}
function defaultFormatArray(values, escapeValue) {
    return values.map(value => (value == null ? '' : escapeValue(textOrEmpty(value)))).join(', ');
}
function rejectAsyncContext(pending) {
    void Promise.resolve(pending).catch(() => { });
    throw new PlaceholderError('This template reads values that load asynchronously. Use resolveWithDetails.');
}
function isStrictScalar(value) {
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || (value instanceof Date && !isNaN(value.getTime()));
}
function strictContext(context) {
    return new Proxy(context, {
        get(target, name, receiver) {
            const value = Reflect.get(target, name, receiver);
            if (typeof name !== 'string')
                return value;
            if (Array.isArray(value) ? value.length > 0 && value.every(isStrictScalar) : isStrictScalar(value))
                return value;
            throw new PlaceholderError(`Expected text, a number, a boolean, a date, or a list of those for "${name}".`);
        },
    });
}
function parseTemplate(input, cache) {
    if (input.length > PARSED_TEMPLATE_MAX_LENGTH)
        return findExpressions(input, cache);
    if (input.length > LONG_TEMPLATE_LENGTH) {
        const brace = input.indexOf('{');
        if (brace === -1)
            return null;
        if (input.length - brace <= SHORT_TEMPLATE_TAIL)
            return findExpressions(input, cache, brace);
    }
    const cached = cache.templates.get(input);
    if (cached)
        return cached;
    const parsed = cache.previousTemplates.get(input) ?? findExpressions(input, cache);
    if (!parsed)
        return null;
    if (cache.templates.size >= PARSED_TEMPLATE_GENERATION_SIZE
        || cache.templateChars + input.length > PARSED_TEMPLATE_GENERATION_CHARS) {
        cache.previousTemplates = cache.templates;
        cache.templates = new Map();
        cache.templateChars = 0;
    }
    cache.templates.set(input, parsed);
    cache.templateChars += input.length;
    return parsed;
}
function findExpressions(input, cache, offset = 0) {
    const opener = cache.openerRegex;
    opener.lastIndex = offset;
    let opening = opener.exec(input);
    if (!opening)
        return null;
    const matches = [];
    const direct = new Set();
    const references = new Map([[cache.prefix, direct]]);
    let allDirect = true;
    let unterminated = null;
    while (opening) {
        const start = opening.index;
        const propertyStart = opener.lastIndex;
        directField.lastIndex = propertyStart;
        if (opening[0] === cache.directOpener && directField.test(input)) {
            const end = directField.lastIndex;
            const property = input.slice(propertyStart, end - 1);
            direct.add(property);
            matches.push({ start, end, property, expression: input.slice(start + 1, end - 1) });
            opener.lastIndex = end;
        }
        else {
            allDirect = false;
            const scanned = scanExpression(input.slice(start + 1), cache.helpersName);
            if (scanned.end < 0) {
                unterminated = input.slice(start);
                break;
            }
            const end = start + 1 + scanned.end;
            const match = { start, end, expression: input.slice(start + 1, end - 1), directHelper: scanned.directHelper };
            try {
                match.func = compile(match.expression, cache);
                recordReferences(scanned.tokens, references);
            }
            catch (error) {
                if (!(error instanceof SyntaxError))
                    throw error;
                // Evaluation reports the syntax error through the normal diagnostic path.
            }
            matches.push(match);
            opener.lastIndex = end;
        }
        opening = opener.exec(input);
    }
    return { matches, unterminated, references, directProperties: allDirect ? [...direct] : null };
}
function compile(expression, cache) {
    const expressions = cache.expressions;
    let func = expressions.get(expression);
    if (!func) {
        const factory = new Function(...EXPRESSION_GLOBAL_NAMES, `return function(${cache.paramNames.join(',')}) { "use strict"; return ${expression}\n};`);
        func = factory(...EXPRESSION_GLOBAL_VALUES);
        if (expressions.size >= COMPILED_EXPRESSION_CACHE_LIMIT) {
            expressions.clear();
        }
        expressions.set(expression, func);
    }
    return func;
}
export function hasPlaceholders(input, options = {}) {
    return input.search(getSyntaxCache(options).openerRegex) !== -1;
}
export function referencedProperties(input, root, options = {}) {
    const fields = parseTemplate(input, getSyntaxCache(options))?.references.get(root);
    return fields === null ? null : new Set(fields);
}
export class PlaceholderResolver {
    constructor(contextProvider, options = {}) {
        this.contextProvider = contextProvider;
        this.escapeValue = options.escapeValue ?? ((v) => v);
        this.formatArray = options.formatArray ?? defaultFormatArray;
        this.formatDate = options.formatDate ?? (value => value.toISOString());
        this.strict = options.strict ?? false;
        this.helpers = mergeHelpers(options.customHelpers);
        this.cache = getSyntaxCache(options);
        const bindings = options.bindings ?? {};
        this.bindingValues = this.cache.bindingNames.map(name => this.strict ? strictContext(bindings[name]) : bindings[name]);
    }
    async resolve(input, render) {
        const parsed = parseTemplate(input, this.cache);
        this.rejectUnterminated(parsed);
        if (parsed === null || parsed.matches.length === 0) {
            return render ? render([input], []) : input;
        }
        const pending = this.loadContext(parsed);
        const context = isThenable(pending) ? await pending : pending;
        return this.evaluateMatches(input, parsed.matches, context, null, null, render);
    }
    async resolveWithDetails(input, render) {
        const details = this.beginDetails(input);
        const pending = details.parsed && details.parsed.matches.length > 0 ? this.loadContext(details.parsed) : undefined;
        return this.finishDetails(input, details, isThenable(pending) ? await pending : pending, render);
    }
    resolveSyncWithDetails(input, render) {
        const details = this.beginDetails(input);
        const context = details.parsed && details.parsed.matches.length > 0 ? this.loadContext(details.parsed, true) : undefined;
        return this.finishDetails(input, details, context, render);
    }
    beginDetails(input) {
        const parsed = parseTemplate(input, this.cache);
        const diagnostics = [];
        this.rejectUnterminated(parsed);
        if (parsed !== null && parsed.unterminated !== null) {
            diagnostics.push({
                kind: 'unresolved-placeholder',
                placeholder: parsed.unterminated,
            });
        }
        return { parsed, warnings: [], diagnostics };
    }
    finishDetails(input, details, context, render) {
        const { parsed, warnings, diagnostics } = details;
        if (!parsed || !context) {
            return { result: render ? render([input], []) : input, warnings, hasUnresolved: diagnostics.length > 0, diagnostics };
        }
        const result = this.evaluateMatches(input, parsed.matches, context, warnings, diagnostics, render);
        return { result, warnings, hasUnresolved: diagnostics.length > 0, diagnostics };
    }
    rejectUnterminated(parsed) {
        if (this.strict && parsed !== null && parsed.unterminated !== null) {
            throw new PlaceholderError(`Placeholder is not closed: ${parsed.unterminated}`);
        }
    }
    hasPlaceholders(input) {
        return input.search(this.cache.openerRegex) !== -1;
    }
    evaluateMatches(input, matches, context, warnings, diagnostics, render) {
        const parts = render ? { strings: [], substitutions: [] } : undefined;
        let result = '';
        let cursor = 0;
        if (this.strict)
            context = strictContext(context);
        for (let i = 0; i < matches.length; i++) {
            const match = matches[i];
            if (parts)
                parts.strings.push(input.slice(cursor, match.start));
            else if (match.start > cursor) {
                result += input.slice(cursor, match.start);
            }
            let text;
            let value;
            let directHelper;
            try {
                value = this.evaluate(context, match);
                text = this.formatValue(value);
                directHelper = match.directHelper;
            }
            catch (error) {
                if (this.strict) {
                    throw error instanceof PlaceholderError ? error : new PlaceholderError(error instanceof Error ? error.message : String(error));
                }
                const placeholder = input.slice(match.start, match.end);
                if (warnings !== null && diagnostics !== null) {
                    const message = error instanceof Error ? error.message : String(error);
                    warnings.push(message);
                    diagnostics.push({
                        kind: 'evaluation-error',
                        placeholder,
                        expression: match.expression,
                        message,
                    });
                }
                text = placeholder;
                value = undefined;
            }
            if (parts)
                parts.substitutions.push({ text, value, directHelper });
            else
                result += text;
            cursor = match.end;
        }
        if (parts && render) {
            parts.strings.push(input.slice(cursor));
            return render(parts.strings, parts.substitutions);
        }
        if (cursor < input.length) {
            result += input.slice(cursor);
        }
        return result;
    }
    loadContext(parsed, sync = false) {
        const provider = this.contextProvider;
        const names = parsed.directProperties;
        const eager = names && provider.getEagerPropertiesFor
            ? provider.getEagerPropertiesFor(names)
            : provider.getEagerProperties();
        if (isThenable(eager)) {
            if (sync)
                rejectAsyncContext(eager);
            return Promise.resolve(eager).then(context => this.loadLazyContext(context, parsed, false));
        }
        return provider.getLazyProperties ? this.loadLazyContext(eager, parsed, sync) : eager;
    }
    loadLazyContext(context, parsed, sync) {
        const lazy = this.contextProvider.getLazyProperties?.();
        if (!lazy)
            return context;
        const fields = parsed.references.get(this.cache.prefix);
        const keys = Object.keys(lazy).filter(key => fields === null || fields?.has(key));
        if (!keys.length)
            return context;
        const values = [];
        for (let index = 0; index < keys.length; index++) {
            const key = keys[index];
            const value = lazy[key]();
            if (isThenable(value)) {
                if (sync)
                    rejectAsyncContext(value);
                const remaining = keys.slice(index + 1).map(async (name) => await lazy[name]());
                return Promise.all([value, ...remaining]).then(resolved => {
                    resolved.forEach((item, i) => values.push([keys[index + i], item]));
                    return overlayContext(context, values, parsed.directProperties);
                });
            }
            values.push([key, value]);
        }
        return overlayContext(context, values, parsed.directProperties);
    }
    evaluate(context, match) {
        if (match.property !== undefined) {
            return context[match.property];
        }
        const func = match.func ?? (match.func = compile(match.expression, this.cache));
        return this.cache.prefix === 'this'
            ? func.call(context, this.helpers, ...this.bindingValues)
            : func.call(undefined, context, this.helpers, ...this.bindingValues);
    }
    formatValue(value) {
        if (typeof value === 'string') {
            return this.escapeValue(value);
        }
        if (value === null || value === undefined) {
            return '';
        }
        if (typeof value === 'number' || typeof value === 'boolean') {
            return String(value);
        }
        if (Array.isArray(value)) {
            return this.formatArray(value, this.escapeValue);
        }
        if (value instanceof Date) {
            return isNaN(value.getTime()) ? '' : this.escapeValue(this.formatDate(value));
        }
        return this.escapeValue(textOrEmpty(value));
    }
}
//# sourceMappingURL=PlaceholderResolver.js.map