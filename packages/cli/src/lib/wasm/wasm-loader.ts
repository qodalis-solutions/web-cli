import { ICliWasmAccelerator } from './types';
import { JsFallbackAccelerator } from './fallback';

/** Cached accelerator instance. */
let accelerator: ICliWasmAccelerator | null = null;

/** Whether initialization has been attempted. */
let initialized = false;

/** Whether the WASM module loaded successfully (vs JS fallback). */
let wasmLoaded = false;

/**
 * Attempt to load the WASM accelerator module.
 * Searches for the .wasm binary at common asset paths.
 * Falls back silently to JsFallbackAccelerator on failure.
 * Safe to call multiple times — only the first call performs the load.
 *
 * @param wasmUrl Optional explicit URL to the .wasm binary.
 */
export async function initWasmAccelerator(wasmUrl?: string): Promise<ICliWasmAccelerator> {
    if (initialized && accelerator) {
        return accelerator;
    }

    try {
        const binding = await import('./wasm-binding');
        const paths = binding.wasmCandidates(wasmUrl);
        const bytes = await binding.fetchWasmBinary(paths);
        await binding.instantiateWasm(bytes);
        accelerator = binding.createWasmAccelerator();
        wasmLoaded = true;
    } catch {
        accelerator = new JsFallbackAccelerator();
    }

    initialized = true;
    return accelerator;
}

/**
 * Synchronously return the cached accelerator.
 * If not yet initialized, creates a JsFallbackAccelerator immediately.
 * Intended for use in hot paths where async loading is not acceptable.
 */
export function getAccelerator(): ICliWasmAccelerator {
    if (!accelerator) {
        accelerator = new JsFallbackAccelerator();
    }
    return accelerator;
}

/**
 * Returns true if the WASM accelerator was loaded successfully.
 * Returns false if using the JS fallback.
 */
export function isWasmAccelerated(): boolean {
    return wasmLoaded;
}
