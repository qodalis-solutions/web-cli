import {
    CliProcessCommand,
    CliProcessorMetadata,
    DefaultLibraryAuthor,
    ICliCommandProcessor,
    ICliExecutionContext,
    ICliManagedInterval,
    ICliProcessRegistry,
    CliKeyData,
    ICliCommandControls,
    ICliProcessRegistry_TOKEN,
    writeUsage,
} from '@qodalis/cli-core';
import { LIBRARY_VERSION } from '../version';
import {
    HtopRow,
    HtopState,
    HtopStatus,
    bodyHeight,
    nextSort,
    renderScreen,
    visibleRows,
    windowStart,
} from '../htop-render';

const ESC = '\x1b';
const CSI = `${ESC}[`;
/** How long the result of an action stays on the details line. */
const MESSAGE_MS = 3000;

const PROCESS_STATUS: Record<string, HtopStatus> = {
    running: 'running',
    completed: 'done',
    failed: 'failed',
    killed: 'killed',
};

export class CliHtopCommandProcessor implements ICliCommandProcessor {
    command = 'htop';

    version = LIBRARY_VERSION;

    controls: ICliCommandControls = {
        keys: [
            { label: '↑', key: 'Up', data: CliKeyData.up, description: 'Select the previous process', repeat: true },
            { label: '↓', key: 'Down', data: CliKeyData.down, description: 'Select the next process', repeat: true },
            { label: 'PGUP', key: 'PageUp', data: CliKeyData.pageUp, description: 'Move one page up', repeat: true },
            { label: 'PGDN', key: 'PageDown', data: CliKeyData.pageDown, description: 'Move one page down', repeat: true },
            { label: 'TOP', key: 'g', data: 'g', description: 'Jump to the first row' },
            { label: 'END', key: 'G', data: 'G', description: 'Jump to the last row' },
            { label: 'KILL', key: 'K', data: 'k', description: 'Kill the process' },
            { label: 'START', key: 'S', data: 's', description: 'Start the service' },
            { label: 'STOP', key: 'T', data: 't', description: 'Stop the service' },
            { label: 'RESTART', key: 'R', data: 'r', description: 'Restart the service' },
            { label: 'LOGS', key: 'L', data: 'l', description: 'Show the logs' },
            { label: 'FILTER', key: '/', data: '/', description: 'Filter the rows by name' },
            { label: 'SORT', key: 'O', data: 'o', description: 'Change the sort order' },
            { label: 'ALL', key: 'A', data: 'a', description: 'Switch between all and running only' },
            { label: 'Q', key: 'Q', data: 'q', description: 'Quit' },
        ],
    };
    description = 'Interactive process and service monitor';
    author = DefaultLibraryAuthor;
    metadata?: CliProcessorMetadata = {
        icon: '\uD83D\uDCCA',
        sealed: true,
        module: 'system',
    };

    private context: ICliExecutionContext | null = null;
    private registry: ICliProcessRegistry | null = null;
    private refreshTimer: ICliManagedInterval | null = null;
    private state: HtopState = this.freshState();
    private startedAt = Date.now();
    /** Identity of the selected row, so the selection follows it when the order changes */
    private selectedKey: string | null = null;
    private termCols = 80;
    private termRows = 24;
    private needsClear = true;

    private freshState(): HtopState {
        return {
            rows: [],
            selected: 0,
            scroll: 0,
            filter: '',
            sort: 'status',
            showAll: true,
            now: Date.now(),
            uptimeMs: 0,
        };
    }

