import { TemplateVars } from './types';
import { WEB_API_VERSION } from '../../web-api';

export function versionTemplate(vars: TemplateVars): string {
    return `// Automatically generated during build
export const LIBRARY_VERSION = '${vars.version}';
export const API_VERSION = ${WEB_API_VERSION};
`;
}
