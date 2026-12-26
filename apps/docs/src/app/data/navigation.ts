import { UTILITY_PLUGINS, GAME_PLUGINS, LANGUAGE_PACKS } from './plugins';

export interface NavItem {
    label: string;
    path: string;
    children?: NavItem[];
    external?: boolean;
    /** Only holds children: there is no page at `path`. */
    group?: boolean;
}

export const DOCS_NAV: NavItem[] = [
    { label: 'sidebar.what-is-qodalis', path: '/docs/what-is-qodalis' },
    { label: 'sidebar.getting-started', path: '/docs/getting-started' },
    {
        label: 'sidebar.android-app',
        path: '/docs/android-app',
        children: [
            { label: 'sidebar.connect-your-server', path: '/docs/android-app/connect-your-server' },
        ],
    },
    { label: 'sidebar.migration', path: '/docs/migration' },
    { label: 'sidebar.built-in-commands', path: '/docs/built-in-commands' },
    { label: 'sidebar.configuration', path: '/docs/configuration' },
    {
        label: 'sidebar.core-concepts',
        path: '/docs/core-concepts',
        group: true,
        children: [
            { label: 'sidebar.command-line', path: '/docs/core-concepts/command-line' },
            { label: 'sidebar.command-processors', path: '/docs/core-concepts/command-processors' },
            { label: 'sidebar.execution-context', path: '/docs/core-concepts/execution-context' },
            { label: 'sidebar.writer-api', path: '/docs/core-concepts/writer-api' },
            { label: 'sidebar.input-reader', path: '/docs/core-concepts/input-reader' },
            { label: 'sidebar.theming', path: '/docs/core-concepts/theming' },
            { label: 'sidebar.http-client', path: '/docs/core-concepts/http-client' },
            { label: 'sidebar.background-services', path: '/docs/core-concepts/background-services' },
            { label: 'sidebar.state-management', path: '/docs/core-concepts/state-management' },
            { label: 'sidebar.services', path: '/docs/core-concepts/services' },
            { label: 'sidebar.event-bus', path: '/docs/core-concepts/event-bus' },
            { label: 'sidebar.notifications', path: '/docs/core-concepts/notifications' },
            { label: 'sidebar.command-guards', path: '/docs/core-concepts/command-guards' },
            { label: 'sidebar.tabs-and-panes', path: '/docs/core-concepts/tabs-and-panes' },
        ],
    },
    {
        label: 'sidebar.plugins',
        path: '/docs/plugins',
        children: [
            ...UTILITY_PLUGINS.map((p) => ({
                label: p.name,
                path: `/docs/plugins/${p.id}`,
            })),
            ...GAME_PLUGINS.map((p) => ({
                label: p.name,
                path: `/docs/plugins/${p.id}`,
            })),
        ],
    },
    { label: 'sidebar.panel-api', path: '/docs/panel-api' },
    { label: 'sidebar.engine-api', path: '/docs/engine-api' },
    { label: 'sidebar.playground', path: '/docs/playground' },
    { label: 'sidebar.create-a-plugin', path: '/docs/plugins/create-your-own' },
    { label: 'sidebar.publishing-plugins', path: '/docs/publishing-plugins' },
    {
        label: 'sidebar.qd',
        path: '/docs/qd',
        children: [
            { label: 'sidebar.qd-quick-start', path: '/docs/qd/quick-start' },
            { label: 'sidebar.qd-publish', path: '/docs/qd/publish' },
            { label: 'sidebar.qd-claiming', path: '/docs/qd/claiming' },
            { label: 'sidebar.qd-tokens', path: '/docs/qd/tokens' },
            { label: 'sidebar.qd-reference', path: '/docs/qd/reference' },
            { label: 'sidebar.qd-troubleshooting', path: '/docs/qd/troubleshooting' },
            { label: 'sidebar.qd-migrating', path: '/docs/qd/migrating' },
        ],
    },
    { label: 'sidebar.ai-plugin-development', path: '/docs/ai-plugin-development' },
    {
        label: 'sidebar.language-packs',
        path: '/docs/language-packs',
        children: LANGUAGE_PACKS.map((p) => ({
            label: p.name,
            path: `/docs/plugins/${p.id}`,
        })),
    },
    {
        label: 'sidebar.server-integration',
        path: '/docs/server-integration',
        children: [
            { label: 'sidebar.dotnet-server', path: '/docs/server-integration/dotnet' },
            { label: 'sidebar.node-server', path: '/docs/server-integration/node' },
            { label: 'sidebar.python-server', path: '/docs/server-integration/python' },
            { label: 'sidebar.server-plugin-commands', path: '/docs/server-plugin-commands' },
        ],
    },
    { label: 'sidebar.console', path: '/docs/console' },
    {
        label: 'sidebar.reports',
        path: '/docs/reports',
        group: true,
        children: [
            { label: 'sidebar.reports-overview', path: '/docs/reports/overview' },
            { label: 'sidebar.reports-definitions', path: '/docs/reports/definitions' },
            { label: 'sidebar.reports-definition-sources', path: '/docs/reports/definition-sources' },
            { label: 'sidebar.reports-data-providers', path: '/docs/reports/data-providers' },
            { label: 'sidebar.reports-console', path: '/docs/reports/console' },
            { label: 'sidebar.reports-exports', path: '/docs/reports/exports' },
            { label: 'sidebar.reports-schedules', path: '/docs/reports/schedules' },
            { label: 'sidebar.reports-permissions', path: '/docs/reports/permissions' },
            { label: 'sidebar.reports-api', path: '/docs/reports/api' },
            { label: 'sidebar.reports-terminal-mcp', path: '/docs/reports/terminal-and-mcp' },
            { label: 'sidebar.reports-recipes', path: '/docs/reports/recipes' },
        ],
    },
    {
        label: 'sidebar.flows',
        path: '/docs/flows',
        group: true,
        children: [
            { label: 'sidebar.flows-overview', path: '/docs/flows/overview' },
            { label: 'sidebar.flows-quick-start', path: '/docs/flows/quick-start' },
            { label: 'sidebar.flows-definitions', path: '/docs/flows/definitions' },
            { label: 'sidebar.flows-yaml', path: '/docs/flows/yaml' },
            { label: 'sidebar.flows-files-and-code', path: '/docs/flows/files-and-code' },
            { label: 'sidebar.flows-triggers', path: '/docs/flows/triggers' },
            { label: 'sidebar.flows-steps', path: '/docs/flows/steps' },
            { label: 'sidebar.flows-people', path: '/docs/flows/people' },
            { label: 'sidebar.flows-custom-actions', path: '/docs/flows/custom-actions' },
            { label: 'sidebar.flows-parameters', path: '/docs/flows/parameters' },
            { label: 'sidebar.flows-your-own-steps', path: '/docs/flows/your-own-steps' },
            { label: 'sidebar.flows-expressions', path: '/docs/flows/expressions' },
            { label: 'sidebar.flows-runs', path: '/docs/flows/runs' },
            { label: 'sidebar.flows-tracing-and-debugging', path: '/docs/flows/tracing-and-debugging' },
            { label: 'sidebar.flows-console', path: '/docs/flows/console' },
            { label: 'sidebar.flows-terminal-and-mcp', path: '/docs/flows/terminal-and-mcp' },
            { label: 'sidebar.flows-permissions', path: '/docs/flows/permissions' },
            { label: 'sidebar.flows-api', path: '/docs/flows/api' },
            { label: 'sidebar.flows-performance', path: '/docs/flows/performance' },
            { label: 'sidebar.flows-examples', path: '/docs/flows/examples' },
        ],
    },
    {
        label: 'sidebar.jobs',
        path: '/docs/jobs',
        group: true,
        children: [{ label: 'sidebar.jobs-runtime', path: '/docs/jobs/runtime' }],
    },
    {
        label: 'sidebar.events',
        path: '/docs/events',
        group: true,
        children: [
            { label: 'sidebar.events-how', path: '/docs/events/how-it-works' },
            { label: 'sidebar.events-overview', path: '/docs/events/overview' },
            { label: 'sidebar.events-declaring', path: '/docs/events/declaring' },
            { label: 'sidebar.events-sockets', path: '/docs/events/sockets' },
            { label: 'sidebar.events-subscribing', path: '/docs/events/subscribing' },
            { label: 'sidebar.events-subscribers', path: '/docs/events/subscribers' },
            { label: 'sidebar.events-transports', path: '/docs/events/transports' },
            { label: 'sidebar.events-queues', path: '/docs/events/queues' },
            { label: 'sidebar.events-outbox', path: '/docs/events/outbox' },
            { label: 'sidebar.events-monitoring', path: '/docs/events/monitoring' },
            { label: 'sidebar.events-copies', path: '/docs/events/copies' },
            { label: 'sidebar.events-api', path: '/docs/events/api-and-commands' },
            { label: 'sidebar.events-console', path: '/docs/events/console' },
        ],
    },
    {
        label: 'sidebar.cache',
        path: '/docs/cache',
        group: true,
        children: [
            { label: 'sidebar.cache-overview', path: '/docs/cache/overview' },
            { label: 'sidebar.cache-api', path: '/docs/cache/api' },
            { label: 'sidebar.cache-stores', path: '/docs/cache/stores' },
            { label: 'sidebar.cache-http', path: '/docs/cache/http' },
            { label: 'sidebar.cache-configuration', path: '/docs/cache/configuration' },
        ],
    },
    { label: 'sidebar.security-and-deployment', path: '/docs/security-and-deployment' },
];
