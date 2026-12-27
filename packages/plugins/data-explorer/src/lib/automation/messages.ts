/**
 * Every sentence the data-explorer commands write, by id: the English text with `{name}` placeholders. The language
 * packs translate them under `cli.data-explorer.messages.<id>`; a language without the key shows this English text.
 * Technical tokens (`--json`, `--param`, `SELECT *`, `data-explorer use <name>`) stay as they are in every language.
 */
export const MESSAGES = {
    // Failures (the `error` of a failed command)
    statement_invalid: '--statement must be all or the number of a statement (from 0).',
    result_sets: 'The query returned {count} result sets: --output ndjson needs one (use --output json, or --statement <n>).',
    not_run: 'Not run.',
    no_query: 'No query: give the text (quoted), --file <path>, or pipe it in.',
    request_id_missing: 'Give the request id: data-explorer cancel <requestId>.',
    export_forbidden_source: "Exporting is not allowed on the source '{source}'.",
    format_invalid: '--format must be one of {formats}.',
    export_target: 'Give either a query (text, --file, or piped) or --object <name> to export.',
    out_or_stdout: 'Give --out or --stdout, not both.',
    files_unavailable_save: 'This host cannot save a file: use --out <path> (files plugin) or --stdout.',
    saved_not_found: 'No saved query named "{ref}".',
    saved_not_found_similar: 'No saved query named "{ref}". Similar names: {names}',
    saved_ambiguous: '"{ref}" matches {count} saved queries ({names}); use the id.',
    older_server_writes: 'This server does not preview writes, and this query is not clearly a read: it could change data at once. Run it again with --yes to confirm.',
    saved_ref_show: 'Give the name or id: data-explorer saved show <name|id>.',
    saved_name_missing: 'Give the name: data-explorer saved save <name> <query>.',
    any_source_language: '--any-source needs --language <language>.',
    saved_ref_update: 'Give the name or id: data-explorer saved update <name|id> [query].',
    saved_ref_delete: 'Give the name or id: data-explorer saved delete <name|id>.',
    delete_confirmation: 'Deleting "{name}" needs confirmation: run it again with --yes.',
    not_deleted: 'Not deleted.',
    saved_ref_run: 'Give the name or id: data-explorer saved run <name|id>.',
    saved_source_unknown: "The saved query is for the source '{source}', which this server does not have.",
    name_missing: 'Give the {terms} to use: data-explorer {command} <name>.',
    unknown_source: "Unknown data source: '{name}'. Available: {available}",
    unknown_object: "Unknown object: '{name}'",
    sort_field: '--sort needs a field: --sort name or --sort name:desc.',
    no_sources: 'No data sources available on the server.',
    not_installed: 'The data explorer is not installed on the server {server}.',
    deprecated_name: 'data-explorer is the old name of this command: use data.',
    no_source_chosen: 'No data source chosen.',
    source_required: 'The server has {count} data sources: pass --source <name> (or run `data-explorer use <name>`). Available: {available}',
    not_supported_server: '{what} is not supported by this server (it is older than this plugin).',
    not_supported_source: "{what} is not supported by the source '{source}'.",
    export_forbidden_results: "Exporting results (json, ndjson, csv) is not allowed on the source '{source}'; use --output table.",
    cancelled: 'Cancelled.',
    connection_failed: 'Request failed: {error}',
    files_read_unavailable: 'Reading a file needs the files plugin (@qodalis/cli-files).',
    files_write_unavailable: 'Writing a file needs the files plugin (@qodalis/cli-files).',
    file_not_found: 'No such file: {path}',
    file_unreadable: 'Cannot read: {path}',
    file_write_failed: 'Cannot write {path}: {error}',
    text_or_file: 'Give the query either as text or with --file, not both.',
    csv_rows_only: '--output csv is only for commands that return rows (query, browse, saved run).',
    unknown_server: 'Unknown server: {name}. Available: {available}',
    no_servers: 'No servers configured. Add servers to the CLI options.',

    format_with_json: '--format {format} prints a diagram for people: leave out --json and --output.',

    // What a person reads
    run_prompt: 'Run?',
    older_server_preview: 'This server does not preview writes: this query is not clearly a read and may change data.',
    delete_prompt: 'Delete the saved query "{name}"?',
    select_source_prompt: 'Select a data source:',
    cancel_sent: 'Cancel sent for {id}.',
    rows_exported_one: '1 row exported to {path}',
    rows_exported_other: '{count} rows exported to {path}',
    export_limit: 'The export reached the limit of {count} rows; there may be more.',
    no_saved_queries_match: 'No saved queries match "{query}".',
    no_saved_queries: 'No saved queries.',
    saved_saved: 'Saved "{name}" ({id}).',
    saved_updated: 'Updated "{name}" (version {version}).',
    saved_deleted: 'Deleted "{name}".',
    no_sources_listed: 'No data sources available on the server.',
    older_server: 'This server sent no capabilities: it is older than this plugin and offers queries and the schema only.',
    no_default_source: 'No default source.',
    no_default_source_hint: 'No default source (pass --source, or `data-explorer use <name>`).',
    default_source: 'Default source: {name}',
    no_objects_match: 'No {objects} match "{filter}".',
    no_objects: 'No {objects} found.',
    confirmation_needed: 'This request changes data and needs confirmation: run it again with --yes.',
    estimated_rows: ' (about {rows} rows)',
    source_read_only: 'The source is read-only: {error}',
    not_allowed: 'Not allowed: {error}',
    not_signed_in: 'Not signed in to the server: {error} (sign in with `login`).',
    rate_limited: 'Too many queries: {error} Wait a moment and try again.',
    query_timeout: 'The query took too long and was stopped: {error}',
    restricted_hint: 'This source restricts what may be read. Rewrite the query in a simpler form (name the columns, add AS before aliases), or ask an administrator.',
    masking_strict: 'masked (strict)',
    masking_results: 'masked (results only)',
    masking_off: 'masking off',
    source_masking: 'Masking on this source: {mode}.',
    missing_parameter: '{error} (give it with --param name=value).',
    version_conflict: 'The saved query was changed by someone else; read it again and retry (or pass the new --version).',
    single_statement: '{error} (this operation takes one statement).',
    relation_count_one: '1 relation',
    relation_count_other: '{count} relations',
    relations_found: '{count} {things}, {relations}',
    relations_found_truncated: 'first {shown} of {total} {things}, {relations}',
    relations_found_truncated_unknown: 'first {shown} {things} (there are more), {relations}',
    relations_more_hint: 'More: narrow it with --namespace or --q, or raise --limit (at most 500).',
    access_grants_hidden: 'Roles and raw grants are hidden: they are shown to people with the data:manage permission.',
    access_no_objects: 'The account has no privileges on any listed object.',
} as const;

export type MessageId = keyof typeof MESSAGES;

/** A sentence with its id and values: kept apart from the text so it is translated when it is printed. */
export interface I18nText {
    id: MessageId;
    params?: Record<string, string | number>;
}

export const MESSAGE_KEY_PREFIX = 'cli.data-explorer.messages.';

export function msg(id: MessageId, params?: Record<string, string | number>): I18nText {
    return { id, ...(params ? { params } : {}) };
}

/** The English text of a message with its values filled in. */
export function english(text: I18nText): string {
    return fill(MESSAGES[text.id], text.params);
}

function fill(text: string, params?: Record<string, string | number>): string {
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}
