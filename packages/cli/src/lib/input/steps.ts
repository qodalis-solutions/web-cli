import { CliStep, ICliInputReader } from '@qodalis/cli-core';
import { InputModeHost } from './input-mode';

/** The absolute buffer row of the cursor and how far it is from the top of the viewport (after pending writes were applied). */
async function cursorRow(host: InputModeHost): Promise<{ abs: number; inView: number }> {
    await new Promise<void>((done) => host.terminal.write('', done));
    const buffer = host.terminal.buffer.active;
    return { abs: buffer.baseY + buffer.cursorY, inView: buffer.cursorY };
}

/** Erase everything from the absolute row `from` down to the cursor and leave the cursor on `from`. */
async function eraseFrom(host: InputModeHost, from: number): Promise<void> {
    const { abs, inView } = await cursorRow(host);
    const up = abs - from;
    if (up < 0 || up > inView) return;
    host.terminal.write((up > 0 ? `\x1b[${up}A` : '') + '\r\x1b[J');
}

/** Delete the one row `from` (the step line) and leave the cursor where it was, one row higher content-wise. */
async function deleteRow(host: InputModeHost, from: number): Promise<void> {
    const { abs, inView } = await cursorRow(host);
    const up = abs - from;
    if (up < 0 || up > inView) return;
    host.terminal.write((up > 0 ? `\x1b[${up}A` : '') + '\r\x1b[M' + (up > 1 ? `\x1b[${up - 1}B` : '') + '\r');
}

/**
 * Ask the steps in order. A dim `Step n of m · title` line shows above each step and is erased
 * when the step is answered, so the screen ends as the list of `✔` lines. A step that resolves
 * `null` goes back to the previous shown step (its old answer stays in `values`); on the first
 * step, or when the command is aborted, the whole thing resolves `null`.
 */
export async function runSteps(
    reader: ICliInputReader,
    host: InputModeHost,
    steps: CliStep[],
): Promise<Record<string, unknown> | null> {
    const values: Record<string, unknown> = {};
    const starts: number[] = [];
    let aborted = false;
    const subscription = host.onAbort?.subscribe(() => {
        aborted = true;
    });
    try {
        let index = 0;
        for (;;) {
            const shown = steps.filter((s) => !s.when || s.when({ ...values }));
            if (index >= shown.length) return { ...values };
            const step = shown[index];
            const row = (await cursorRow(host)).abs;
            host.terminal.write(`\x1b[2m\r\x1b[2KStep ${index + 1} of ${shown.length} \u00B7 ${step.title}\x1b[0m\r\n`);
            const answer = await step.ask(reader, { ...values });
            if (aborted) return null;
            if (answer === null) {
                if (index === 0) {
                    await deleteRow(host, row);
                    return null;
                }
                await eraseFrom(host, starts[index - 1] ?? row);
                index--;
                continue;
            }
            values[step.name] = answer;
            await deleteRow(host, row);
            starts[index] = row;
            index++;
        }
    } finally {
        subscription?.unsubscribe();
    }
}
