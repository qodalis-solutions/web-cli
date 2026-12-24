import { mdText } from './escape';
import { TemplateVars } from './types';

export function readmeTemplate(vars: TemplateVars): string {
    const fence = '`'.repeat(3);
    return `# ${vars.packageName}

${mdText(vars.description)}

## Installation

${fence}bash
packages add ${vars.packageName}
${fence}

## Usage

${fence}bash
${vars.name}
${fence}

## Development

${fence}bash
npm install
npm run build
${fence}

## Build

Builds two outputs:
- **Module** (CJS + ESM): \`dist/public-api.js\` and \`dist/public-api.mjs\`
- **IIFE bundle**: \`dist/umd/index.global.js\` (for browser runtime loading)
`;
}
