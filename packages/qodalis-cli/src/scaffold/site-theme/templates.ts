import type { SiteThemeAnswers } from '../names';

const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';

/** The name of the theme's own block: its type is `<theme id>:note`. */
const TYPE_NAME = 'note';

/** The engine range a new theme is made for (the `engine` field of theme.json). */
export const ENGINE_RANGE = '^3.1.0';

export function siteThemeFiles(a: SiteThemeAnswers): Record<string, string> {
    const blockType = `${a.name}:${TYPE_NAME}`;
    const cls = `qs-x-${a.name}-${TYPE_NAME}`;
    const files: Record<string, string> = {};

    files['package.json'] = json({
        name: a.packageName,
        version: '1.0.0',
        description: a.description,
        keywords: ['qodalis-site-theme'],
        qodalis: { kind: 'site-theme' },
        license: 'MIT',
        files: ['theme.json', 'screenshots', 'assets', 'css', ...(a.withScript ? ['js'] : []), 'blocks', 'parts', 'pages', 'sections'],
        scripts: {
            check: 'site-engine theme check .',
            pack: 'site-engine theme pack . --out .',
            preview: 'site-engine theme preview . --out .preview',
        },
        devDependencies: { '@qodalis/site-engine': ENGINE_RANGE },
    });

    files['theme.json'] = json({
        api: 1,
        id: a.name,
        name: a.title,
        version: '1.0.0',
        author: a.author,
        description: a.description,
        license: 'MIT',
        engine: ENGINE_RANGE,
        tokens: {
            colors: { background: '#ffffff', surface: '#f4f6f4', text: '#16201a', muted: '#4f5f55', primary: '#1f6f4a', primaryText: '#ffffff', border: '#dbe3dd' },
            darkMode: 'auto',
            darkColors: { background: '#0e1511', surface: '#16201a', text: '#e8f0ea', muted: '#a3b5a9', primary: '#6fd3a0', primaryText: '#08140d', border: '#25332b' },
            fontBody: 'system-sans',
            fontHeading: 'system-sans',
            scale: 'regular',
            radius: 12,
            containerWidth: 1120,
            buttonStyle: 'solid',
            buttons: 'pill',
            shadow: 'sm',
            density: 'normal',
            headingWeight: 700,
        },
        schemes: [
            {
                id: 'sand',
                name: 'Sand',
                tokens: { colors: { background: '#fffdf8', surface: '#f7f1e6', text: '#241d12', muted: '#62573f', primary: '#8a5a12', primaryText: '#ffffff', border: '#e7dcc6' } },
            },
        ],
        css: ['css/theme.css'],
        ...(a.withScript ? { js: ['js/theme.js'] } : {}),
        blocks: [
            {
                type: blockType,
                name: 'Note',
                category: a.title,
                icon: 'megaphone',
                description: 'A highlighted note with a text and an optional button.',
                template: `blocks/${TYPE_NAME}.html`,
                fields: [
                    { name: 'title', label: 'Title', type: 'string', required: true, maxLength: 120 },
                    { name: 'body', label: 'Text', type: 'markdown' },
                    { name: 'tone', label: 'Tone', type: 'select', options: [{ value: 'info', label: 'Info' }, { value: 'warn', label: 'Warning' }], default: 'info' },
                    { name: 'cta', label: 'Button link', type: 'link' },
                ],
            },
        ],
        parts: ['header', 'footer'],
        pages: ['home'],
        defaults: { header: 'header', footer: 'footer', home: 'home' },
    });

    files[`blocks/${TYPE_NAME}.html`] =
        `<div class="${cls}-body" data-tone="{{tone}}">\n` +
        (a.withScript ? `    <button type="button" class="${cls}-close" data-note-close aria-label="Dismiss">&times;</button>\n` : '') +
        `    <h3>{{title}}</h3>\n` +
        `    {{#if body}}<div class="${cls}-text">{{md body}}</div>{{/if}}\n` +
        `    {{#if cta}}<p><a class="qs-btn qs-btn-primary" href="{{link cta}}">Learn more</a></p>{{/if}}\n` +
        `</div>\n`;

    files['css/theme.css'] =
        `/* the look of ${a.title}: the engine's stylesheet comes first, this one restyles it with the tokens as CSS variables */\n` +
        `.${cls}{border:1px solid var(--qs-border);border-radius:var(--qs-radius);padding:1.25rem;background:var(--qs-surface);position:relative}\n` +
        `.${cls} [data-tone="warn"]{border-left:4px solid #b3400a;padding-left:1rem}\n` +
        (a.withScript ? `.${cls}-close{position:absolute;top:.5rem;right:.75rem;border:0;background:none;color:var(--qs-muted);font-size:1.5rem;line-height:1;cursor:pointer}\n` : '');

    if (a.withScript) {
        files['js/theme.js'] =
            `// A classic script (no modules, no inline script), loaded with "defer". It reaches blocks through data-* attributes.\n` +
            `(function () {\n` +
            `    document.addEventListener('click', function (event) {\n` +
            `        var button = event.target instanceof Element ? event.target.closest('[data-note-close]') : null;\n` +
            `        var note = button ? button.closest('.${cls}') : null;\n` +
            `        if (note) note.hidden = true;\n` +
            `    });\n` +
            `})();\n`;
    }

    files['parts/header.json'] = json({
        kind: 'header',
        name: 'Simple header',
        document: {
            version: 1,
            blocks: [
                {
                    id: 'hd',
                    type: 'container',
                    settings: { direction: 'row', align: 'center', justify: 'between', wrap: false },
                    children: [
                        { id: 'hd-logo', type: 'logo', settings: {} },
                        { id: 'hd-menu', type: 'menu', settings: { menu: 'header', layout: 'bar', align: 'right' } },
                    ],
                },
            ],
        },
    });

    files['parts/footer.json'] = json({
        kind: 'footer',
        name: 'Minimal footer',
        document: {
            version: 1,
            blocks: [
                {
                    id: 'ft',
                    type: 'container',
                    settings: { direction: 'row', align: 'center', justify: 'between', wrap: true },
                    children: [
                        { id: 'ft-menu', type: 'menu', settings: { menu: 'footer', layout: 'inline', align: 'left' } },
                        { id: 'ft-text', type: 'richText', settings: { body: `Made with ${a.title}`, align: 'left', width: 'normal' } },
                    ],
                },
            ],
        },
    });

    files['pages/home.json'] = json({
        name: 'Home',
        description: `The home page of ${a.title}: a hero and a note.`,
        slug: '/',
        document: {
            version: 1,
            blocks: [
                { id: 'h1', type: 'hero', settings: { title: `Welcome to ${a.title}`, text: 'Edit this page in the site builder, or change the theme files and check them again.' } },
                {
                    id: 's1',
                    type: 'section',
                    settings: { background: 'none', width: 'normal', padding: 'medium' },
                    children: [
                        {
                            id: 'n1',
                            type: blockType,
                            settings: { title: 'A note from the theme', body: 'This block is **yours**: see `blocks/note.html`.', tone: 'info' },
                            children: [],
                        },
                    ],
                },
            ],
        },
    });

    files['.gitignore'] = `node_modules/\n.preview/\n*.zip\n`;
    files['README.md'] = readme(a);
    return files;
}

