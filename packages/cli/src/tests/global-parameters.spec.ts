import { ICliCommandProcessor } from '@qodalis/cli-core';
import { versionGlobalParameter } from '../lib/executor/global-parameters';

function run(processor: ICliCommandProcessor, args: Record<string, any> = { version: true }) {
    const lines: string[] = [];
    const context: any = {
        translator: { t: (_: string, fallback: string) => fallback },
        writer: {
            writeln: (t = '') => lines.push(t),
            wrapInColor: (t: string) => t,
        },
    };
    const handled = versionGlobalParameter.handle(args, processor, {} as any, context) as boolean;
    return { handled, lines };
}

const make = (version?: string, parent?: ICliCommandProcessor): ICliCommandProcessor =>
    ({ command: 'x', description: 'x', version, parent, processCommand: async () => {} }) as any;

describe('--version', () => {
    it('prints the version of the processor', () => {
        const { handled, lines } = run(make('2.0.0'));
        expect(handled).toBeTrue();
        expect(lines).toEqual(['2.0.0']);
    });

    it('prints the version of the parent for a sub-command without one', () => {
        const { handled, lines } = run(make(undefined, make('2.1.0')));
        expect(handled).toBeTrue();
        expect(lines).toEqual(['2.1.0']);
    });

    it('prints the version of the grandparent', () => {
        const { lines } = run(make(undefined, make(undefined, make('2.2.0'))));
        expect(lines).toEqual(['2.2.0']);
    });

    it('prefers the own version over the parent', () => {
        const { lines } = run(make('1.5.0', make('2.0.0')));
        expect(lines).toEqual(['1.5.0']);
    });

    it('prints a notice, not 1.0.0, when no one has a version', () => {
        const { handled, lines } = run(make(undefined, make()));
        expect(handled).toBeTrue();
        expect(lines).toEqual(['This command has no version.']);
    });

    it('does nothing without the flag', () => {
        const { handled, lines } = run(make('2.0.0'), {});
        expect(handled).toBeFalse();
        expect(lines).toEqual([]);
    });
});
