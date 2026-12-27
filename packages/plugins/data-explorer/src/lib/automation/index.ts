import { ICliCommandChildProcessor } from '@qodalis/cli-core';
import {
    browseCommand,
    countCommand,
    describeCommand,
    objectsCommand,
    schemaCommand,
    sourcesCommand,
    useCommand,
} from './cmd-schema';
import { cancelCommand, exportCommand, explainCommand, queryCommand } from './cmd-query';
import { savedCommand } from './cmd-saved';
import { accessCommand, relationsCommand } from './cmd-relations';

/** The sub-commands of `data` (and its old name `data-explorer`): every operation of the server's data explorer API, scriptable. */
export function automationCommands(): ICliCommandChildProcessor[] {
    return [
        sourcesCommand,
        useCommand,
        schemaCommand,
        objectsCommand,
        describeCommand,
        browseCommand,
        countCommand,
        queryCommand,
        explainCommand,
        cancelCommand,
        exportCommand,
        relationsCommand,
        accessCommand,
        savedCommand,
    ];
}
