import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CliOptions, ICliModule } from '@qodalis/cli-core';
import { PLUGINS, PluginData } from '../../../../data/plugins';

import { usersModule } from '@qodalis/cli-users';
import { guidModule } from '@qodalis/cli-guid';
import { regexModule } from '@qodalis/cli-regex';
import { textToImageModule } from '@qodalis/cli-text-to-image';
import { speedTestModule } from '@qodalis/cli-speed-test';
import { browserStorageModule } from '@qodalis/cli-browser-storage';
import { textModule } from '@qodalis/cli-text';
import { todoModule } from '@qodalis/cli-todo';
import { curlModule } from '@qodalis/cli-curl';
import { passwordGeneratorModule } from '@qodalis/cli-password-generator';
import { qrModule } from '@qodalis/cli-qr';
import { yesnoModule } from '@qodalis/cli-yesno';
import { serverLogsModule } from '@qodalis/cli-server-logs';
import { filesModule } from '@qodalis/cli-files';
import { snakeModule } from '@qodalis/cli-snake';
import { tetrisModule } from '@qodalis/cli-tetris';
import { game2048Module } from '@qodalis/cli-2048';
import { minesweeperModule } from '@qodalis/cli-minesweeper';
import { wordleModule } from '@qodalis/cli-wordle';
import { sudokuModule } from '@qodalis/cli-sudoku';
import { chartModule } from '@qodalis/cli-chart';
import { cronModule } from '@qodalis/cli-cron';
import { csvModule } from '@qodalis/cli-csv';
import { markdownModule } from '@qodalis/cli-markdown';
import { scpModule } from '@qodalis/cli-scp';
import { stopwatchModule } from '@qodalis/cli-stopwatch';
import { wgetModule } from '@qodalis/cli-wget';
import { jobsModule } from '@qodalis/cli-server-jobs';
import { aiModule } from '@qodalis/cli-ai';
import { dataExplorerModule } from '@qodalis/cli-data-explorer';
import { nanoModule } from '@qodalis/cli-nano';
import { htopModule } from '@qodalis/cli-htop';
import { datetimeModule } from '@qodalis/cli-datetime';
import { convertModule } from '@qodalis/cli-convert';
import { browserModule } from '@qodalis/cli-browser';
import { systemModule } from '@qodalis/cli-system';
import { debugModule } from '@qodalis/cli-debug';
import { serverModule } from '@qodalis/cli-server';

export const MODULE_MAP: Record<string, ICliModule> = {
    serverModule,
    nanoModule,
    htopModule,
    datetimeModule,
    convertModule,
    browserModule,
    systemModule,
    debugModule,
    dataExplorerModule,
    guidModule,
    regexModule,
    textToImageModule,
    speedTestModule,
    browserStorageModule,
    textModule,
    todoModule,
    curlModule,
    passwordGeneratorModule,
    qrModule,
    yesnoModule,
    serverLogsModule,
    filesModule,
    usersModule,
    snakeModule,
    tetrisModule,
    game2048Module,
    minesweeperModule,
    wordleModule,
    sudokuModule,
    chartModule,
    cronModule,
    csvModule,
    markdownModule,
    scpModule,
    stopwatchModule,
    wgetModule,
    jobsModule,
    aiModule,
};

/** The modules the Try It terminal of a plugin boots: its own and its `tryItDeps`. */
export function resolveTryItModules(plugin: PluginData): ICliModule[] {
    const mod = MODULE_MAP[plugin.moduleExport];
    const deps = (plugin.tryItDeps ?? [])
        .map((name) => MODULE_MAP[name])
        .filter(Boolean);
    return mod ? [mod, ...deps] : [];
}

@Component({
    standalone: false,
    selector: 'docs-plugin-detail',
    templateUrl: './plugin-detail.component.html',
})
export class PluginDetailComponent implements OnInit {
    plugin: PluginData | undefined;
    tryItModules: ICliModule[] = [];
    tryItOptions: CliOptions = {};

    constructor(
        private route: ActivatedRoute,
        private cdr: ChangeDetectorRef,
    ) {}

    ngOnInit(): void {
        this.route.params.subscribe((params) => {
            // Moving to another plugin reuses this component: render it
            // without a plugin first, so @if (plugin) destroys the whole
            // template and the Prism-highlighted code blocks and the <cli>
            // terminal are recreated with the new plugin's data. (The app is
            // zoneless: clearing it and setting the next one before change
            // detection runs would keep the old content.)
            if (this.plugin) {
                this.plugin = undefined;
                this.cdr.detectChanges();
            }

            this.plugin = PLUGINS.find((p) => p.id === params['pluginId']);
            if (this.plugin) {
                this.tryItModules = resolveTryItModules(this.plugin);
            }
            this.cdr.markForCheck();
        });
    }

    get installCommand(): string {
        return `npm install ${this.plugin?.npmPackage}`;
    }

    get usageSnippet(): string {
        if (!this.plugin) return '';
        return `import { ${this.plugin.moduleExport} } from '${this.plugin.moduleImport}';

// Angular: <cli [modules]="[${this.plugin.moduleExport}]" />
// React:   <Cli modules={[${this.plugin.moduleExport}]} />
// Vue:     <Cli :modules="[${this.plugin.moduleExport}]" />`;
    }

    get runtimeInstall(): string {
        return `pkg add ${this.plugin?.npmPackage}`;
    }

    /** `lang-de` → `de`, the value for `configure set system.language`. */
    get languageCode(): string {
        return this.plugin?.id.replace(/^lang-/, '') ?? '';
    }

    get hasTryIt(): boolean {
        return (
            this.plugin?.category !== 'language' &&
            this.tryItModules.length > 0
        );
    }
}
