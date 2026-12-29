import { Component, HostListener, ViewChild, effect, inject } from '@angular/core';
import { CliLogLevel, CliPanelThemeChange, ICliModule } from '@qodalis/cli-core';
import { CliPanelComponent, CliPanelOptions } from '@qodalis/angular-cli';
import { PanelRefService } from './services/panel-ref.service';
import { ThemeService, ThemeMode } from './services/theme.service';
import { TranslateService } from '@ngx-translate/core';
import { LANGUAGES, Language, DEFAULT_LANG, LANG_STORAGE_KEY } from './data/languages';
import { loadLanguagePacks } from './lang-packs';

@Component({
    standalone: false,
    selector: 'app-root',
    templateUrl: './app.component.html',
    styleUrls: ['./app.component.sass'],
})
export class AppComponent {
    title = 'Qodalis CLI';

    readonly theme = inject(ThemeService);
    private panel?: CliPanelComponent;

    /** The panel renders once the language packs are in, after the first view check. */
    @ViewChild(CliPanelComponent)
    set panelComponent(panel: CliPanelComponent | undefined) {
        this.panel = panel;
        this.panelRef.panel = panel ?? null;
        this.syncPanelTheme();
    }

    /** The site's theme as the panel last had it, so the two don't echo each other. */
    private panelTheme = panelThemeOf(this.theme.mode());

    languages = LANGUAGES;
    currentLang: Language;
    langDropdownOpen = false;

    constructor(
        private translate: TranslateService,
        private panelRef: PanelRefService,
    ) {
        // The panel follows the site's theme button
        effect(() => this.syncPanelTheme(this.theme.mode()));

        const browserLangPrefix = navigator.language?.split('-')[0];
        const supportedCodes = LANGUAGES.map((l) => l.code);
        const storedLang = localStorage.getItem(LANG_STORAGE_KEY);

        let langCode: string;
        if (storedLang && supportedCodes.includes(storedLang)) {
            langCode = storedLang;
        } else if (supportedCodes.includes(browserLangPrefix)) {
            langCode = browserLangPrefix;
        } else {
            langCode = DEFAULT_LANG;
        }

        this.translate.use(langCode);
        this.currentLang = LANGUAGES.find((l) => l.code === langCode) || LANGUAGES[0];
    }

    switchLang(lang: Language): void {
        this.translate.use(lang.code);
        this.currentLang = lang;
        localStorage.setItem(LANG_STORAGE_KEY, lang.code);
        this.langDropdownOpen = false;
    }

    toggleLangDropdown(): void {
        this.langDropdownOpen = !this.langDropdownOpen;
    }

    /** The site's theme reaches the panel, unless the panel already has it. */
    private syncPanelTheme(mode: ThemeMode = this.theme.mode()): void {
        const theme = panelThemeOf(mode);
        if (!this.panel || theme === this.panelTheme) return;
        this.panelTheme = theme;
        this.panel.setTheme(theme);
    }

    /**
     * A theme picked in the panel's own picker: the site follows it. A terminal
     * theme (Dracula, Nord, ...) stays in the panel and the site takes its scheme.
     */
    onPanelThemeChange(change: CliPanelThemeChange): void {
        const mode: ThemeMode =
            change.theme === 'auto'
                ? 'system'
                : change.theme === 'light' || change.theme === 'dark'
                  ? change.theme
                  : change.scheme;
        this.panelTheme = panelThemeOf(mode);
        this.theme.setMode(mode);
    }

    /** Label key of the theme button: names the current mode. */
    themeLabel(mode: ThemeMode): string {
        return `nav.theme.${mode}`;
    }

    @HostListener('document:click')
    @HostListener('document:keydown.escape')
    closeLangDropdown(): void {
        this.langDropdownOpen = false;
    }

    modules: ICliModule[] = [];

    /** The terminal is created once the plugins and language packs (lazy chunks) are in. */
    modulesReady = false;

    readonly cliLanguagePacks = Promise.all([
        import('./plugin-modules').then((m) => m.pluginModules),
        loadLanguagePacks(),
    ]).then(([plugins, packs]) => {
        this.modules = [...plugins, ...packs];
        this.modulesReady = true;
    });

    options: CliPanelOptions = {
        logLevel: CliLogLevel.DEBUG,
        position: 'right',
        isHidden: true,
        theme: panelThemeOf(this.theme.mode()),
    };
}

/** The panel's name for the site's theme mode. */
function panelThemeOf(mode: ThemeMode): 'auto' | 'light' | 'dark' {
    return mode === 'system' ? 'auto' : mode;
}
