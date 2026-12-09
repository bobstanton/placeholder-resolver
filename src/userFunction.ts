export type UserFunction = (...args: unknown[]) => unknown;

export function compileUserFunction(source: string, argNames: readonly string[]): UserFunction {
  return new Function(...argNames, `"use strict";\n${source}`) as UserFunction;
}
