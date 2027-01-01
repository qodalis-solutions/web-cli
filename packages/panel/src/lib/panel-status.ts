import { CliNotification, ICliProcessRegistry } from '@qodalis/cli-core';
import { CliEngine, CliProcessRegistry_TOKEN } from '@qodalis/cli';
import {
    CliPanelGlobalStatus,
    CliPanelServerDetail,
    CliPanelServiceDetail,
    CliPanelTabStatus,
    DEFAULT_GLOBAL_STATUS,
} from './panel-types';

/** Poll interval for execution state, last command and notifications. */
export const EXEC_POLL_MS = 300;
/** Poll interval for services, servers and uptime. */
export const GLOBAL_POLL_MS = 2000;

/** Status of a tab from all of its pane engines. */
export function computeTabStatus(
    engines: Iterable<CliEngine>,
    seen?: WeakSet<object>,
): CliPanelTabStatus {
    let running = false;
    let failed = false;
    let lastResult: { command: string; success: boolean } | undefined;
    let notification: CliNotification | null = null;

    for (const engine of engines) {
        const context = engine.getContext() as any;
        if (!context) continue;
        // A command is executing, or a context processor (raw/full-screen mode, e.g. a game) is active.
        const executing = !!(context.isExecuting || context.contextProcessor);
        if (executing) {
            running = true;
        }
        const result = context.lastCommandResult;
        if (result) {
            lastResult = result;
            // An executing pane's old failure is cleared by the command that started
            if (!executing && result.success === false && !seen?.has(result)) {
                failed = true;
            }
        }
        const current = context.notifier?.current;
        if (current) {
            notification = current;
        }
    }

    return {
        executionState: running ? 'running' : 'idle',
        lastCommand: lastResult
            ? { name: lastResult.command, success: lastResult.success }
            : null,
        notification,
        failed,
    };
}

/** Services, servers and uptime of one engine. */
export function computeGlobalStatus(
    engine: CliEngine | undefined,
    now: number = Date.now(),
): CliPanelGlobalStatus {
    if (!engine) return DEFAULT_GLOBAL_STATUS;
    const context = engine.getContext() as any;
    if (!context) return DEFAULT_GLOBAL_STATUS;

    let serviceCount = { running: 0, total: 0 };
    let serviceDetails: CliPanelServiceDetail[] = [];
    try {
        const services: any[] = context.backgroundServices?.list() ?? [];
        serviceCount = {
            running: services.filter((s) => s.status === 'running').length,
            total: services.length,
        };
        serviceDetails = services.map((s) => ({
            pid: s.pid,
            name: s.name,
            status: s.status,
            description: s.description,
        }));
    } catch {
        /* not available */
    }

    let serverState: CliPanelGlobalStatus['serverState'] = 'none';
    const serverDetails: CliPanelServerDetail[] = [];
    try {
        let serverManager: any;
        try {
            serverManager = context.services?.get?.('cli-server-manager');
        } catch {
            /* token not registered yet */
        }
        if (serverManager?.connections?.size > 0) {
            let anyConnected = false;
            for (const [name, conn] of serverManager.connections as Map<
                string,
                any
            >) {
                if (conn.connected) anyConnected = true;
                serverDetails.push({
                    name,
                    url: conn.config?.url ?? '',
                    connected: !!conn.connected,
                    apiVersion: conn.connected ? conn.apiVersion : undefined,
                    commandCount: conn.connected
                        ? conn.commands?.length
                        : undefined,
                });
            }
            serverState = anyConnected ? 'connected' : 'disconnected';
        } else {
            // Servers configured in the engine options but not connected yet.
            const configured = (engine as any).options?.servers;
            if (Array.isArray(configured) && configured.length > 0) {
                for (const srv of configured) {
                    if (srv.enabled === false) continue;
                    serverDetails.push({
                        name: srv.name,
                        url: srv.url ?? '',
                        connected: false,
                    });
                }
                serverState = 'disconnected';
            }
        }
    } catch {
        /* not available */
    }

    const uptime = engine.startedAt ? now - engine.startedAt : 0;
    return { serviceCount, serviceDetails, serverState, serverDetails, uptime };
}

/**
 * Kill process `pid` of the engine, as `kill <pid>` does: a background
 * service is stopped (and shows as killed in `ps`). False when the engine
 * has no process registry or no running process with that pid.
 */
export function killProcess(
    engine: CliEngine | undefined,
    pid: number,
): boolean {
    const context = engine?.getContext() as any;
    let registry: ICliProcessRegistry | undefined;
    try {
        registry = context?.services?.get?.(CliProcessRegistry_TOKEN);
    } catch {
        /* token not registered */
    }
    return registry?.kill(pid) ?? false;
}

/**
 * Interrupt the command running in any of the engines, as Ctrl+C does (the
 * prompt comes back once the command has stopped). False when none runs.
 */
export function interruptCommand(engines: Iterable<CliEngine>): boolean {
    let interrupted = false;
    for (const engine of engines) {
        const context = engine.getContext() as any;
        if (!context?.interrupt) continue;
        if (context.isExecuting || context.contextProcessor) {
            context.interrupt();
            interrupted = true;
        }
    }
    return interrupted;
}

interface TabEntry {
    engines: Map<number, CliEngine>;
    status: CliPanelTabStatus;
    unsubscribes: Array<() => void>;
}

