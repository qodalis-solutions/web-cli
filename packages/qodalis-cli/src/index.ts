// The Node version guard must be the first import: it runs before any other module loads and exits on an old Node.
import './node-guard';
import { run } from './main';

export * from './api';

// The bin wrapper: the only place that calls process.exit.
if (require.main === module) {
    run(process.argv.slice(2)).then(
        (code) => process.exit(code),
        (error) => {
            console.error(error instanceof Error ? error.message : String(error));
            process.exit(1);
        },
    );
}
