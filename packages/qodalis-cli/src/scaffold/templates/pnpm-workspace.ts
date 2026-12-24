export function pnpmWorkspaceTemplate(): string {
    return `# pnpm runs dependency build scripts only when they are allowed; tsup (web plugins) and vite/vitest (Console and server plugins) need esbuild's.
# It also makes the generated folder its own workspace root, so pnpm reads this file.
allowBuilds:
  esbuild: true
onlyBuiltDependencies:
  - esbuild
`;
}