export interface CliPanelStatusTrackerListener {
    onTabStatus(tabId: number, status: CliPanelTabStatus): void;
    onGlobalStatus(status: CliPanelGlobalStatus): void;
}

/**
 * Watches the engines of every tab and reports status changes. Execution
 * state is polled quickly, services and servers slowly; engine events
 * (notifier, background services) trigger an immediate refresh.
 */
export class CliPanelStatusTracker {
    private tabs = new Map<number, TabEntry>();
    private activeTabId?: number;
    /** Results the user has looked at: the tab was selected after they were stored. */
    private readonly seen = new WeakSet<object>();
    private globalStatus: CliPanelGlobalStatus = DEFAULT_GLOBAL_STATUS;
    private execTimer?: ReturnType<typeof setInterval>;
    private globalTimer?: ReturnType<typeof setInterval>;

    constructor(private readonly listener: CliPanelStatusTrackerListener) {}

    registerEngine(tabId: number, paneId: number, engine: CliEngine): void {
        let entry = this.tabs.get(tabId);
        if (entry?.engines.get(paneId) === engine) return;
        if (!entry) {
            entry = {
                engines: new Map(),
                status: computeTabStatus([]),
                unsubscribes: [],
            };
            this.tabs.set(tabId, entry);
        }
        entry.engines.set(paneId, engine);

        const context = engine.getContext() as any;
        const change$ = context?.notifier?.change$;
        if (change$?.subscribe) {
            const sub = change$.subscribe(() => this.refreshTab(tabId));
            entry.unsubscribes.push(() => sub.unsubscribe?.());
        }
        try {
            const off = context?.backgroundServices?.on?.(() =>
                this.refreshGlobal(),
            );
            if (typeof off === 'function') entry.unsubscribes.push(off);
        } catch {
            /* not available */
        }
        // Server connections and finished commands update the indicators
        // right away; the polling below stays as a fallback.
        const events = context?.events;
        if (typeof events?.on === 'function') {
            entry.unsubscribes.push(
                events.on('server:*', () => this.refreshGlobal()),
                events.on('command:executed', () => this.refreshTab(tabId)),
            );
        }

        this.ensurePolling();
        this.refreshTab(tabId);
        this.refreshGlobal();
    }

    unregisterPane(paneId: number): void {
        for (const [tabId, entry] of this.tabs) {
            if (entry.engines.delete(paneId)) {
                this.refreshTab(tabId);
                this.refreshGlobal();
                return;
            }
        }
    }

    unregisterTab(tabId: number): void {
        const entry = this.tabs.get(tabId);
        if (!entry) return;
        entry.unsubscribes.forEach((off) => off());
        this.tabs.delete(tabId);
        if (this.tabs.size === 0) this.stopPolling();
        this.refreshGlobal();
    }

    setActiveTab(tabId: number): void {
        if (this.activeTabId === tabId) return;
        const left = this.activeTabId;
        this.activeTabId = tabId;
        // The person has looked at both tabs: the one they leave and the one they select
        for (const id of [left, tabId]) {
            if (id === undefined) continue;
            const entry = this.tabs.get(id);
            if (!entry) continue;
            for (const engine of entry.engines.values()) {
                const result = (engine.getContext() as any)?.lastCommandResult;
                if (result && typeof result === 'object') this.seen.add(result);
            }
            this.refreshTab(id);
        }
        this.refreshGlobal();
    }

    /** The engine the global status (services, servers) is computed from: the first pane of the active tab. */
    get globalEngine(): CliEngine | undefined {
        const entry =
            this.activeTabId != null
                ? this.tabs.get(this.activeTabId)
                : undefined;
        return entry?.engines.values().next().value as CliEngine | undefined;
    }

    /** The engines of the active tab, one per pane. */
    get activeTabEngines(): CliEngine[] {
        const entry =
            this.activeTabId != null
                ? this.tabs.get(this.activeTabId)
                : undefined;
        return entry ? [...entry.engines.values()] : [];
    }

    /** Recompute everything now. */
    refresh(): void {
        for (const tabId of this.tabs.keys()) this.refreshTab(tabId);
        this.refreshGlobal();
    }

    destroy(): void {
        this.stopPolling();
        for (const entry of this.tabs.values())
            entry.unsubscribes.forEach((off) => off());
        this.tabs.clear();
    }

    private ensurePolling(): void {
        if (this.execTimer) return;
        this.execTimer = setInterval(() => {
            for (const tabId of this.tabs.keys()) this.refreshTab(tabId);
        }, EXEC_POLL_MS);
        this.globalTimer = setInterval(
            () => this.refreshGlobal(),
            GLOBAL_POLL_MS,
        );
    }

    private stopPolling(): void {
        if (this.execTimer) clearInterval(this.execTimer);
        if (this.globalTimer) clearInterval(this.globalTimer);
        this.execTimer = undefined;
        this.globalTimer = undefined;
    }

    private refreshTab(tabId: number): void {
        const entry = this.tabs.get(tabId);
        if (!entry) return;
        const next = computeTabStatus(entry.engines.values(), this.seen);
        if (sameJson(next, entry.status)) return;
        entry.status = next;
        this.listener.onTabStatus(tabId, next);
    }

    private refreshGlobal(): void {
        const next = computeGlobalStatus(this.globalEngine);
        if (sameJson(next, this.globalStatus)) return;
        this.globalStatus = next;
        this.listener.onGlobalStatus(next);
    }
}

function sameJson(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}
