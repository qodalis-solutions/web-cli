import type {
    ICliModule,
    ICliCommandProcessor,
    ICliExecutionContext,
    CliProcessCommand,
} from '@qodalis/cli-core';
import { ICliFileTransferService_TOKEN, joinShellWords } from '@qodalis/cli-core';
import { ElectronFileTransferService } from './services/electron-file-transfer.service';
import { ElectronClipboardService } from './services/electron-clipboard.service';
import { API_VERSION, LIBRARY_VERSION } from './version';

/**
 * Command processor that overrides the built-in `open` command to use
 * Electron's `shell.openExternal()` instead of `window.open()`.
 *
 * It is sealed and does not set `extendsProcessor`: an extension only merges sub-commands into the command it
 * extends, so it would never replace `open`, and an unsealed `open` registered after this module (the browser
 * plugin, from a preset) would replace it.
 */
const electronOpenProcessor: ICliCommandProcessor = {
    command: 'open',
    description: 'Open a URL in the system default browser',
    acceptsRawInput: true,
    metadata: { module: 'browser', sealed: true },
    parameters: [
        {
            name: 'url',
            description: 'The URL to open',
            required: true,
            type: 'string',
        },
    ],
    async processCommand(command: CliProcessCommand, context) {
        const input = joinShellWords(command.value ?? '') || command.args['url'];
        if (!input) {
            context.writer.writeError('Usage: open <url>');
            return;
        }
        // Like the built-in `open`: `example.com` means `https://example.com`
        const url = /^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`;

        try {
            await window.electronCliApi.openExternal(url);
            context.writer.writeln(`Opened ${url} in default browser`);
        } catch (err: any) {
            context.writer.writeError(`Failed to open URL: ${err.message}`);
        }
    },
};

/**
 * Electron integration module for the Qodalis CLI engine.
 *
 * Registers Electron-native implementations for:
 * - File transfer (native dialogs + real filesystem)
 * - Clipboard (Electron clipboard API)
 * - `open` command (shell.openExternal)
 *
 * Usage:
 * ```ts
 * import { electronModule } from '@qodalis/electron-cli';
 *
 * const engine = new CliEngine(container, options);
 * engine.registerModule(electronModule);
 * engine.start();
 * ```
 */
export const electronModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/electron-cli',
    version: LIBRARY_VERSION,
    description: 'Electron-native file transfer, clipboard, and shell integration',

    services: [
        {
            provide: ICliFileTransferService_TOKEN,
            useValue: new ElectronFileTransferService(),
        },
    ],

    processors: [electronOpenProcessor],

    async onInit(context: ICliExecutionContext) {
        // Replace clipboard with Electron-native implementation
        (context as any).clipboard = new ElectronClipboardService();
    },
};