    async processCommand(
        _command: CliProcessCommand,
        context: ICliExecutionContext,
    ): Promise<void> {
        this.registry = context.services.get<ICliProcessRegistry>(
            ICliProcessRegistry_TOKEN,
        ) ?? null;
        if (!this.registry) {
            context.writer.writeError('Process registry not available');
            return;
        }

        this.context = context;
        this.termCols = context.terminal.cols || 80;
        this.termRows = context.terminal.rows || 24;
        this.state = this.freshState();
        this.startedAt = Date.now();
        this.selectedKey = null;
        this.needsClear = true;

        context.enterFullScreenMode(this);
        this.refreshData();
        this.render();

        this.refreshTimer = context.createInterval(() => {
            try {
                this.refreshData();
            } catch (e: any) {
                this.say(`Refresh failed: ${e?.message ?? e}`, true);
            }
            this.render();
        }, 1000);
    }

    async onData(data: string, context: ICliExecutionContext): Promise<void> {
        const state = this.state;

        // Ctrl+C leaves htop from everywhere
        if (data === '\x03') {
            this.exit(context);
            return;
        }

        if (state.logs) {
            if (data === 'q' || data === ESC) {
                state.logs = undefined;
                this.needsClear = true;
                this.render();
            }
            return;
        }

        if (state.editingFilter) {
            this.onFilterKey(data);
            return;
        }

        switch (data) {
            case `${ESC}[A`: // Arrow Up
                this.moveSelection(-1);
                break;
            case `${ESC}[B`: // Arrow Down
                this.moveSelection(1);
                break;
            case CliKeyData.pageUp:
                this.moveSelection(-bodyHeight(this.termRows), false);
                break;
            case CliKeyData.pageDown:
                this.moveSelection(bodyHeight(this.termRows), false);
                break;
            case 'g':
            case CliKeyData.home:
                this.selectIndex(0);
                break;
            case 'G':
            case CliKeyData.end:
                this.selectIndex(visibleRows(state).length - 1);
                break;
            case 'q':
            case ESC:
                this.exit(context);
                return;
            case '/':
                state.editingFilter = true;
                break;
            case 'o':
                state.sort = nextSort(state.sort);
                this.selectIndex(this.indexOfSelected());
                break;
            case 'a':
                state.showAll = !state.showAll;
                this.selectIndex(this.indexOfSelected());
                break;
            case 'k':
                await this.actionKill();
                return;
            case 's':
                await this.actionStart();
                return;
            case 't':
                await this.actionStop();
                return;
            case 'r':
                await this.actionRestart();
                return;
            case 'l':
                this.actionLogs();
                return;
            default:
                return;
        }
        this.render();
    }

    onResize(cols: number, rows: number, _context: ICliExecutionContext): void {
        this.termCols = cols;
        this.termRows = rows;
        this.needsClear = true;
        this.render();
    }

    onDispose(_context: ICliExecutionContext): void {
        this.refreshTimer?.clear();
        this.refreshTimer = null;
        this.context = null;
        this.registry = null;
        this.state = this.freshState();
    }

    writeDescription(context: ICliExecutionContext): void {
        const { writer } = context;
        writer.writeln('Interactive process and service monitor');
        writer.writeln();
        writeUsage(context, [['htop', 'Processes, daemons and jobs; k kills, t stops, s starts, r restarts, l shows the log, / filters, o sorts, a toggles running only, q quits']]);
    }

    // ── Data ─────────────────────────────────────────────────────────

