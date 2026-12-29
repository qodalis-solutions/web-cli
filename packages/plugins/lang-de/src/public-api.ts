import { ICliModule, ICliTranslationService, ICliTranslationService_TOKEN, API_VERSION } from '@qodalis/cli-core';
import { deTranslations } from './lib/translations';
import { LIBRARY_VERSION } from './lib/version';

export { deTranslations } from './lib/translations';

export const langDeModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-lang-de',
    version: LIBRARY_VERSION,
    description: 'German language pack for Qodalis CLI',
    async onInit(context) {
        const translator = context.services.getRequired<ICliTranslationService>(ICliTranslationService_TOKEN);
        translator.addTranslations('de', deTranslations);
    },
};
