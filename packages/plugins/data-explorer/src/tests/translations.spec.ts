import { CliHelpCommandProcessor } from '@qodalis/cli';
import { CliTestHarness } from '@qodalis/cli-testing';
import { CliCommandDescription } from '@qodalis/cli-core';
import { deTranslations } from '@qodalis/cli-lang-de';
import { esTranslations } from '@qodalis/cli-lang-es';
import { frTranslations } from '@qodalis/cli-lang-fr';
import { itTranslations } from '@qodalis/cli-lang-it';
import { jaTranslations } from '@qodalis/cli-lang-ja';
import { koTranslations } from '@qodalis/cli-lang-ko';
import { ptTranslations } from '@qodalis/cli-lang-pt';
import { roTranslations } from '@qodalis/cli-lang-ro';
import { ruTranslations } from '@qodalis/cli-lang-ru';
import { zhTranslations } from '@qodalis/cli-lang-zh';
import { CliDataExplorerCommandProcessor } from '../lib/processors/cli-data-explorer-command-processor';
import { MESSAGES, MESSAGE_KEY_PREFIX } from '../lib/automation/messages';
import { Rig, json } from './automation-rig';

const PACKS: Record<string, Record<string, string>> = {
    de: deTranslations,
    es: esTranslations,
    fr: frTranslations,
    it: itTranslations,
    ja: jaTranslations,
    ko: koTranslations,
    pt: ptTranslations,
    ro: roTranslations,
    ru: ruTranslations,
    zh: zhTranslations,
};

const placeholders = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort();

/** Every command of the tree with its parameters, flattened. */
function flatten(commands: CliCommandDescription[]): CliCommandDescription[] {
    return commands.flatMap((c) => [c, ...flatten(c.commands)]);
}

/** The strings the engine itself added for run(), validation, files and `help --json`. */
const ENGINE_KEYS = [
    'cli.files.required',
    'cli.run.prompt',
    'cli.run.interactive',
    'cli.run.aborted',
    'cli.run.timeout',
    'cli.run.exited',
    'cli.run.command_not_found',
    'cli.run.unsupported',
    'cli.validation.missing_required',
    'cli.help.json_unsupported',
];

describe('data-explorer in the ten language packs', () => {
    const english = (): CliCommandDescription[] => {
        const harness = new CliTestHarness();
        harness.registerProcessor(new CliDataExplorerCommandProcessor());
        return flatten(harness.registry.describe({ locale: 'en', includeHidden: true }));
    };

    it('knows the commands to check (so an empty tree cannot pass the other specs)', () => {
        const all = english();
        expect(all.length).toBeGreaterThan(15);
        expect(all.map((c) => c.path.join(' '))).toContain('data saved run');
    });

    for (const [locale, pack] of Object.entries(PACKS)) {
        describe(locale, () => {
            it('has every message of the plugin, with the same placeholders', () => {
                for (const [id, text] of Object.entries(MESSAGES)) {
                    const translated = pack[MESSAGE_KEY_PREFIX + id];
                    expect(translated).withContext(id).toBeTruthy();
                    expect(placeholders(translated ?? '')).withContext(id).toEqual(placeholders(text));
                }
            });

            it('has no message that the plugin does not have any more', () => {
                const stale = Object.keys(pack).filter((k) => k.startsWith(MESSAGE_KEY_PREFIX) && !(k.slice(MESSAGE_KEY_PREFIX.length) in MESSAGES));
                expect(stale).toEqual([]);
            });

            it('translates every command and option description (none shows English)', () => {
                const harness = new CliTestHarness();
                harness.registerProcessor(new CliDataExplorerCommandProcessor());
                harness.translator.addTranslations(locale, pack);
                harness.translator.setLocale(locale);
                const translated = flatten(harness.registry.describe({ includeHidden: true }));
                const en = english();
                expect(translated.length).toBe(en.length);
                en.forEach((command, i) => {
                    const t = translated[i];
                    const where = t.path.join(' ');
                    expect(t.description).withContext(`${where}: description`).not.toBe(command.description);
                    command.parameters.forEach((p, j) => {
                        expect(t.parameters[j].name).toBe(p.name);
                        expect(t.parameters[j].description).withContext(`${where} --${p.name}`).not.toBe(p.description);
                    });
                });
            });

            it('has the strings the engine added', () => {
                for (const key of ENGINE_KEYS) expect(pack[key]).withContext(key).toBeTruthy();
                expect(placeholders(pack['cli.run.timeout'])).toEqual(['{ms}']);
                expect(placeholders(pack['cli.run.prompt'])).toEqual(['{method}']);
                expect(placeholders(pack['cli.run.interactive'])).toEqual(['{what}']);
                expect(placeholders(pack['cli.validation.missing_required'])).toEqual(['{names}']);
            });
        });
    }

    it('keeps technical tokens untouched in translated option texts', () => {
        expect(deTranslations['cli.data.query.options.param.description']).toContain('--param id:number=5');
        expect(jaTranslations['cli.data.options.json.description']).toContain('--output json');
        expect(deTranslations['cli.data-explorer.messages.restricted_hint']).toContain('AS');
    });
});

describe('data-explorer in German', () => {
    let rig: Rig;
    afterEach(() => rig?.dispose());

    it('help shows the translated options and a failure is said in German, with the stable errorCode', async () => {
        rig = new Rig();
        rig.harness.registerProcessor(new CliHelpCommandProcessor());
        rig.harness.translator.addTranslations('de', deTranslations);
        rig.harness.translator.setLocale('de');
        // The help wraps a long description onto several lines: compare the words, not the line breaks
        const help = (await rig.run('help data query')).output.replace(/\s+/g, ' ');
        const oneLine = (text: string) => text.replace(/\s+/g, ' ');
        expect(help).toContain(oneLine(deTranslations['cli.data.query.description']));
        expect(help).toContain(oneLine(deTranslations['cli.data.options.source.description']));
        expect(help).toContain('--source');
        rig.on('POST', '/execute', json({ success: true, source: 'main', columns: [], rows: [], rowCount: 0, truncated: false, error: null }));
        const result = JSON.parse((await rig.run('data query --json')).stdout[0]);
        expect(result.errorCode).toBe('usage');
        expect(result.error).toBe(deTranslations['cli.data-explorer.messages.no_query']);
        rig.harness.translator.setLocale('en');
        expect(JSON.parse((await rig.run('data query --json')).stdout[0]).error).toBe(MESSAGES.no_query);
    });

    it('describe({ locale: "en" }) is English for an AI plugin, whatever the current language', async () => {
        rig = new Rig();
        rig.harness.translator.addTranslations('de', deTranslations);
        rig.harness.translator.setLocale('de');
        const tree = flatten(rig.harness.registry.describe({ locale: 'en' }));
        const query = tree.find((c) => c.path.join(' ') === 'data query')!;
        expect(query.description).toBe('Run a query (SQL, a MongoDB filter, a Redis command, an Elasticsearch request) and print the result');
        expect(query.parameters.find((p) => p.name === 'source')!.description).toContain('The data source');
    });
});