    private refreshData(): void {
        if (!this.registry || !this.context) return;

        const now = Date.now();
        const services = this.context.backgroundServices.list();
        const servicePids = new Set(
            services.filter((s) => s.pid !== undefined).map((s) => s.pid),
        );

        const rows: HtopRow[] = [];
        // Process entries that do not belong to a service
        const self = this.registry.currentPid;
        for (const p of this.registry.list()) {
            // htop does not list itself
            if (p.pid === self || servicePids.has(p.pid)) continue;
            rows.push({
                pid: p.pid,
                name: p.name,
                type: p.type,
                status: p.status === 'completed' && p.exitCode ? 'failed' : (PROCESS_STATUS[p.status] ?? 'done'),
                mode: 'main',
                source: 'process',
                startedAt: p.startTime,
                endedAt: p.endTime,
                command: p.command,
                exitCode: p.exitCode,
            });
        }
        for (const svc of services) {
            let lastLog: HtopRow['lastLog'];
            try {
                const entry = this.context.backgroundServices.getLogs(svc.name, 1)[0];
                if (entry) {
                    lastLog = { time: new Date(entry.timestamp).getTime(), level: entry.level, message: entry.message };
                }
            } catch {
                // a service without a log
            }
            rows.push({
                pid: svc.pid ?? 0,
                name: svc.name,
                type: svc.type,
                status: svc.status as HtopStatus,
                mode: svc.executionMode === 'worker' ? 'worker' : 'main',
                source: 'service',
                startedAt: svc.startedAt ? new Date(svc.startedAt).getTime() : undefined,
                endedAt: svc.stoppedAt ? new Date(svc.stoppedAt).getTime() : undefined,
                description: svc.description,
                lastLog,
            });
        }

        const tracker = services.find((s) => s.name === 'uptime-tracker' && s.startedAt);
        const state = this.state;
        state.rows = rows;
        state.now = now;
        state.uptimeMs = now - (tracker ? new Date(tracker.startedAt!).getTime() : this.startedAt);
        state.memory = this.memory();

        if (state.logs) {
            state.logs.entries = this.logEntries(state.logs.name);
        }
        this.selectIndex(this.indexOfSelected());
    }

