import { normalizePath, parseFrontMatterTags, type CachedMetadata } from 'obsidian';
import type { ContextProvider } from './types.js';
import { escapeHtml } from './helpers.js';
import { memoize } from './utils.js';

export interface ObsidianContextFile {
  readonly path: string;
  readonly basename: string;
  readonly name: string;
  readonly extension: string;
  readonly stat: {
    readonly ctime: number;
    readonly mtime: number;
    readonly size: number;
  };
}

export interface ObsidianContextApp {
  readonly vault: {
    getName(): string;
    cachedRead(file: ObsidianContextFile): Promise<string>;
    getAbstractFileByPath(path: string): unknown;
  };
  readonly metadataCache: {
    getFileCache(file: ObsidianContextFile): CachedMetadata | null;
    getFirstLinkpathDest(linkpath: string, sourcePath: string): ObsidianContextFile | null;
  };
}

export type FileSource = string | ObsidianContextFile;

function stripMarkdownExtension(path: string): string {
  return path.replace(/\.md$/, '');
}

function wikilink(path: string, anchor = '', display?: string): string {
  const target = `${stripMarkdownExtension(path)}${anchor}`;

  return display ? `[[${target}|${display}]]` : `[[${target}]]`;
}

function isObsidianContextFile(value: unknown): value is ObsidianContextFile {
  if (value === null || typeof value !== 'object') return false;

  const candidate = value as Partial<ObsidianContextFile>;

  return typeof candidate.path === 'string'
    && typeof candidate.basename === 'string'
    && typeof candidate.name === 'string'
    && typeof candidate.extension === 'string'
    && candidate.stat !== undefined
    && typeof candidate.stat.ctime === 'number'
    && typeof candidate.stat.mtime === 'number'
    && typeof candidate.stat.size === 'number';
}

export class ObsidianContextProvider implements ContextProvider {
  private file: ObsidianContextFile | null = null;
  private metadata: Record<string, unknown> | null = null;
  private cache: CachedMetadata | null = null;
  private loaded = false;

  constructor(private readonly app: ObsidianContextApp, private readonly fileSource: FileSource) {

  }

  static readonly builtInProperties: readonly string[] = [
    'path', 'folder', 'title', 'created', 'modified', 'size', 'extension', 'name',
    'today', 'now', 'year', 'month', 'day', 'vault', 'outgoingLinks', 'tags', 'bodyTags', 'headings', 'content',
  ];

  private static readonly otherBuiltIns = new Set(ObsidianContextProvider.builtInProperties.filter(name => name !== 'title' && name !== 'content'));

  getEagerPropertiesFor(names: readonly string[]): Record<string, unknown> {
    if (this.getEagerProperties !== ObsidianContextProvider.prototype.getEagerProperties
      || names.some(name => ObsidianContextProvider.otherBuiltIns.has(name))) {
      return this.getEagerProperties();
    }

    this.ensureLoaded();
    const selected: Record<string, unknown> = {};

    for (const name of names) {
      if (name === 'title') {
        selected.title = this.file?.basename;
      } else if (this.metadata && Object.prototype.propertyIsEnumerable.call(this.metadata, name)) {
        Object.defineProperty(selected, name, {
          value: this.metadata[name], enumerable: true, configurable: true, writable: true,
        });
      }
    }

    return selected;
  }

  getEagerProperties(): Record<string, unknown> {
    this.ensureLoaded();

    const now = new Date();
    const isoNow = now.toISOString();
    const file = this.file;

    const vault = memoize(() => this.app.vault.getName());
    const outgoingLinks = memoize(() => this.getOutgoingLinks());
    const tags = memoize(() => this.getFrontmatterTags());
    const bodyTags = memoize(() => this.getBodyTags());
    const headings = memoize(() => this.getHeadings());

    return {
      ...this.metadata,
      path: file?.path,
      folder: file ? this.getFolder() : undefined,
      title: file?.basename,
      created: file?.stat.ctime,
      modified: file?.stat.mtime,
      size: file?.stat.size,
      extension: file?.extension,
      name: file?.name,
      today: isoNow.slice(0, 10),
      now: isoNow,
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      day: now.getDate(),
      get vault() { return vault(); },
      set vault(value: string) {
        Object.defineProperty(this, 'vault', { value, enumerable: true, configurable: true, writable: true });
      },
      get outgoingLinks() { return file ? outgoingLinks() : undefined; },
      get tags() { return tags(); },
      get bodyTags() { return bodyTags(); },
      get headings() { return file ? headings() : undefined; },
    };
  }

  getLazyProperties(): Record<string, () => Promise<string> | string> {
    return {
      content: () => {
        this.ensureLoaded();

        return this.file ? this.app.vault.cachedRead(this.file) : '';
      },
    };
  }

  private getOutgoingLinks(): string[] {
    if (!this.file) {
      return [];
    }

    const sourcePath = this.file.path;
    const paths = new Set<string>();
    const links = [
      ...(this.cache?.links ?? []),
      ...(this.cache?.embeds ?? []),
      ...(this.cache?.frontmatterLinks ?? []),
    ];

    for (const link of links) {
      const resolved = this.app.metadataCache.getFirstLinkpathDest(link.link, sourcePath);

      if (resolved?.path) paths.add(resolved.path);
    }

    return Array.from(paths);
  }

  private getFrontmatterTags(): string[] {
    return (parseFrontMatterTags(this.metadata) ?? []).map(tag => tag.replace(/^#/, ''));
  }

  private getBodyTags(): string[] {
    if (!this.cache?.tags) return [];

    return this.cache.tags.map(tag => tag.tag.replace(/^#/, ''));
  }

  private getHeadings(): string[] {
    if (!this.cache?.headings) return [];

    return this.cache.headings.map(h => h.heading);
  }

  private getFolder(): string {
    if (!this.file) return '';
    const lastSlash = this.file.path.lastIndexOf('/');

    return lastSlash > 0 ? this.file.path.substring(0, lastSlash + 1) : '';
  }

  private ensureLoaded(): void {
    if (this.loaded) return;

    if (isObsidianContextFile(this.fileSource)) {
      this.file = this.fileSource;
    } else {
      const abstractFile = this.app.vault.getAbstractFileByPath(normalizePath(this.fileSource));

      if (isObsidianContextFile(abstractFile)) {
        this.file = abstractFile;
      }
    }

    if (this.file) {
      this.cache = this.app.metadataCache.getFileCache(this.file) ?? null;
      this.metadata = this.cache?.frontmatter ?? null;
    }

    this.loaded = true;
  }
}

export const obsidianHelpers = {
  link: (path: string, text?: string): string => {
    const displayText = text || path;
    const escapedPath = escapeHtml(path);
    const escapedText = escapeHtml(displayText);

    return `<a href="${escapedPath}" class="internal-link" data-path="${escapedPath}">${escapedText}</a>`;
  },

  pathToTitle: (path: string): string => {
    if (!path) return '';
    const name = path.split('/').pop() || path;

    return stripMarkdownExtension(name);
  },

  wikilink: (path: string, alias?: string): string => {
    return wikilink(path, '', alias);
  },

  wikilinkHeading: (path: string, heading: string, display?: string): string => {
    return wikilink(path, heading ? `#${heading}` : '', display);
  },

  wikilinkBlock: (path: string, blockId: string, display?: string): string => {
    if (!blockId) return wikilink(path, '', display);
    const cleanBlockId = blockId.startsWith('^') ? blockId.substring(1) : blockId;

    return wikilink(path, `#^${cleanBlockId}`, display);
  },
};
