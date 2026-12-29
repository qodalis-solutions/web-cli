import {
    CliModuleRegistry,
    createInjectionToken,
    registerInjectionTarget,
} from '@qodalis/cli-core';

/** How long an injected script may take to load (or fail) before it is abandoned. */
export const SCRIPT_LOAD_TIMEOUT_MS = 30000;

export interface ScriptInjectionOptions {
    /**
     * The registry of the engine that injects the script. The script's `data-cli-injection` token then
     * leads a bundle that names it (`bootCliModule`) to this registry.
     */
    target?: CliModuleRegistry;
}

export type CdnSourceName = string;

export type SourceKind = 'registry' | 'file' | 'marketplace';

export interface SourceEntry {
    url: string;
    kind: SourceKind;
}

const BUILTIN_SOURCES: Record<string, SourceEntry> = {
    unpkg: { url: 'https://unpkg.com/', kind: 'file' },
    jsdelivr: { url: 'https://cdn.jsdelivr.net/npm/', kind: 'file' },
    npm: { url: 'https://registry.npmjs.org/', kind: 'registry' },
    qodalis: { url: 'https://plugins.qodalis.com/', kind: 'marketplace' },
};

export class ScriptLoaderService {
    private sources: Map<string, SourceEntry> = new Map(
        Object.entries(BUILTIN_SOURCES),
    );
    private primary: string = 'unpkg';

    /** A script that has neither loaded nor failed after this long is abandoned (a spec shortens it). */
    loadTimeoutMs = SCRIPT_LOAD_TIMEOUT_MS;

    constructor() {}

    /**
     * Registers a custom package source.
     */
    addSource(name: string, url: string, kind: SourceKind = 'file'): void {
        // Ensure trailing slash
        this.sources.set(name, {
            url: url.endsWith('/') ? url : url + '/',
            kind,
        });
    }

    /**
     * Removes a source (e.g. the built-in marketplace when a host turns it off).
     */
    removeSource(name: string): void {
        this.sources.delete(name);
        if (this.primary === name) this.primary = 'unpkg';
    }

    /**
     * Returns all registered source names.
     */
    getSources(): string[] {
        return Array.from(this.sources.keys());
    }

    /**
     * Returns the full source entry for a given name, or undefined if not found.
     */
    getSource(name: string): SourceEntry | undefined {
        return this.sources.get(name);
    }

    /**
     * Returns the base URL for a given source name, or undefined if not found.
     */
    getSourceUrl(name: string): string | undefined {
        return this.sources.get(name)?.url;
    }

    /**
     * Returns all sources of a given kind.
     */
    getSourcesByKind(kind: SourceKind): { name: string; url: string }[] {
        const result: { name: string; url: string }[] = [];
        for (const [name, entry] of this.sources) {
            if (entry.kind === kind) {
                result.push({ name, url: entry.url });
            }
        }
        return result;
    }

    /**
     * Sets the preferred CDN source. The other sources become fallbacks.
     */
    setCdnSource(preferred: CdnSourceName): void {
        // A marketplace serves metadata, never downloads
        const entry = this.sources.get(preferred);
        if (entry && entry.kind !== 'marketplace') {
            this.primary = preferred;
        }
    }

    /**
     * Returns the current preferred CDN source name.
     */
    getCdnSource(): CdnSourceName {
        return this.primary;
    }

