import {
    ITerminalInitOnlyOptions,
    ITerminalOptions,
    ITheme,
} from '@xterm/xterm';
import { CliIcon } from './icons';
import { CliServerConfig } from './server';
import type { CliLook } from '../utils/look';

/**
 * Represents a package source for the CLI package manager
 */
export interface CliPackageSource {
    /**
     * The name of the source, e.g. 'local', 'unpkg', 'jsdelivr'
     */
    name: string;

    /**
     * The base URL for fetching package files, e.g. 'http://localhost:3000/'
     */
    url: string;

    /**
     * The kind of source.
     * - 'registry': npm-compatible registry with search API (e.g. npmjs.org, Verdaccio)
     * - 'file': static file server, packages are discovered by probing known paths
     * - 'marketplace': a plugin marketplace (base URL, e.g. 'https://plugins.qodalis.com/'):
     *   the catalog `pkg browse`, `search`, `info`, `add`, `check` and `update` read;
     *   bundles are still downloaded from the file sources
     * @default 'file'
     */
    kind?: 'registry' | 'file' | 'marketplace';
}

/**
 * Represents a log level for the CLI
 */
export enum CliLogLevel {
    None = 0,
    DEBUG = 1,
    LOG = 2,
    INFO = 3,
    WARN = 4,
    ERROR = 5,
}

/**
 * How the CLI reports its startup.
 */
export interface CliBootOptions {
    /**
     * Report each boot step (terminal, services, servers, modules) in the
     * terminal while the CLI starts. When `false`, a spinner is shown instead.
     * Users can override it with `configure set system.bootLogs false`.
     * @default true
     */
    showLogs?: boolean;

    /**
     * Keep the boot report on screen after startup instead of clearing it
     * when the terminal is ready. Warnings and errors are kept either way.
     * @default false
     */
    keepLogs?: boolean;

    /**
     * Steps taking at least this many milliseconds are highlighted as slow.
     * @default 500
     */
    slowStepMs?: number;
}

/**
 * The name and icon an application ships the CLI under. Anything left out
 * keeps Qodalis CLI's; `version` stays Qodalis CLI's, and so do the copyright
 * line and the docs link of the legacy look's welcome banner.
 */
export interface CliBranding {
    /**
     * The product name: the welcome banner (modern look: "RateBell CLI 3.7.0 ·
     * type help to start" instead of "Qodalis CLI ..."; legacy look: "Welcome to
     * RateBell CLI", shown instead of the Qodalis CLI art), the panel's title and
     * the startup log.
     * `version` adds it to the Qodalis CLI details.
     * @default 'Web CLI' (panel title 'CLI')
     */
    name?: string;

    /**
     * The panel's icon (header and hide tab) instead of the terminal glyph:
     * an image URL (http(s), a path, or a `data:image` URL).
     */
    icon?: string;
}

/**
 * Options for the CLI
 */
export type CliOptions = Record<string, any> & {
    /**
     * How the CLI reports its startup (boot log, spinner).
     */
    boot?: CliBootOptions;

    /**
     * The name and icon the CLI shows (welcome banner, panel title, startup
     * log); defaults to Qodalis CLI's.
     */
    branding?: CliBranding;

    /**
     * Terminal colors set by the host: `'dark'`, `'light'`, `'auto'`, a terminal
     * theme name or a {@link CliPanelTheme} (its `terminal`). It is the default:
     * a theme the user applies with the `theme` command wins over it until
     * `theme reset`. In a panel, this is the panel's `theme`.
     */
    theme?: CliPanelThemeInput;

    /**
     * The look of the CLI: `'modern'` (default) is the refreshed one, `'legacy'`
     * is the 3.6 look. A look the user picked with `configure set system.look`
     * wins over this option.
     */
    look?: CliLook;

    /**
     * How completion candidates are offered while typing: `'popover'` (default) is a
     * small list at the cursor; `'list'` is the 3.6 behaviour, a printed listing on Tab.
     */
    suggestions?: 'popover' | 'list';

    /**
     * Custom terminal options
     */
    terminalOptions?: ITerminalOptions & ITerminalInitOnlyOptions;

    /**
     * The minimum log level to display
     */
    logLevel?: CliLogLevel;

    /**
     * Custom package sources for the package manager.
     * Built-in sources (unpkg, jsdelivr) are always available.
     */
    packageSources?: {
        /**
         * Name of the primary source. Defaults to 'unpkg'.
         */
        primary?: string;

        /**
         * Additional custom sources
         */
        sources?: CliPackageSource[];

        /**
         * The plugin marketplace `pkg` reads (built in: `qodalis`,
         * `https://plugins.qodalis.com/`). A URL replaces it with another
         * (private) marketplace; `false` turns the built-in one off, and `pkg`
         * then works from npm and the CDNs only.
         */
        marketplace?: string | false;

        /**
         * Refuse packages the marketplace does not list (and refuse installs
         * while the marketplace is unreachable). By default an unlisted package
         * installs by its full name with a warning.
         * @default false
         */
        marketplaceOnly?: boolean;
    };

    /**
     * Servers the user links from the terminal (`server add`): `true` (default),
     * `false` (no linking: `server add` is refused and linked servers are not
     * restored), or `{ allowedOrigins }` to accept only servers whose origin
     * matches one of them (`https://*.example.com`; `*` matches within the host
     * name). Host servers (`servers`) can never be removed or replaced from the
     * terminal.
     */
    userServers?: boolean | { allowedOrigins: string[] };

    /**
     * Remote CLI servers to connect to.
     * Commands from each server are discovered and registered as proxy processors.
     */
    servers?: CliServerConfig[];

    /**
     * Draw server output icons (output v2: status dots, checks, badges) with
     * ASCII characters (`+`, `x`, `!`, `*`, `->`) instead of Unicode glyphs,
     * for fonts without them.
     * @default false
     */
    asciiIcons?: boolean;

    /**
     * Whether the `eval` / `js` / `calc` command is enabled.
     * Disabled by default because it runs arbitrary JavaScript via `eval()`
     * in the host page context — a security risk in multi-tenant or
     * user-facing deployments.
     * @default false
     */
    allowEval?: boolean;
};

