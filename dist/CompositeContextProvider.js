import { isThenable, mergeContexts } from './utils.js';
export class CompositeContextProvider {
    constructor(providers) {
        this.providers = providers;
    }
    getEagerProperties() {
        return this.collect();
    }
    getEagerPropertiesFor(names) {
        if (this.getEagerProperties !== CompositeContextProvider.prototype.getEagerProperties) {
            return this.getEagerProperties();
        }
        return this.collect(names);
    }
    collect(names) {
        const read = (provider) => names && provider.getEagerPropertiesFor
            ? provider.getEagerPropertiesFor(names)
            : provider.getEagerProperties();
        const sources = [];
        for (let i = 0; i < this.providers.length; i++) {
            const source = read(this.providers[i]);
            if (isThenable(source)) {
                const remaining = this.providers.slice(i + 1).map(async (provider) => await read(provider));
                return Promise.all([source, ...remaining]).then(values => mergeContexts(sources.concat(values), names));
            }
            sources.push(source);
        }
        return mergeContexts(sources, names);
    }
    getLazyProperties() {
        const merged = {};
        for (const provider of this.providers) {
            Object.assign(merged, provider.getLazyProperties?.());
        }
        return merged;
    }
}
//# sourceMappingURL=CompositeContextProvider.js.map