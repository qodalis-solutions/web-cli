import { CliPanelStatusTracker, computeTabStatus, tabDotClass, DEFAULT_TAB_STATUS } from '../lib';
import type { CliEngine } from '@qodalis/cli';
import type { CliPanelTabStatus } from '../lib';

interface FakeState {
    isExecuting?: boolean;
    contextProcessor?: unknown;
    lastCommandResult?: { command: string; success: boolean };
}

function engine(state: FakeState = {}): CliEngine & { state: FakeState } {
    return { state, getContext: () => state } as unknown as CliEngine & { state: FakeState };
}

const ok = (command = 'ls') => ({ command, success: true });
const bad = (command = 'boom') => ({ command, success: false });

describe('tab status over every pane', () => {
    it('is running when only the second pane executes', () => {
        const status = computeTabStatus([engine(), engine({ isExecuting: true })]);
        expect(status.executionState).toBe('running');
    });

    it('is running when a pane holds a context processor', () => {
        expect(computeTabStatus([engine({ contextProcessor: {} }), engine()]).executionState).toBe('running');
    });

    it('is idle and not failed with no results', () => {
        const status = computeTabStatus([engine(), engine()]);
        expect(status.executionState).toBe('idle');
        expect(status.failed).toBe(false);
    });

    it('fails when any pane has an unseen failure', () => {
        const status = computeTabStatus([engine({ lastCommandResult: ok() }), engine({ lastCommandResult: bad() })]);
        expect(status.failed).toBe(true);
    });

    it('does not count a pane that is executing', () => {
        const status = computeTabStatus([engine({ isExecuting: true, lastCommandResult: bad() })]);
        expect(status.failed).toBe(false);
    });

    it('does not count a failure that was seen', () => {
        const result = bad();
        const seen = new WeakSet<object>([result]);
        expect(computeTabStatus([engine({ lastCommandResult: result })], seen).failed).toBe(false);
    });

    it('keeps lastCommand as the result of the last pane that has one', () => {
        const status = computeTabStatus([engine({ lastCommandResult: bad('first') }), engine({ lastCommandResult: ok('second') }), engine()]);
        expect(status.lastCommand).toEqual({ name: 'second', success: true });
    });

    it('DEFAULT_TAB_STATUS is not failed', () => {
        expect(DEFAULT_TAB_STATUS.failed).toBe(false);
    });

    describe('tabDotClass', () => {
        const status = (patch: Partial<CliPanelTabStatus>): CliPanelTabStatus => ({ ...DEFAULT_TAB_STATUS, ...patch });

        it('running wins, then failed, else idle', () => {
            expect(tabDotClass(status({ executionState: 'running', failed: true }))).toBe('dot-running');
            expect(tabDotClass(status({ failed: true }))).toBe('dot-error');
            expect(tabDotClass(status({}))).toBe('dot-idle');
            expect(tabDotClass(undefined)).toBe('dot-idle');
        });

        it('no longer reads lastCommand', () => {
            expect(tabDotClass(status({ lastCommand: { name: 'x', success: false } }))).toBe('dot-idle');
        });
    });

    describe('CliPanelStatusTracker', () => {
        let tracker: CliPanelStatusTracker;
        let last: Record<number, CliPanelTabStatus>;

        beforeEach(() => {
            last = {};
            tracker = new CliPanelStatusTracker({
                onTabStatus: (id, s) => (last[id] = s),
                onGlobalStatus: () => undefined,
            });
        });
        afterEach(() => tracker.destroy());

        it('clears a background failure when the tab is selected, and keeps it cleared', () => {
            const first = engine({ lastCommandResult: ok() });
            const second = engine({ lastCommandResult: bad() });
            tracker.registerEngine(1, 10, first);
            tracker.registerEngine(1, 11, second);
            tracker.registerEngine(2, 20, engine());
            tracker.setActiveTab(2);
            expect(last[1].failed).toBe(true);
            tracker.setActiveTab(1);
            expect(last[1].failed).toBe(false);
            tracker.refresh();
            expect(last[1].failed).toBe(false);
        });

        it('a new failing result turns the dot red again', () => {
            const e = engine({ lastCommandResult: bad('one') });
            tracker.registerEngine(1, 10, e);
            tracker.registerEngine(2, 20, engine());
            tracker.setActiveTab(1);
            tracker.setActiveTab(2);
            tracker.setActiveTab(1);
            expect(last[1].failed).toBe(false);
            e.state.lastCommandResult = bad('one');
            tracker.refresh();
            expect(last[1].failed).toBe(true);
        });

        it('a failure in the active tab stays red while the tab is active, even when it is selected again', () => {
            const e = engine();
            tracker.registerEngine(1, 10, e);
            tracker.registerEngine(2, 20, engine());
            tracker.setActiveTab(1);
            e.state.lastCommandResult = bad();
            tracker.refresh();
            expect(last[1].failed).toBe(true);
            tracker.setActiveTab(1); // same tab: no change
            expect(last[1].failed).toBe(true);
        });

        it('a failure watched in the active tab is cleared when the person moves to another tab', () => {
            const e = engine();
            tracker.registerEngine(1, 10, e);
            tracker.registerEngine(2, 20, engine());
            tracker.setActiveTab(1);
            e.state.lastCommandResult = bad('boom');
            tracker.refresh();
            expect(last[1].failed).toBe(true);
            tracker.setActiveTab(2);
            expect(last[1].failed).toBe(false);
            tracker.refresh();
            expect(last[1].failed).toBe(false);
            e.state.lastCommandResult = bad('boom');
            tracker.refresh();
            expect(last[1].failed).toBe(true);
        });

        it('a pane holding a context processor with an old failure is not counted as failed', () => {
            const status = computeTabStatus([engine({ contextProcessor: {}, lastCommandResult: bad() })]);
            expect(status.failed).toBe(false);
        });
    });
});