/**
 * Represents a package that can be installed
 */
export interface Package {
    /**
     * The name of the package
     */
    name: string;

    /**
     * The global name used to access the package
     */
    globalName?: string;

    /**
     * The version of the package
     */
    version: string;

    /**
     * The unpkg url to the package
     */
    url: string;

    /**
     * The dependencies for the module
     */
    dependencies?: Package[];

    /**
     * Subresource integrity of the bundle (`sha384-<base64>`), recorded by the
     * marketplace and checked at install. Startup loads the bundle with this
     * `integrity` attribute, so a changed bundle is refused by the browser.
     */
    integrity?: string;
}

/**
 * The standard categories of `help`: `shell` and `settings` come first, the others follow alphabetically by their
 * display name. A type only: the display names and the order live in the help renderer.
 */
export type CliCommandCategory =
    | 'shell'
    | 'settings'
    | 'files'
    | 'text'
    | 'network'
    | 'encoding'
    | 'generators'
    | 'datetime'
    | 'browser'
    | 'system'
    | 'server'
    | 'productivity'
    | 'games';

/**
 * Represents command processor metadata
 */
export type CliProcessorMetadata = Record<string, any> & {
    /**
     * If true, the processor is sealed and cannot be replaced or removed.
     * Sealed processors can still be extended (wrapped) by processors with `extendsProcessor = true`.
     */
    sealed?: boolean;

    /**
     * The command's text is code or other literal input (`eval`): the engine
     * passes the whole line as typed, without operators (`|`, `;`, `&&`,
     * `>`) or expansion of `$(...)`, `$VAR`, braces and wildcards, so
     * `eval [1,2].map(x => x * 2)` keeps its `=>`, `*` and `${...}`.
     */
    literalInput?: boolean;

    /**
     * If true, the processor requires the server to be running
     */
    requireServer?: boolean;

    /**
     * The processor is the terminal UI of the server command of the same name: it runs that command (as
     * `<server>:<name>`) and renders its answer. The server's bare name then belongs to it on purpose, so the CLI
     * does not report the server command as hidden.
     */
    extendsServerCommand?: boolean;

    /**
     * The connected server the command runs on (server commands); help names it.
     */
    server?: string;

    /**
     * The category `help` lists the command under: one of the standard {@link CliCommandCategory} ids, or any other
     * string (listed under that string). A command without one is listed under the name of the module that provides it.
     */
    module?: CliCommandCategory | (string & {});

    /**
     * An icon to display for the processor
     */
    icon?: CliIcon | string;

    /**
     * The minimum required version of @qodalis/cli-core for this processor.
     * If the installed core version is lower, the processor will be skipped during boot.
     */
    requiredCoreVersion?: string;

    /**
     * The minimum required version of @qodalis/cli for this processor.
     * If the installed CLI version is lower, the processor will be skipped during boot.
     */
    requiredCliVersion?: string;

    /**
     * If true, the command requires a signed-in user. Enforced by a
     * core guard that activates when an auth module registers an
     * `ICliAuthorizationService` (e.g. `@qodalis/cli-users`); without one the
     * flag is informational.
     */
    requireAuth?: boolean;

    /**
     * The signed-in user must belong to at least one of these groups
     * (e.g. `['admin']`). Implies `requireAuth`. Enforced like `requireAuth`.
     */
    requiredGroups?: string[];

    /**
     * The signed-in user must hold **all** of these permissions
     * (e.g. `['users:create']`), granted through their groups (roles).
     * Implies `requireAuth`. Enforced like `requireAuth`.
     */
    requiredPermissions?: string[];

    /**
     * If true, the processor is hidden from the help command listing.
     * The command still works when typed directly and `help <command>` still shows its details.
     */
    hidden?: boolean;
};

