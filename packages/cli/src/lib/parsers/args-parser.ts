import {
    ICliCommandProcessor,
    ICliCommandParameterDescriptor,
} from '@qodalis/cli-core';
import { ParsedArg } from './command-parser';

export class CliArgsParser {
    /**
     * The text of every option value as typed, by name and alias (repeated flags give a list). Bare flags have none.
     */
    public static collectRaw(
        args: ParsedArg[],
        processor: ICliCommandProcessor,
    ): Record<string, string | string[]> {
        const result: Record<string, string | string[]> = {};
        for (const arg of args) {
            if (arg.raw === undefined) continue;
            const parameter = processor.parameters?.find(
                (p) => p.name === arg.name || p.aliases?.some((a) => a === arg.name),
            );
            const names = parameter ? [parameter.name, ...(parameter.aliases ?? [])] : [arg.name];
            for (const name of names) {
                const previous = result[name];
                // A repeatable option is always a list, also when it was given once
                if (previous === undefined) result[name] = parameter?.repeatable ? [arg.raw] : arg.raw;
                else result[name] = Array.isArray(previous) ? [...previous, arg.raw] : [previous, arg.raw];
            }
        }
        return result;
    }

    public static convertToRecord(
        args: ParsedArg[],
        processor: ICliCommandProcessor,
    ): Record<string, any> {
        const result: Record<string, any> = {};

        const updateParamValue = (
            parameter: ICliCommandParameterDescriptor,
            value: any,
        ) => {
            result[parameter.name] = value;
            parameter.aliases?.forEach((alias) => {
                result[alias] = value;
            });
        };

        args.forEach((arg) => {
            const parameter = processor.parameters?.find(
                (p) =>
                    p.name === arg.name ||
                    p.aliases?.some((a) => a === arg.name),
            );

            if (parameter) {
                let value = arg.value;

                switch (parameter.type) {
                    case 'array': {
                        const previousValue = Array.isArray(
                            result[parameter.name],
                        )
                            ? result[parameter.name]
                            : [];
                        value = [...previousValue, arg.value];
                        break;
                    }
                    case 'string':
                        // A string option is text: never a number, whatever it looks like
                        value = arg.raw !== undefined ? arg.raw : arg.value;
                        break;
                    case 'boolean':
                        value =
                            value === true ||
                            value === 'true' ||
                            value === '1' ||
                            value === 'yes' ||
                            value === 'y' ||
                            value === 1;
                        break;
                    default:
                        value = arg.value;
                        break;
                }
                if (parameter.repeatable && parameter.type !== 'array') {
                    // A repeatable option collects every value it was given (one element when given once)
                    const previous = result[parameter.name];
                    value = [...(Array.isArray(previous) ? previous : []), value];
                }
                updateParamValue(parameter, value);
            } else {
                result[arg.name] = arg.value;
            }
        });

        return result;
    }
}
