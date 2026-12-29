import { ICliModule, ICliTranslationService, ICliTranslationService_TOKEN, API_VERSION } from '@qodalis/cli-core';
import { roTranslations } from './lib/translations';
import { LIBRARY_VERSION } from './lib/version';

export { roTranslations } from './lib/translations';

export const langRoModule: ICliModule = {
    apiVersion: API_VERSION,
    name: '@qodalis/cli-lang-ro',
    version: LIBRARY_VERSION,
    description: 'Romanian language pack for Qodalis CLI',
    async onInit(context) {
        const translator = context.services.getRequired<ICliTranslationService>(ICliTranslationService_TOKEN);
        translator.addTranslations('ro', roTranslations);
    },
};