/**
 * Represents a state configuration for the CLI processor
 */
export type CliStateConfiguration = {
    /**
     * The initial state for the processor
     */
    initialState: Record<string, any>;

    /**
     * The store identifier for the processor, if any
     * @remarks If the store identifier is not set, the processor command name is used
     */
    storeName?: string;

    /**
     * Save the state after every change, so `persist()` does not have to be
     * called. Changes made in the same tick are saved together.
     * @default false
     */
    autoPersist?: boolean;

    /**
     * Version of the state's shape. When the saved state has an older
     * version, `migrate` converts it while it is loaded. Saved state without
     * a version counts as version 0.
     */
    version?: number;

    /**
     * Convert saved state of version `fromVersion` to the current
     * {@link version}. The result is merged over `initialState`.
     */
    migrate?: (state: CliState, fromVersion: number) => CliState;

    /**
     * Apply changes saved by other tabs and terminals of the same browser.
     * @default true
     */
    syncAcrossTabs?: boolean;

    /**
     * Where the state lives:
     * - `'global'`: saved in the browser and shared by every terminal and tab
     *   (each save merges the keys it changed, so terminals changing
     *   different keys never overwrite each other).
     * - `'user'`: like `'global'`, but saved separately for each signed-in
     *   user (signed out, the state is shared); it switches when the user
     *   signs in or out.
     * - `'session'`: this terminal only, in memory; never saved or shared.
     * @default 'global'
     */
    scope?: CliStateScope;
};

/** See {@link CliStateConfiguration.scope}. */
export type CliStateScope = 'global' | 'user' | 'session';

/** Options of a state store (see {@link CliStateConfiguration}). */
export type CliStateStoreOptions = Pick<
    CliStateConfiguration,
    'autoPersist' | 'version' | 'migrate' | 'syncAcrossTabs' | 'scope'
>;

export type CliState = Record<string, any>;

/**
 * Position of the CLI panel relative to the viewport edge.
 * - `'bottom'` — anchored to the bottom (default)
 * - `'top'` — anchored to the top
 * - `'left'` — anchored to the left (vertical layout)
 * - `'right'` — anchored to the right (vertical layout)
 * - `'floating'` — a draggable, resizable window (below 640 px of viewport
 *   width the panel is docked at the bottom instead)
 */
export type CliPanelPosition = 'bottom' | 'top' | 'left' | 'right' | 'floating';

/** A rectangle in viewport pixels (the floating panel's place and size). */
export interface CliPanelRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

/**
 * Alignment of the hidden-mode tab along its viewport edge.
 * - `'start'` — left for horizontal panels, top for vertical panels
 * - `'center'` — centered along the edge (default)
 * - `'end'` — right for horizontal panels, bottom for vertical panels
 */
export type CliPanelHideAlignment = 'start' | 'center' | 'end';

/**
 * Configuration for the CLI panel component.
 */
export interface CliPanelConfig {
    /**
     * Whether the CLI should be collapsed by default.
     * @default true
     */
    isCollapsed?: boolean;

    /**
     * Whether the panel starts hidden (showing only the small tab/arrow).
     * @default false
     */
    isHidden?: boolean;

    /**
     * Position of the panel relative to the viewport.
     * @default 'bottom'
     */
    position?: CliPanelPosition;

    /**
     * Initial size (px) of the panel when its position is `'floating'`; a
     * rectangle the user dragged or resized and that was saved wins over it.
     * @default { width: 720, height: 420 }
     */
    floating?: { width?: number; height?: number };

    /**
     * Whether the close button is shown.
     * @default true
     */
    closable?: boolean;

    /**
     * Whether the panel can be resized by dragging.
     * @default true
     */
    resizable?: boolean;

    /**
     * Whether the hide button is shown. When hidden, the panel collapses
     * to a small tab at the viewport edge.
     * @default true
     */
    hideable?: boolean;

    /**
     * Alignment of the hide tab along the panel's viewport edge.
     * For bottom/top: 'start' = left, 'center', 'end' = right.
     * For left/right: 'start' = top, 'center', 'end' = bottom.
     * @default 'center'
     */
    hideAlignment?: CliPanelHideAlignment;

    /**
     * When true, the panel's chrome (header, border, background) automatically
     * syncs its colors with the active terminal theme. CSS custom properties
     * are derived from the xterm theme and applied as inline styles.
     * @default false
     */
    syncTheme?: boolean;

