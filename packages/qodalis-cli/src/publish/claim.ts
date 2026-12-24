import * as fs from 'fs';
import * as path from 'path';
import type { Context } from '../context';
import { QdError } from '../errors';
import { Claim, MeAnswer, StoreClient } from '../store/client';
import { claimSnippet } from './manifest';

/** The delay between the tries of a claim that follows an npm publish (npm's metadata and the store's check can lag). */
export const CLAIM_RETRY_DELAY_MS = 5000;
export const CLAIM_TRIES = 6;

const CODE_FAILURES = ['claim_code_missing', 'claim_code_mismatch'];
/** Right after an npm publish these can be lag too. */
const LAG_FAILURES = [...CODE_FAILURES, 'package_not_found'];

export const isCodeFailure = (error: unknown): error is QdError => error instanceof QdError && CODE_FAILURES.includes(error.storeCode ?? '');

export const sameCode = (a: string | undefined, b: string): boolean => a !== undefined && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The error for a claim the store refused because the published package lacks (or has another) claim code. */
export function claimCodeError(ctx: Context, error: QdError, pkg: string, code: string | undefined, afterPublish: boolean): QdError {
    const snippet = code ? claimSnippet(code) : '"qodalis": { "publisher": "<your claim code>" }';
    const server = error.message;
    if (afterPublish) {
        const what = error.storeCode === 'claim_code_mismatch' ? 'carries another claim code' : 'lacks the claim code';
        // The store reads npm's latest version; right after a publish it may still show the old one, so no "bump the version" advice.
        return new QdError('ECLAIM', `the version just published is on npm, but the store still sees a latest version of ${pkg} that ${what}`, {
            hint: `npm may still be updating: run \`${ctx.prog} publish --skip-npm\` in a minute; if it keeps failing, check that package.json in the published version has ${snippet}. Store says: ${server}`,
            storeCode: error.storeCode,
        });
    }
    return new QdError('ECLAIM', server, {
        hint: `Add ${snippet} to package.json, publish a new version, then run this again`,
        storeCode: error.storeCode,
    });
}

export interface ClaimOptions {
    /** `npm publish` just ran: the store may lag, so a few tries. */
    afterPublish: boolean;
    /** The account, when already known (saves a request when the claim code is needed for a message). */
    me?: MeAnswer;
}

/** POST /me/claims with retries right after a publish; claim-code failures become ECLAIM with the exact snippet. */
export async function claimPackage(ctx: Context, client: StoreClient, pkg: string, options: ClaimOptions): Promise<Claim> {
    const tries = options.afterPublish ? CLAIM_TRIES : 1;
    let waitingShown = false;
    for (let attempt = 1; ; attempt++) {
        try {
            return (await client.claim(pkg)).claim;
        } catch (error) {
            const lag = error instanceof QdError && LAG_FAILURES.includes(error.storeCode ?? '');
            if (options.afterPublish && lag && attempt < tries) {
                if (!waitingShown) {
                    waitingShown = true;
                    ctx.deps.stderr('waiting for npm to show the new version...\n');
                }
                ctx.debug(`claim of ${pkg} not accepted yet (${(error as QdError).storeCode}); retrying in ${CLAIM_RETRY_DELAY_MS / 1000} s`);
                await ctx.deps.sleep(CLAIM_RETRY_DELAY_MS);
                continue;
            }
            if (options.afterPublish && error instanceof QdError && error.storeCode === 'package_not_found') {
                throw new QdError(error.code, `the store cannot see ${pkg} on npm yet`, {
                    hint: `npm may still be updating: run \`${ctx.prog} publish --skip-npm\` in a minute. Store says: ${error.message}`,
                    storeCode: error.storeCode,
                });
            }
            if (isCodeFailure(error)) {
                const me = options.me ?? (await client.me().catch(() => undefined));
                throw claimCodeError(ctx, error, pkg, me?.claimCode, options.afterPublish);
            }
            throw error;
        }
    }
}

/**
 * Sets `qodalis.publisher` in `<dir>/package.json`, keeping the file's indentation (tabs, or the first indented line's spaces),
 * line endings and trailing newline; other fields of the `qodalis` block stay.
 */
export function writeClaimCode(dir: string, code: string): void {
    const file = path.join(dir, 'package.json');
    const text = fs.readFileSync(file, 'utf-8');
    const manifest = JSON.parse(text) as Record<string, unknown>;
    const indent = /^(\t+| +)\S/m.exec(text)?.[1] ?? '  ';
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const block = manifest.qodalis && typeof manifest.qodalis === 'object' && !Array.isArray(manifest.qodalis) ? (manifest.qodalis as Record<string, unknown>) : {};
    manifest.qodalis = { ...block, publisher: code };
    let out = JSON.stringify(manifest, null, indent);
    if (eol === '\r\n') out = out.replace(/\n/g, '\r\n');
    fs.writeFileSync(file, out + (/\r?\n$/.test(text) ? eol : ''));
}
