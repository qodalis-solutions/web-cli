import { CliHeadersProvider, resolveHeaders } from '../models/server';

/**
 * Describes the version information returned by a CLI server's discovery endpoint.
 */
export interface ServerVersionInfo {
    supportedVersions: number[];
    preferredVersion: number;
    serverVersion: string;
}

/** Endpoint path for server version discovery */
const VERSIONS_ENDPOINT = '/api/qd/versions';

/**
 * Version discovery of servers before 3.1. Probed once, only to tell the person
 * the server is too old; nothing else is ever requested from such a server.
 */
const OLD_VERSIONS_ENDPOINT = '/api/qcli/versions';

/** What a person is told when the server answers under the old names only. */
export const OLD_SERVER_MESSAGE =
    'This server is older than 3.1. Upgrade the server, or use CLI 3.0.';

/**
 * Negotiates the API version between a frontend CLI client and a backend server.
 *
 * Flow:
 * 1. Client calls `discover(baseUrl)` which hits `GET ${VERSIONS_ENDPOINT}`
 * 2. Server returns supported versions
 * 3. Client picks the highest mutually supported version
 * 4. All subsequent calls use `/api/v{n}/qd/*`
 */
export class ServerVersionNegotiator {
    /**
     * The server API versions (`/api/v{n}/qd`) this client speaks. Not the plugin
     * API version (`API_VERSION`), which counts the CLI's own plugin contract.
     */
    private static readonly CLIENT_SUPPORTED_VERSIONS = [1];

    /**
     * Given a server's version info, pick the highest mutually compatible version.
     * Returns null if no compatible version exists.
     */
    static negotiate(serverInfo: ServerVersionInfo): number | null {
        const common = this.CLIENT_SUPPORTED_VERSIONS.filter((v) =>
            serverInfo.supportedVersions.includes(v),
        );
        return common.length > 0 ? Math.max(...common) : null;
    }

    /**
     * Discover the server's supported versions and negotiate the best match.
     * Returns the negotiated API version and the base path for all subsequent calls,
     * or null if the server is unreachable or incompatible.
     */
    static async discover(
        baseUrl: string,
        headers?: CliHeadersProvider,
        options?: {
            /** Rethrow when the server cannot be reached (instead of `null`, "no discovery") */
            rethrowNetworkErrors?: boolean;
        },
    ): Promise<{ apiVersion: number; basePath: string } | null> {
        let response: Response;
        try {
            const resolved = resolveHeaders(headers);
            response = await fetch(`${baseUrl}${VERSIONS_ENDPOINT}`, {
                headers: Object.keys(resolved).length > 0 ? resolved : undefined,
            });
        } catch (e) {
            if (options?.rethrowNetworkErrors) throw e;
            return null;
        }
        try {
            if (!response.ok) return null;

            const info: ServerVersionInfo = await response.json();
            const version = this.negotiate(info);

            if (version === null) return null;

            return {
                apiVersion: version,
                basePath: `${baseUrl}/api/v${version}/qd`,
            };
        } catch {
            return null;
        }
    }

    /**
     * Whether `baseUrl` is a server before 3.1: it has no version discovery under
     * the current paths but answers under the old ones with a list of supported versions. One request, without
     * credentials; false when it does not answer or cannot be reached.
     */
    static async isOlderServer(
        baseUrl: string,
        fetchFn: (url: string, init?: RequestInit) => Promise<Response> = (url, init) =>
            fetch(url, init),
    ): Promise<boolean> {
        try {
            const response = await fetchFn(`${baseUrl}${OLD_VERSIONS_ENDPOINT}`, {
                headers: { Accept: 'application/json' },
            });
            if (!response.ok) return false;
            const info = await response.json();
            return Array.isArray(info?.supportedVersions);
        } catch {
            return false;
        }
    }
}
