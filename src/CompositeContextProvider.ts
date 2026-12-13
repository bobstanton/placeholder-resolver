import type { ContextProvider } from './types.js';
import { isThenable, mergeContexts } from './utils.js';

type Context = Record<string, unknown>;

export class CompositeContextProvider implements ContextProvider {
  constructor(private readonly providers: readonly ContextProvider[]) {}

  getEagerProperties(): Promise<Context> | Context {
    return this.collect();
  }

  getEagerPropertiesFor(names: readonly string[]): Promise<Context> | Context {
    if (this.getEagerProperties !== CompositeContextProvider.prototype.getEagerProperties) {
      return this.getEagerProperties();
    }

    return this.collect(names);
  }

  private collect(names?: readonly string[]): Promise<Context> | Context {
    const read = (provider: ContextProvider) => names && provider.getEagerPropertiesFor
      ? provider.getEagerPropertiesFor(names)
      : provider.getEagerProperties();
    const sources: Context[] = [];

    for (let i = 0; i < this.providers.length; i++) {
      const source = read(this.providers[i]);

      if (isThenable(source)) {
        const remaining = this.providers.slice(i + 1).map(async provider => await read(provider));

        return Promise.all([source, ...remaining]).then(values => mergeContexts(sources.concat(values), names));
      }

      sources.push(source);
    }

    return mergeContexts(sources, names);
  }

  getLazyProperties(): Record<string, () => unknown> {
    const merged: Record<string, () => unknown> = {};

    for (const provider of this.providers) {
      Object.assign(merged, provider.getLazyProperties?.());
    }

    return merged;
  }
}
