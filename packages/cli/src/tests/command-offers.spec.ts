import { ICliCommandProcessor, ICliCommandOffers, ICliCommandOffers_TOKEN } from '@qodalis/cli-core';
import { CliEngine } from '../lib/engine/cli-engine';

/**
 * The engine's `ICliCommandOffers` service: the numbered follow-ups a command
 * offers (a server command's actions) and the next line that picks one.
 * (Moved from the server output spec with the server client: the behaviour is
 * the engine's.)
 */
const offerer: ICliCommandProcessor = {
    command: 'offerer',
    description: 'Offers two follow-up commands',
    processCommand: async (_command, context) => {
        context.services
            .getRequired<ICliCommandOffers>(ICliCommandOffers_TOKEN)
            .offer(context, ['echo restarted', 'echo logs']);
    },
};

describe('numbered offers (ICliCommandOffers)', () => {
    let container: HTMLElement;
    let engine: CliEngine;
    let ran: string[];

    beforeEach(async () => {
        localStorage.clear();
        container = document.createElement('div');
        container.style.width = '800px';
        container.style.height = '400px';
        document.body.appendChild(container);
        engine = new CliEngine(container, { welcome: false });
        engine.registerModule({ apiVersion: 3, name: 'offerer', processors: [offerer] });
        await engine.start();
        ran = [];
        const executor = engine.getContext().executor;
        const original = executor.executeCommand.bind(executor);
        spyOn(executor, 'executeCommand').and.callFake((command: string, ...rest: any[]) => {
            ran.push(command);
            return (original as any)(command, ...rest);
        });
    });

    afterEach(() => {
        engine.destroy();
        container.remove();
    });

    it('runs the offered command a line of only its number stands for, and the offer ends with that line', async () => {
        await engine.execute('offerer');
        await engine.getContext().submitCommand(' 2 ');
        expect(ran).toContain('echo logs');
        ran.length = 0;
        await engine.getContext().submitCommand('2');
        expect(ran).toEqual(['2']);
    });

    it('does not take a line that is not a number, and ends the offer', async () => {
        await engine.execute('offerer');
        await engine.getContext().submitCommand('help');
        ran.length = 0;
        await engine.getContext().submitCommand('2');
        expect(ran).toEqual(['2']);
    });
});
