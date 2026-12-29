import { ICliModule, ICliTranslationService, ICliTranslationService_TOKEN, API_VERSION } from '@qodalis/cli-core';
import { ptTranslations } from './lib/translations';
import { LIBRARY_VERSION } from './lib/version';

export { ptTranslations } from './lib/translations';

export const langPtModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-lang-pt',
    version: LIBRARY_VERSION,
    description: 'Portuguese language pack for Qodalis CLI',
    async onInit(context) {
        const translator = context.services.getRequired<ICliTranslationService>(ICliTranslationService_TOKEN);
        translator.addTranslations('pt', ptTranslations);
    },
};