    /**
     * Load a script by URL. With `integrity` (`sha384-...`) the browser
     * refuses the script when its content differs.
     */
    injectScript(
        src: string,
        integrity?: string,
        options?: ScriptInjectionOptions,
    ): Promise<void> {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const forget = this.tag(script, options);
            if (integrity) {
                script.integrity = integrity;
                script.crossOrigin = 'anonymous';
            }
            script.src = src;
            script.async = true;
            const timer = setTimeout(() => {
                // Abandoned: the element goes before the script can run, and a late run registers nowhere
                detach();
                script.remove();
                forget();
                reject(
                    new Error(
                        `Timed out loading ${src} after ${this.loadTimeoutMs / 1000} s`,
                    ),
                );
            }, this.loadTimeoutMs);
            const detach = () => {
                clearTimeout(timer);
                script.onload = null;
                script.onerror = null;
            };
            script.onload = () => {
                detach();
                resolve();
            };
            script.onerror = () => {
                detach();
                reject(new Error(`Failed to load script: ${src}`));
            };
            document.head.appendChild(script);
        });
    }

    /** Give a script element its injection token; returns what drops the token's target again. */
    private tag(
        script: HTMLScriptElement,
        options?: ScriptInjectionOptions,
    ): () => void {
        const token = createInjectionToken();
        script.dataset['cliInjection'] = token;
        return options?.target
            ? registerInjectionTarget(token, options.target)
            : () => {};
    }

    getScript(
        src: string,
        options?: {
            onProgress?: (progress: number) => void;
            signal?: AbortSignal;
        },
    ): Promise<{
        xhr: XMLHttpRequest;
        content?: string;
        error?: any;
    }> {
        const { onProgress, signal } = options || {};

        let fetchProgress = 0;

        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('GET', src, true);

            if (signal) {
                if (signal.aborted) {
                    reject(new Error('Aborted'));
                    return;
                }

                signal.addEventListener('abort', () => {
                    xhr.abort();
                    reject(new Error('Aborted'));
                });
            }

            xhr.onprogress = (event) => {
                if (event.lengthComputable) {
                    const progress = Math.round(
                        (event.loaded / event.total) * 100,
                    );
                    fetchProgress = progress;

                    onProgress?.(progress);
                } else {
                    fetchProgress += 20;
                    onProgress?.(fetchProgress);
                }
            };

            xhr.onload = () => {
                if (xhr.status === 200) {
                    onProgress?.(100);
                    fetchProgress = 100;
                    resolve({
                        xhr,
                        content: xhr.responseText,
                    });
                } else {
                    reject(
                        new Error(
                            `Failed to load package: ${src}, Status: ${xhr.status}, Message: ${xhr.responseText}`,
                        ),
                    );
                }
            };

            xhr.onerror = () => {
                reject(new Error(`Failed to load package: ${src}`));
            };

            xhr.send();
        });
    }

    /**
     * Run a script's code in the page.
     *
     * The code runs from a `blob:` URL, which a Content-Security-Policy can allow (`script-src blob:`) without
     * allowing inline scripts; only the page's own code can create such a URL. When the blob is refused (a policy
     * without `blob:`) it falls back to an inline script, as before.
     *
     * **Security:** This runs `code` in the host page context with full
     * DOM access. Only call with trusted content (e.g. verified UMD bundles
     * loaded via the package manager). Never pass user-supplied strings.
     */
    async injectBodyScript(
        code: string,
        options?: ScriptInjectionOptions,
    ): Promise<void> {
        const inline = () => {
            const script = document.createElement('script');
            this.tag(script, options);
            script.text = code;
            document.head.appendChild(script);
        };
        if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
            inline();
            return;
        }
        const url = URL.createObjectURL(
            new Blob([code], { type: 'text/javascript' }),
        );
        const ran = await new Promise<boolean>((resolve) => {
            const script = document.createElement('script');
            this.tag(script, options);
            script.src = url;
            script.onload = () => resolve(true);
            script.onerror = () => {
                script.remove();
                resolve(false);
            };
            document.head.appendChild(script);
        });
        URL.revokeObjectURL(url);
        if (!ran) inline();
    }

    /**
     * Returns CDN URLs for a given npm package path.
     * The first entry is the primary source, the rest are fallbacks.
     * Only includes 'file' kind sources (CDNs and file servers).
     */
    getCdnUrls(packagePath: string): string[] {
        const urls: string[] = [];
        const primaryEntry = this.sources.get(this.primary);
        if (primaryEntry && primaryEntry.kind === 'file') {
            urls.push(`${primaryEntry.url}${packagePath}`);
        }
        for (const [name, entry] of this.sources) {
            if (name !== this.primary && entry.kind === 'file') {
                urls.push(`${entry.url}${packagePath}`);
            }
        }
        return urls;
    }

    /**
     * Tries to fetch a script from multiple CDN sources, falling back on failure.
     */
    getScriptWithFallback(
        packagePath: string,
        options?: {
            onProgress?: (progress: number) => void;
            signal?: AbortSignal;
        },
    ): Promise<{
        xhr: XMLHttpRequest;
        content?: string;
        error?: any;
    }> {
        const urls = this.getCdnUrls(packagePath);
        return this.getScriptFromUrls(urls, options);
    }

    /**
     * Tries to inject a script tag from multiple CDN sources, falling back on failure.
     */
    injectScriptWithFallback(
        packagePath: string,
        integrity?: string,
        options?: ScriptInjectionOptions,
    ): Promise<void> {
        const urls = this.getCdnUrls(packagePath);
        return this.injectScriptFromUrls(urls, integrity, options);
    }

    private async getScriptFromUrls(
        urls: string[],
        options?: {
            onProgress?: (progress: number) => void;
            signal?: AbortSignal;
        },
    ): Promise<{
        xhr: XMLHttpRequest;
        content?: string;
        error?: any;
    }> {
        let lastError: any;
        for (const url of urls) {
            try {
                return await this.getScript(url, options);
            } catch (e: any) {
                if (e?.message === 'Aborted') throw e;
                lastError = e;
            }
        }
        throw lastError;
    }

    private async injectScriptFromUrls(
        urls: string[],
        integrity?: string,
        options?: ScriptInjectionOptions,
    ): Promise<void> {
        let lastError: any;
        for (const url of urls) {
            try {
                return await this.injectScript(url, integrity, options);
            } catch (e) {
                lastError = e;
            }
        }
        throw lastError;
    }
}