function readme(a: SiteThemeAnswers): string {
    return `# ${a.title}

${a.description}

A theme for the Qodalis site builder, made with \`qd init --kind site-theme\`. The package is \`${a.packageName}\`.

## Layout

| Path | What it is |
|---|---|
| \`theme.json\` | The manifest: id \`${a.name}\`, tokens (colours, fonts, radius...), colour schemes, blocks, parts, pages |
| \`blocks/note.html\` | The template of the theme's own block \`${a.name}:note\` (a small template language: \`{{field}}\`, \`{{md field}}\`, \`{{link field}}\`, \`{{#if}}\`, \`{{#each}}\`) |
| \`css/theme.css\` | The stylesheet, added after the engine's own; no \`@import\`, \`url()\` only to files of this package |
${a.withScript ? '| `js/theme.js` | A classic script, loaded with `defer`; no inline script. A theme with scripts is flagged "Contains scripts" in the Plugin store |\n' : ''}| \`parts/\` | Header and footer designs |
| \`pages/\` | Ready pages a new site can start from |
| \`screenshots/cover.png\` | The cover, **1600x1000**; replace the placeholder with a screenshot of your theme |

Fonts: this theme uses the system font stack, so there are no font files. To ship a font, add \`fonts/<file>.woff2\`, list it in \`theme.json\` and add its licence text under \`licenses/\`. Only the folders above are allowed in a theme.

## Work on it

\`\`\`bash
npm install            # the engine, @qodalis/site-engine
npm run check          # validate the theme: errors and warnings with file and line (also: qd doctor)
npm run preview        # build a static preview into .preview/
npm run pack           # write ${a.name}-1.0.0.zip
\`\`\`

\`npm run check\` must report no errors before the theme can be uploaded or published. Fix warnings too: they are things a site would notice (low contrast, a picture without alt text).

## Use it without publishing

Upload the \`.zip\` from \`npm run pack\` in the Qodalis Console: **Site > Themes > Upload**.

## Publish it to the Plugin store

\`\`\`bash
qd login               # once: sign in to the Plugin store
qd publish --dry-run   # runs the theme check and the package checks, publishes nothing
qd publish             # checks the theme, publishes the npm package and submits it to the Plugin store
\`\`\`

\`qd publish\` refuses a theme that has errors. Raise \`version\` in both \`package.json\` and \`theme.json\` (they must agree) for every release.
${a.withScript ? '\nThe theme has a script. In the Plugin store a theme with scripts from a publisher that is not verified waits for a moderator before it is listed.\n' : ''}`;
}
