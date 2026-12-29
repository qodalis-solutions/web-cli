import { ICliModule, ICliTranslationService, ICliTranslationService_TOKEN, API_VERSION } from '@qodalis/cli-core';
import { itTranslations } from './lib/translations';
import { LIBRARY_VERSION } from './lib/version';

export { itTranslations } from './lib/translations';

export const langItModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-lang-it',
    version: LIBRARY_VERSION,
    description: 'Italian language pack for Qodalis CLI',
    async onInit(context) {
        const translator = context.services.getRequired<ICliTranslationService>(ICliTranslationService_TOKEN);
        translator.addTranslations('it', itTranslations);
    },
};