    private memory(): HtopState['memory'] {
        const m = (globalThis as { performance?: { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } } })
            .performance?.memory;
        return m ? { usedMb: m.usedJSHeapSize / 1048576, limitMb: m.jsHeapSizeLimit / 1048576 } : undefined;
    }

    private logEntries(name: string): NonNullable<HtopState['logs']>['entries'] {
        try {
            return this.context!.backgroundServices.getLogs(name, 200).map((e) => ({
                time: new Date(e.timestamp).getTime(),
                level: e.level,
                message: e.message,
            }));
        } catch {
            return [];
        }
    }

    // ── Selection ────────────────────────────────────────────────────

    private keyOf(row: HtopRow): string {
        return `${row.source}:${row.pid}:${row.name}`;
    }

    private get selectedRow(): HtopRow | undefined {
        return visibleRows(this.state)[this.state.selected];
    }

    /** Where the row that was selected is now (the selection index when it is gone). */
    private indexOfSelected(): number {
        const rows = visibleRows(this.state);
        const at = this.selectedKey ? rows.findIndex((r) => this.keyOf(r) === this.selectedKey) : -1;
        return at >= 0 ? at : this.state.selected;
    }

    private selectIndex(index: number): void {
        const rows = visibleRows(this.state);
        this.state.selected = Math.max(0, Math.min(index, rows.length - 1));
        this.selectedKey = rows[this.state.selected] ? this.keyOf(rows[this.state.selected]) : null;
    }

    private moveSelection(delta: number, wrap = true): void {
        const count = visibleRows(this.state).length;
        if (count === 0) return;
        let next = this.state.selected + delta;
        if (wrap) next = (next + count) % count;
        this.selectIndex(next);
    }

    private onFilterKey(data: string): void {
        const state = this.state;
        if (data === ESC) {
            state.filter = '';
            state.editingFilter = false;
        } else if (data === '\r' || data === '\n') {
            state.editingFilter = false;
        } else if (data === '\x7f' || data === '\b') {
            state.filter = state.filter.slice(0, -1);
        } else if (/^[^\x00-\x1f\x7f]+$/.test(data)) {
            state.filter += data;
        } else {
            return;
        }
        this.selectIndex(0);
        this.render();
    }

    // ── Actions ──────────────────────────────────────────────────────

    private say(text: string, error = false): void {
        this.state.message = { text, error, until: Date.now() + MESSAGE_MS };
    }

    private afterAction(): void {
        this.refreshData();
        this.render();
    }

    private async actionKill(): Promise<void> {
        const row = this.selectedRow;
        if (!row) return;
        if (row.status !== 'running') {
            this.say('Kill applies to a running process', true);
            this.render();
            return;
        }

        // Killing self = exit
        if (row.name === 'htop' && row.source === 'process') {
            if (this.context) this.exit(this.context);
            return;
        }

        // A service without a PID is stopped through the registry of services (kill(0) would find nothing)
        if (row.source === 'service' && !row.pid) {
            await this.runService(row, 'stop', 'Stopped');
            return;
        }

        try {
            if (this.registry?.kill(row.pid)) this.say(`Killed ${row.pid} (${row.name})`);
            else this.say(`No running process with PID ${row.pid}`, true);
        } catch (e: any) {
            this.say(e?.message || 'Kill failed', true);
        }
        this.afterAction();
    }

    private async actionStart(): Promise<void> {
        const row = this.selectedRow;
        if (!row) return;
        if (row.source !== 'service' || !['stopped', 'pending', 'failed'].includes(row.status)) {
            this.say('Start applies to a stopped service', true);
            this.render();
            return;
        }
        await this.runService(row, 'start', 'Started');
    }

    private async actionStop(): Promise<void> {
        const row = this.selectedRow;
        if (!row) return;
        if (row.source !== 'service') {
            this.say('Stop and Restart apply to services', true);
            this.render();
            return;
        }
        if (row.status !== 'running') {
            this.say('Stop applies to a running service', true);
            this.render();
            return;
        }
        await this.runService(row, 'stop', 'Stopped');
    }

    private async actionRestart(): Promise<void> {
        const row = this.selectedRow;
        if (!row) return;
        if (row.source !== 'service') {
            this.say('Stop and Restart apply to services', true);
            this.render();
            return;
        }
        await this.runService(row, 'restart', 'Restarted');
    }

    private async runService(row: HtopRow, action: 'start' | 'stop' | 'restart', past: string): Promise<void> {
        try {
            await this.context!.backgroundServices[action](row.name);
            this.say(`${past} ${row.name}`);
        } catch (e: any) {
            this.say(e?.message || `${action[0].toUpperCase()}${action.slice(1)} failed`, true);
        }
        if (this.context) this.afterAction();
    }

    private actionLogs(): void {
        const row = this.selectedRow;
        if (!row || !this.context) return;
        if (row.source !== 'service') {
            this.say('Logs apply to services', true);
            this.render();
            return;
        }
        this.state.logs = { name: row.name, entries: this.logEntries(row.name) };
        this.needsClear = true;
        this.render();
    }

    // ── Rendering ────────────────────────────────────────────────────

    /** Draws; a failure shows one message on the details line and is not repeated every second. */
    private render(): void {
        if (!this.context) return;
        try {
            this.draw();
            this.lastRenderError = null;
        } catch (e: any) {
            const text = `Render failed: ${e?.message ?? e}`;
            if (this.lastRenderError !== text) {
                this.lastRenderError = text;
                this.say(text, true);
            }
        }
    }

    private lastRenderError: string | null = null;

    private draw(): void {
        if (!this.context) return;
        const visible = visibleRows(this.state);
        // Keep the window where it is while the selection moves inside it
        this.state.scroll = windowStart(this.state.scroll ?? 0, this.state.selected, visible.length, bodyHeight(this.termRows));
        const lines = renderScreen(this.state, {
            cols: this.termCols,
            rows: this.termRows,
            ascii: !!this.context.options?.['asciiIcons'],
        });
        const buf: string[] = [];
        if (this.needsClear) {
            buf.push(`${CSI}2J`, `${CSI}?25l`);
            this.needsClear = false;
        }
        lines.forEach((line, i) => buf.push(`${CSI}${i + 1};1H${line}${CSI}0m${CSI}K`));
        this.context.terminal.write(buf.join(''));
    }

    private exit(context: ICliExecutionContext): void {
        this.refreshTimer?.clear();
        this.refreshTimer = null;
        context.exitFullScreenMode();
        this.context = null;
    }
}
