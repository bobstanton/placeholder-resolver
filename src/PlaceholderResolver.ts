import { type ContextProvider, PlaceholderError, type ResolverOptions, type ResolveDiagnostic, type ResolveResult, type TemplateRenderer, type TemplateSubstitution } from './types.js';
import { mergeHelpers, textOrEmpty } from './helpers.js';
import { isThenable, overlayContext } from './utils.js';
import { recordReferences, scanExpression } from './expressionScanner.js';

type CompiledExpression = (this: unknown, ...args: unknown[]) => unknown;

interface ExpressionMatch {
  start: number;
  end: number;
  expression: string;
  property?: string;
  directHelper?: string;
  func?: CompiledExpression;
}

interface ParsedTemplate {
  matches: ExpressionMatch[];
  directProperties: readonly string[] | null;
  references: Map<string, Set<string> | null>;
  unterminated: string | null;
}

type SyntaxOptions = Pick<ResolverOptions, 'prefix' | 'helpersName' | 'bindings'>;

interface SyntaxCache {
  prefix: string;
  helpersName: string;
  bindingNames: string[];
  paramNames: string[];
  directOpener: string;
  openerRegex: RegExp;
  templates: Map<string, ParsedTemplate>;
  previousTemplates: Map<string, ParsedTemplate>;
  templateChars: number;
  expressions: Map<string, CompiledExpression>;
}

const EXPRESSION_GLOBALS = {
  Date,
  Math,
  Array,
  Object,
  String,
  Number,
  Boolean,
  JSON,
} as const;
const EXPRESSION_GLOBAL_NAMES = Object.keys(EXPRESSION_GLOBALS);
const EXPRESSION_GLOBAL_VALUES = Object.values(EXPRESSION_GLOBALS);

const COMPILED_EXPRESSION_CACHE_LIMIT = 1000;

const PARSED_TEMPLATE_GENERATION_SIZE = 128;
const PARSED_TEMPLATE_GENERATION_CHARS = 2 * 1024 * 1024;
const PARSED_TEMPLATE_MAX_LENGTH = 65536;
const LONG_TEMPLATE_LENGTH = 16 * 1024;
const SHORT_TEMPLATE_TAIL = 256;

const SYNTAX_CACHES = new Map<string, SyntaxCache>();

const directField = /\w+\}/y;

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getSyntaxCache(options: SyntaxOptions): SyntaxCache {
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
      } catch {
        throw new PlaceholderError(`Invalid placeholder binding name: ${name}`);
      }
    }

    const roots = [prefix, ...names].map(escapeRegex).join('|');
    const openerRegex = new RegExp(String.raw`\{(?:(?:${roots})[.\[]|${escapeRegex(helpersName)}\.|\()`, 'g');
    const paramNames = prefix === 'this' ? [helpersName, ...names] : [prefix, helpersName, ...names];

    cache = {
      prefix, helpersName, bindingNames: names, paramNames, directOpener: `{${prefix}.`, openerRegex,
      templates: new Map(), previousTemplates: new Map(), templateChars: 0, expressions: new Map(),
    };
    SYNTAX_CACHES.set(key, cache);
  }

  return cache;
}

function defaultFormatArray(values: readonly unknown[], escapeValue: (value: string) => string): string {
  return values.map(value => (value == null ? '' : escapeValue(textOrEmpty(value)))).join(', ');
}

function rejectAsyncContext(pending: PromiseLike<unknown>): never {
  void Promise.resolve(pending).catch(() => {});

  throw new PlaceholderError('This template reads values that load asynchronously. Use resolveWithDetails.');
}

function isStrictScalar(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || (value instanceof Date && !isNaN(value.getTime()));
}

function strictContext(context: Record<string, unknown>): Record<string, unknown> {
  return new Proxy(context, {
    get(target, name, receiver) {
      const value: unknown = Reflect.get(target, name, receiver);

      if (typeof name !== 'string') return value;
      if (Array.isArray(value) ? value.length > 0 && value.every(isStrictScalar) : isStrictScalar(value)) return value;

      throw new PlaceholderError(`Expected text, a number, a boolean, a date, or a list of those for "${name}".`);
    },
  });
}

