import { ICliModule, ICliTranslationService, ICliTranslationService_TOKEN, API_VERSION } from '@qodalis/cli-core';
import { jaTranslations } from './lib/translations';
import { LIBRARY_VERSION } from './lib/version';

export { jaTranslations } from './lib/translations';

export const langJaModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-lang-ja',
    version: LIBRARY_VERSION,
    description: 'Japanese language pack for Qodalis CLI',
    async onInit(context) {
        const translator = context.services.getRequired<ICliTranslationService>(ICliTranslationService_TOKEN);
        translator.addTranslations('ja', jaTranslations);
    },
};