    /**
     * The look of the panel and of every terminal in it:
     * - `'dark'` (default) or `'light'`: the built-in palettes
     * - `'auto'`: light or dark, following the system's `prefers-color-scheme`
     * - the name of a terminal theme (`'dracula'`, `'nord'`, ... see `theme list`):
     *   the terminals use it and the panel's colors are derived from it
     * - a {@link CliPanelTheme}: a base palette with your own colors, font and corners
     *
     * Changing it while the panel is open restyles the panel and its terminals, so a
     * host can pass its own light/dark setting through. It is the default: a theme
     * the user applies with the `theme` command wins over it (and restyles the
     * panel) until `theme reset`.
     * @default 'dark'
     */
    theme?: CliPanelThemeInput;

    /**
     * The look of the CLI: `'modern'` (default) is the refreshed one, `'legacy'`
     * is the 3.6 look. The panel hands it to the engine of every pane. A look the user picked with `configure set system.look`
     * wins over this option.
     */
    look?: CliLook;

    /**
     * Whether the panel offers a theme picker (a header button, and a Theme group
     * in the ⋮ menu of a narrow panel): Auto, Light, Dark, Custom (the user's own
     * colors, from color pickers) and the terminal themes.
     * A pick restyles the panel and its terminals, is remembered for the next
     * visit and is reported to the host (`themeChange`). Turn it off when the
     * panel has a fixed brand theme.
     * @default true
     */
    themePicker?: boolean;

    /**
     * A Send key button in the header (in the ⋮ menu of a narrow panel), for the
     * keys phone keyboards lack: a list of the prompt's shortcuts (Ctrl+C, Ctrl+L,
     * Ctrl+A/E, Ctrl+U/K/W, Esc, Tab, ↑/↓ history, ...), "Ctrl + key" for any
     * other one (the next letter typed gets Ctrl), and the keys of the full-screen
     * command running (an editor's Save and Exit).
     * @default true
     */
    sendKeys?: boolean;
}

/** The built-in panel palettes. */
export type CliPanelColorScheme = 'light' | 'dark';

/** The colors of the theme picker's Custom choice (`#rrggbb`). */
export interface CliPanelCustomColors {
    /** Background of the terminals and the panel. */
    background: string;
    /** Text of the terminals and the panel. */
    foreground: string;
    /** Cursor, selection, active tab and highlights. */
    accent: string;
}

/** A theme picked in the panel's theme picker, reported to the host. */
export interface CliPanelThemeChange {
    /**
     * `'auto'`, `'light'`, `'dark'`, the name of a terminal theme (`'dracula'`, ...)
     * or `'custom'` for colors the user chose.
     */
    theme: string;
    /** The user's colors, when `theme` is `'custom'`. */
    colors?: CliPanelCustomColors;
    /** Whether the panel is now light or dark, for hosts that follow it. */
    scheme: CliPanelColorScheme;
}

/** What {@link CliPanelConfig.theme} accepts. */
export type CliPanelThemeInput =
    CliPanelColorScheme | 'auto' | (string & {}) | CliPanelTheme;

/** Colors of the panel's chrome (header, tabs, menus, hide tab). Any CSS color. */
export interface CliPanelColors {
    /** Panel background behind the terminals. */
    background: string;
    /** Header, tab bar and menus. */
    headerBackground: string;
    border: string;
    text: string;
    /** Labels, inactive tabs and icons. */
    textSecondary: string;
    /** Active tab, focus rings and highlights. */
    accent: string;
    /** Buttons and menu items under the pointer. */
    hoverBackground: string;
    /** Buttons while pressed, the selected menu item. */
    activeBackground: string;
    /** Destructive menu items and error states. */
    danger: string;
    /** Shadow of the panel, menus and the hide tab (a CSS box-shadow color). */
    shadow: string;
}

/** A custom panel theme. Every field is optional; unset ones come from `base`. */
export interface CliPanelTheme {
    /**
     * The palette this theme starts from. With a `terminal` theme and no base, it is
     * chosen from the terminal's background (light or dark).
     * @default 'dark'
     */
    base?: CliPanelColorScheme | 'auto';
    /**
     * Terminal colors: a terminal theme name (`'dracula'`) or xterm theme colors.
     * Defaults to the base palette's terminal theme.
     */
    terminal?: string | ITheme;
    /**
     * Panel colors. Unset colors come from the base palette, or are derived from
     * `terminal` when it is given.
     */
    colors?: Partial<CliPanelColors>;
    /** Font of the panel's chrome (the terminal font is `terminalOptions.fontFamily`). */
    fontFamily?: string;
    /** Corner radius of buttons, tabs and menus, e.g. `'4px'`; `'0'` for square corners. */
    radius?: string;
}