function parseTemplate(input: string, cache: SyntaxCache): ParsedTemplate | null {
  if (input.length > PARSED_TEMPLATE_MAX_LENGTH) return findExpressions(input, cache);

  if (input.length > LONG_TEMPLATE_LENGTH) {
    const brace = input.indexOf('{');

    if (brace === -1) return null;
    if (input.length - brace <= SHORT_TEMPLATE_TAIL) return findExpressions(input, cache, brace);
  }

  const cached = cache.templates.get(input);

  if (cached) return cached;

  const parsed = cache.previousTemplates.get(input) ?? findExpressions(input, cache);

  if (!parsed) return null;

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

function findExpressions(input: string, cache: SyntaxCache, offset = 0): ParsedTemplate | null {
  const opener = cache.openerRegex;

  opener.lastIndex = offset;
  let opening = opener.exec(input);

  if (!opening) return null;

  const matches: ExpressionMatch[] = [];
  const direct = new Set<string>();
  const references = new Map<string, Set<string> | null>([[cache.prefix, direct]]);
  let allDirect = true;
  let unterminated: string | null = null;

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
    } else {
      allDirect = false;
      const scanned = scanExpression(input.slice(start + 1), cache.helpersName);

      if (scanned.end < 0) {
        unterminated = input.slice(start);
        break;
      }

      const end = start + 1 + scanned.end;
      const match: ExpressionMatch = { start, end, expression: input.slice(start + 1, end - 1), directHelper: scanned.directHelper };

      try {
        match.func = compile(match.expression, cache);
        recordReferences(scanned.tokens, references);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        // Evaluation reports the syntax error through the normal diagnostic path.
      }

      matches.push(match);
      opener.lastIndex = end;
    }

    opening = opener.exec(input);
  }

  return { matches, unterminated, references, directProperties: allDirect ? [...direct] : null };
}

function compile(expression: string, cache: SyntaxCache): CompiledExpression {
  const expressions = cache.expressions;
  let func = expressions.get(expression);

  if (!func) {
    const factory = new Function(
      ...EXPRESSION_GLOBAL_NAMES,
      `return function(${cache.paramNames.join(',')}) { "use strict"; return ${expression}\n};`,
    ) as (...globals: unknown[]) => CompiledExpression;

    func = factory(...EXPRESSION_GLOBAL_VALUES);

    if (expressions.size >= COMPILED_EXPRESSION_CACHE_LIMIT) {
      expressions.clear();
    }

    expressions.set(expression, func);
  }

  return func;
}

export function hasPlaceholders(input: string, options: SyntaxOptions = {}): boolean {
  return input.search(getSyntaxCache(options).openerRegex) !== -1;
}

export function referencedProperties(input: string, root: string, options: SyntaxOptions = {}): ReadonlySet<string> | null {
  const fields = parseTemplate(input, getSyntaxCache(options))?.references.get(root);

  return fields === null ? null : new Set(fields);
}

export class PlaceholderResolver {
  private readonly strict: boolean;
  private readonly escapeValue: (value: string) => string;
  private readonly formatArray: (values: readonly unknown[], escapeValue: (value: string) => string) => string;
  private readonly formatDate: (value: Date) => string;
  private readonly bindingValues: unknown[];
  private readonly helpers: unknown;
  private readonly cache: SyntaxCache;

  constructor(private readonly contextProvider: ContextProvider, options: ResolverOptions = {}) {
    this.escapeValue = options.escapeValue ?? ((v) => v);
    this.formatArray = options.formatArray ?? defaultFormatArray;
    this.formatDate = options.formatDate ?? (value => value.toISOString());
    this.strict = options.strict ?? false;

    this.helpers = mergeHelpers(options.customHelpers);

    this.cache = getSyntaxCache(options);
    const bindings = options.bindings ?? {};

    this.bindingValues = this.cache.bindingNames.map(name => this.strict ? strictContext(bindings[name]) : bindings[name]);
  }

  async resolve(input: string, render?: TemplateRenderer): Promise<string> {
    const parsed = parseTemplate(input, this.cache);

    this.rejectUnterminated(parsed);

    if (parsed === null || parsed.matches.length === 0) {
      return render ? render([input], []) : input;
    }

    const pending = this.loadContext(parsed);
    const context = isThenable(pending) ? await pending : pending;

    return this.evaluateMatches(input, parsed.matches, context, null, null, render);
  }

  async resolveWithDetails(input: string, render?: TemplateRenderer): Promise<ResolveResult> {
    const details = this.beginDetails(input);
    const pending = details.parsed && details.parsed.matches.length > 0 ? this.loadContext(details.parsed) : undefined;

    return this.finishDetails(input, details, isThenable(pending) ? await pending : pending, render);
  }

  resolveSyncWithDetails(input: string, render?: TemplateRenderer): ResolveResult {
    const details = this.beginDetails(input);
    const context = details.parsed && details.parsed.matches.length > 0 ? this.loadContext(details.parsed, true) : undefined;

    return this.finishDetails(input, details, context, render);
  }

