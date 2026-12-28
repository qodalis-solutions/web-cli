import {
    ICliCommandChildProcessor,
    ICliCommandProcessor,
    ICliCommandProcessorRegistry,
    ICliSpinner,
    isLazyCommand,
} from '@qodalis/cli-core';

/** A load that takes longer than this shows the spinner. */
export const LAZY_SPINNER_DELAY_MS = 150;

/** The command as a person types it: its parents' names and its own (`server jobs`). */
export function commandPathOf(processor: ICliCommandProcessor): string {
    const words: string[] = [];
    for (let p: ICliCommandProcessor | undefined = processor; p; p = (p as ICliCommandChildProcessor).parent) {
        words.unshift(p.command);
    }
    return words.join(' ');
}

/**
 * The real processor for `processor` (see `ICliCommandProcessorRegistry.resolveProcessor`). While a lazy command loads
 * for more than 150 ms the spinner shows; it is hidden again when the load ends, whether it worked or not, and never
 * shown for a load that ends sooner. Rejects when the load does.
 */
export async function resolveWithSpinner(
    registry: ICliCommandProcessorRegistry,
    processor: ICliCommandProcessor,
    spinner: ICliSpinner | undefined,
    delayMs: number = LAZY_SPINNER_DELAY_MS,
): Promise<ICliCommandProcessor> {
    if (!isLazyCommand(processor)) return processor;
    let shown = false;
    const timer = spinner
        ? setTimeout(() => {
              if (spinner.isRunning) return;
              shown = true;
              spinner.show();
          }, delayMs)
        : undefined;
    try {
        return await registry.resolveProcessor(processor);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (shown) spinner?.hide();
    }
}
