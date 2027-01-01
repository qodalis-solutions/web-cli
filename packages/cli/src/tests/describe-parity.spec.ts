import {
    ICliCommandParameterDescriptor,
    ICliCommandProcessor,
    CLI_CONFIGURE_STORE_NAME,
    ICliCommandProcessorRegistry_TOKEN,
    ICliServerManager_TOKEN,
    ICliTranslationService_TOKEN,
    translateCommandDescription,
    translateOptionDescription,
} from '@qodalis/cli-core';
import { resolveCompletionPath } from '../lib/completion/cli-completion-path';
import { CliStateStoreManager_TOKEN } from '../lib/tokens';
import { resolvePath, textOf } from '../lib/overlays/describe-candidates';
import { SERVICE_NAMES } from '../lib/overlays/index';

const param = (
    name: string,
    type: string,
    aliases?: string[],
): ICliCommandParameterDescriptor =>
    ({
        name,
        type,
        aliases,
        description: `the ${name}`,
        required: false,
    }) as any;

const proc = (
    command: string,
    extra: Partial<ICliCommandProcessor> = {},
): ICliCommandProcessor => ({
    command,
    description: `d ${command}`,
    processCommand: async () => {},
    ...extra,
});

describe('overlay copies behave like the eager originals', () => {
    const processors: ICliCommandProcessor[] = [
        proc('pkg', {
            aliases: ['p'],
            parameters: [
                param('force', 'boolean', ['f']),
                param('registry', 'string', ['r']),
            ],
            processors: [proc('install', { aliases: ['i'] }), proc('remove')],
        }),
        proc('server', {
            processors: [
                proc('health', { processors: [proc('local'), proc('remote')] }),
            ],
        }),
        proc('theme', { processors: [proc('apply'), proc('list')] }),
        proc('help'),
    ];

    const lines = [
        'pkg ',
        'pkg a',
        'pkg --force ins',
        'pkg --registry x ins',
        'pkg --registry ',
        'pkg -f ins',
        'pkg -r x ins',
        'p i',
        'server health ',
        'server health lo',
        'theme apply d',
        'help pk',
        '',
        'pk',
        'pkg --',
    ];

    for (const line of lines) {
        it(`resolves "${line}" like resolveCompletionPath`, () => {
            const tokens = line
                .split(' ')
                .filter((t, i, a) => t || i === a.length - 1);
            const tokenIndex = Math.max(0, tokens.length - 1);
            const token = tokens[tokenIndex] ?? '';
            const eager = resolveCompletionPath(
                tokens,
                tokenIndex,
                processors,
                token,
            );
            const copy = resolvePath(tokens, tokenIndex, processors, token);
            expect(copy.chain[copy.chain.length - 1] as unknown).toBe(eager.processor);
            expect(copy.descriptors).toEqual(eager.descriptors);
            expect(copy.subCommands).toBe(eager.subCommands);
            expect(copy.isFlagValue).toBe(eager.isFlagValue);
        });
    }

    it('translates like the core helpers, an empty translation included', () => {
        const table: Record<string, string> = {
            'cli.pkg.description': '',
            'cli.pkg.install.description': 'Installiert',
            'cli.pkg.options.force.description': 'Erzwingen',
        };
        const translator: any = {
            t: (key: string, fallback: string) =>
                key in table ? table[key] : fallback,
        };
        const pkg = processors[0];
        const install = pkg.processors![0];
        expect(
            textOf(
                translator,
                ['cli.pkg.description', undefined],
                pkg.description!,
            ),
        ).toBe(translateCommandDescription(translator, ['pkg'], pkg));
        expect(
            textOf(
                translator,
                ['cli.pkg.install.description', undefined],
                install.description!,
            ),
        ).toBe(
            translateCommandDescription(
                translator,
                ['pkg', 'install'],
                install,
            ),
        );
        const force = pkg.parameters![0];
        expect(
            textOf(
                translator,
                ['cli.pkg.options.force.description', undefined],
                force.description,
            ),
        ).toBe(translateOptionDescription(translator, ['pkg'], force));
    });

    it('I4: the literal service names are the eager constants', () => {
        expect(SERVICE_NAMES.registry).toBe(ICliCommandProcessorRegistry_TOKEN);
        expect(SERVICE_NAMES.translator).toBe(ICliTranslationService_TOKEN);
        expect(SERVICE_NAMES.stateStores).toBe(CliStateStoreManager_TOKEN);
        expect(SERVICE_NAMES.serverManager).toBe(ICliServerManager_TOKEN);
        expect(SERVICE_NAMES.configureStore).toBe(CLI_CONFIGURE_STORE_NAME);
    });
});
