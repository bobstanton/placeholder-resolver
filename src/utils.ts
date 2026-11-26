export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === 'function';
}

export function memoize<T>(compute: () => T): () => T {
  let computed = false;
  let value: T | undefined;

  return () => {
    if (!computed) {
      value = compute();
      computed = true;
    }

    return value as T;
  };
}

export function mergeContexts(sources: readonly Record<string, unknown>[], names?: readonly string[]): Record<string, unknown> {
  const result: Record<PropertyKey, unknown> = {};

  for (const source of sources as readonly Record<PropertyKey, unknown>[]) {
    for (const key of names ?? Reflect.ownKeys(source)) {
      const descriptor = Object.getOwnPropertyDescriptor(source, key);

      if (!descriptor?.enumerable) continue;

      if (descriptor.get === undefined && !(key in result)) {
        result[key] = descriptor.value;
        continue;
      }

      Object.defineProperty(result, key, descriptor.get === undefined
        ? { value: descriptor.value, writable: true, enumerable: true, configurable: true }
        : {
          get: () => source[key],
          set: value => Object.defineProperty(result, key, { value, writable: true, enumerable: true, configurable: true }),
          enumerable: true,
          configurable: true,
        });
    }
  }

  return result;
}

export function overlayContext(
  eager: Record<string, unknown>, entries: [string, unknown][], directNames: readonly string[] | null,
): Record<string, unknown> {
  if (directNames) {
    const view = Object.fromEntries(entries);
    for (const name of directNames) {
      if (!Object.prototype.hasOwnProperty.call(view, name)) {
        Object.defineProperty(view, name, { enumerable: true, get: () => eager[name] });
      }
    }
    return view;
  }

  const view: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(eager)) {
    if (!Object.prototype.propertyIsEnumerable.call(eager, key)) continue;
    Object.defineProperty(view, key, {
      enumerable: true,
      configurable: true,
      get: (): unknown => Reflect.get(eager, key),
      set: value => Object.defineProperty(view, key, { value, writable: true, enumerable: true, configurable: true }),
    });
  }
  for (const [key, value] of entries) {
    Object.defineProperty(view, key, { value, writable: true, enumerable: true, configurable: true });
  }

  const deleted = new Set<PropertyKey>();
  return new Proxy(view, {
    get(target, key, receiver): unknown {
      if (Object.prototype.hasOwnProperty.call(target, key) || deleted.has(key)) return Reflect.get(target, key, receiver);
      return Reflect.get(eager, key);
    },
    deleteProperty(target, key) {
      if (!Reflect.deleteProperty(target, key)) return false;
      deleted.add(key);
      return true;
    },
  });
}