  private beginDetails(input: string): { parsed: ParsedTemplate | null; warnings: string[]; diagnostics: ResolveDiagnostic[] } {
    const parsed = parseTemplate(input, this.cache);
    const diagnostics: ResolveDiagnostic[] = [];

    this.rejectUnterminated(parsed);

    if (parsed !== null && parsed.unterminated !== null) {
      diagnostics.push({
        kind: 'unresolved-placeholder',
        placeholder: parsed.unterminated,
      });
    }

    return { parsed, warnings: [], diagnostics };
  }

  private finishDetails(input: string, details: { parsed: ParsedTemplate | null; warnings: string[]; diagnostics: ResolveDiagnostic[] }, context: Record<string, unknown> | undefined, render?: TemplateRenderer): ResolveResult {
    const { parsed, warnings, diagnostics } = details;

    if (!parsed || !context) {
      return { result: render ? render([input], []) : input, warnings, hasUnresolved: diagnostics.length > 0, diagnostics };
    }

    const result = this.evaluateMatches(input, parsed.matches, context, warnings, diagnostics, render);

    return { result, warnings, hasUnresolved: diagnostics.length > 0, diagnostics };
  }

  private rejectUnterminated(parsed: ParsedTemplate | null): void {
    if (this.strict && parsed !== null && parsed.unterminated !== null) {
      throw new PlaceholderError(`Placeholder is not closed: ${parsed.unterminated}`);
    }
  }

  hasPlaceholders(input: string): boolean {
    return input.search(this.cache.openerRegex) !== -1;
  }

  private evaluateMatches(input: string, matches: ExpressionMatch[], context: Record<string, unknown>, warnings: string[] | null, diagnostics: ResolveDiagnostic[] | null, render?: TemplateRenderer): string {
    const parts = render ? { strings: [] as string[], substitutions: [] as TemplateSubstitution[] } : undefined;
    let result = '';
    let cursor = 0;

    if (this.strict) context = strictContext(context);

    for (let i = 0; i < matches.length; i++) {
      const match = matches[i];

      if (parts) parts.strings.push(input.slice(cursor, match.start));
      else if (match.start > cursor) {
        result += input.slice(cursor, match.start);
      }

      let text: string;
      let value: unknown;
      let directHelper: string | undefined;

      try {
        value = this.evaluate(context, match);
        text = this.formatValue(value);
        directHelper = match.directHelper;
      } catch (error) {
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

      if (parts) parts.substitutions.push({ text, value, directHelper });
      else result += text;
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

  private loadContext(parsed: ParsedTemplate, sync: true): Record<string, unknown>;
  private loadContext(parsed: ParsedTemplate): Record<string, unknown> | Promise<Record<string, unknown>>;
  private loadContext(parsed: ParsedTemplate, sync = false) {
    const provider = this.contextProvider;
    const names = parsed.directProperties;
    const eager = names && provider.getEagerPropertiesFor
      ? provider.getEagerPropertiesFor(names)
      : provider.getEagerProperties();

    if (isThenable(eager)) {
      if (sync) rejectAsyncContext(eager);

      return Promise.resolve(eager).then(context => this.loadLazyContext(context, parsed, false));
    }

    return provider.getLazyProperties ? this.loadLazyContext(eager, parsed, sync) : eager;
  }

  private loadLazyContext(context: Record<string, unknown>, parsed: ParsedTemplate, sync: boolean) {
    const lazy = this.contextProvider.getLazyProperties?.();

    if (!lazy) return context;
    const fields = parsed.references.get(this.cache.prefix);
    const keys = Object.keys(lazy).filter(key => fields === null || fields?.has(key));

    if (!keys.length) return context;

    const values: [string, unknown][] = [];

    for (let index = 0; index < keys.length; index++) {
      const key = keys[index];
      const value = lazy[key]();

      if (isThenable(value)) {
        if (sync) rejectAsyncContext(value);
        const remaining = keys.slice(index + 1).map(async name => await lazy[name]());

        return Promise.all([value, ...remaining]).then(resolved => {
          resolved.forEach((item, i) => values.push([keys[index + i], item]));

          return overlayContext(context, values, parsed.directProperties);
        });
      }

      values.push([key, value]);
    }

    return overlayContext(context, values, parsed.directProperties);
  }

  private evaluate(context: Record<string, unknown>, match: ExpressionMatch): unknown {
    if (match.property !== undefined) {
      return context[match.property];
    }

    const func = match.func ?? (match.func = compile(match.expression, this.cache));

    return this.cache.prefix === 'this'
      ? func.call(context, this.helpers, ...this.bindingValues)
      : func.call(undefined, context, this.helpers, ...this.bindingValues);
  }

  private formatValue(value: unknown): string {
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
