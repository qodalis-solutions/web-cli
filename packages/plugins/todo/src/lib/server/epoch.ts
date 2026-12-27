/**
 * Bumped by every write of this plugin (and by `todo use`): what was cached about the tasks of a server (refs for completion) is dropped
 * when the number changes.
 */
export const cacheEpoch = { n: 0 };
export const bumpCaches = (): void => {
    cacheEpoch.n++;
};
