export enum DataExplorerLanguage {
    Sql = 'sql',
    Json = 'json',
    Shell = 'shell',
    Graphql = 'graphql',
    Redis = 'redis',
    Elasticsearch = 'elasticsearch',
}

export enum DataExplorerOutputFormat {
    Table = 'table',
    Json = 'json',
    Csv = 'csv',
    Raw = 'raw',
}

export interface DataExplorerTemplate {
    name: string;
    query: string;
    description?: string;
    parameters?: Record<string, unknown>;
}

export interface DataExplorerParameterDescriptor {
    name: string;
    description?: string;
    required?: boolean;
    defaultValue?: unknown;
}

export interface DataExplorerSourceInfo {
    name: string;
    description: string;
    language: DataExplorerLanguage;
    defaultOutputFormat: DataExplorerOutputFormat;
    templates: DataExplorerTemplate[];
    parameters: DataExplorerParameterDescriptor[];
    /** The server refuses queries that write (servers from 1.0.0-beta.25). */
    readOnly?: boolean;
    /** How the source's mask and drop rules apply; present only when the source has such rules. */
    masking?: 'strict' | 'results' | 'off';
    /** False when the caller may not export results (json/csv output). */
    canExport?: boolean;
    /** What the source is (workbench servers). */
    kind?: DataExplorerKind;
    /** What the source calls its things (workbench servers). */
    terms?: DataExplorerTerms;
    /** What the source can do; absent on an older server, which then offers today's features only. */
    capabilities?: Partial<DataExplorerCapabilities>;
    maxRows?: number;
}

export type DataExplorerKind = 'relational' | 'document' | 'keyvalue' | 'search' | 'other';

export interface DataExplorerTerms {
    object: 'table' | 'collection' | 'key' | 'index' | 'object' | (string & {});
    field: 'column' | 'field' | (string & {});
    namespace?: 'schema' | 'database';
}

export interface DataExplorerCapabilities {
    objects: boolean;
    describe: boolean;
    browse: false | 'page' | 'cursor';
    browseSort: boolean;
    count: boolean;
    explain: boolean;
    cancel: 'database' | 'request';
    multipleResults: boolean;
    parameters: boolean;
    export: boolean;
    savedQueries: boolean;
    manageSavedQueries: boolean;
    /** The source can list the relations between its objects (servers with the diagram routes). */
    relations?: boolean;
    /** The source can report who it connects as and what that account may do. */
    access?: boolean;
}

/** Why a server refused a query (`errorCode`); newer servers may send others. */
export type DataExplorerErrorCode =
    | 'forbidden'
    | 'rate_limited'
    | 'read_only'
    | 'object_not_allowed'
    | 'unknown_source'
    | 'masked_column'
    | 'cancelled'
    | 'timeout'
    | 'confirmation_required'
    | 'single_statement'
    | 'not_supported'
    | 'unknown_object'
    | 'duplicate_request';

export interface DataExplorerResult {
    success: boolean;
    source: string;
    language: DataExplorerLanguage;
    defaultOutputFormat: DataExplorerOutputFormat;
    executionTime: number;
    columns: string[] | null;
    rows: unknown[][] | Record<string, unknown>[];
    rowCount: number;
    truncated: boolean;
    error: string | null;
    /** The query as the server ran it, when it changed it (a mixed-case name quoted: `"Users"` for `Users`). */
    executedQuery?: string;
    /** Why the server refused the query (shown with a hint for some codes). */
    errorCode?: DataExplorerErrorCode | (string & {});
    columnTypes?: (string | null)[];
    affectedRows?: number;
    /** Every result set, in order (workbench servers); the fields above describe the first. */
    results?: DataExplorerResultSet[];
    /** Notices of the run ("3 rows affected"). */
    messages?: string[];
    /** The writes the server wants confirmed (`errorCode: 'confirmation_required'`). */
    confirmation?: DataExplorerConfirmation;
}

export interface DataExplorerResultSet {
    columns: string[] | null;
    columnTypes?: (string | null)[];
    rows: unknown[][] | Record<string, unknown>[];
    rowCount: number;
    truncated: boolean;
    affectedRows?: number;
    statement?: string;
    executionTime: number;
    /** Set on a statement that did not run (a script stopped before it, or it failed). */
    error?: string | null;
}

export interface DataExplorerConfirmation {
    /** Send it back as `confirmationToken` to run the request (single use, expires after 5 minutes). */
    token?: string;
    statements: { statement: string; kind: string; object?: string; estimatedRows?: number }[];
}

export interface DataExplorerObject {
    name: string;
    namespace?: string;
    label: string;
    type: string;
    subtype?: string;
    rows?: number;
}

export interface DataExplorerObjectsPage {
    source: string;
    items: DataExplorerObject[];
    total?: number;
    nextCursor?: string;
}

export interface DataExplorerField {
    name: string;
    type: string;
    nullable?: boolean;
    key?: 'primary' | 'unique' | 'foreign';
    default?: string;
    references?: { object: string; field: string };
    masked?: boolean;
}

export interface DataExplorerIndex {
    name: string;
    fields: string[];
    unique: boolean;
    primary: boolean;
    type?: string;
}

export interface DataExplorerReference {
    name?: string;
    fields: string[];
    object: string;
    referencedFields: string[];
}

export interface DataExplorerProperty {
    name: string;
    value: string;
}

export interface DataExplorerObjectDetails {
    source: string;
    object: DataExplorerObject;
    fields: DataExplorerField[];
    indexes: DataExplorerIndex[];
    references: DataExplorerReference[];
    properties: DataExplorerProperty[];
    /** A few rows of the object (masked like any query). */
    sample?: DataExplorerResultSet;
}

export interface DataExplorerBrowseResult extends DataExplorerResultSet {
    page?: number;
    size: number;
    total?: number;
    nextCursor?: string;
}

export interface DataExplorerPlanNode {
    label: string;
    detail?: string;
    cost?: number;
    rows?: number;
    properties?: DataExplorerProperty[];
    children: DataExplorerPlanNode[];
}

export interface DataExplorerPlan {
    source: string;
    format: 'tree' | 'text';
    plan?: DataExplorerPlanNode;
    text?: string;
    raw?: unknown;
}

export interface DataExplorerSavedQuery {
    id: string;
    name: string;
    description?: string;
    source: string | null;
    language?: string;
    query: string;
    parameters?: Record<string, unknown>;
    shared: boolean;
    ownerId?: string;
    ownerName?: string;
    /** ISO 8601. */
    createdAt?: string;
    /** ISO 8601. */
    updatedAt?: string;
    version?: number;
}

export interface DataExplorerSchemaColumn {
    name: string;
    type: string;
    nullable: boolean;
    primaryKey: boolean;
}

export interface DataExplorerSchemaTable {
    name: string;
    type: string;
    columns: DataExplorerSchemaColumn[];
}

export interface DataExplorerSchemaResult {
    source: string;
    tables: DataExplorerSchemaTable[];
}

// ── Relations (diagram) and access ──────────────────────────────────

export interface DataExplorerRelationField {
    name: string;
    type: string;
    key?: 'primary' | 'unique' | 'foreign';
    nullable?: boolean;
}

export interface DataExplorerRelationObject {
    name: string;
    namespace?: string;
    label?: string;
    type: string;
    fields: DataExplorerRelationField[];
    /** How many fields were left out of `fields` (the server keeps at most 60). */
    moreFields?: number;
}

export interface DataExplorerRelation {
    name?: string;
    from: { object: string; fields: string[] };
    to: { object: string; fields: string[] };
    onDelete?: string;
    onUpdate?: string;
}

/** `GET /relations`. `total` is absent on servers older than 2026-12-27. */
export interface DataExplorerRelationsResult {
    source: string;
    truncated: boolean;
    total?: number;
    objects: DataExplorerRelationObject[];
    relations: DataExplorerRelation[];
}

export type DataExplorerAccessLevel = 'all' | 'some' | 'none' | 'unknown';
export type DataExplorerAccessFlag = 'yes' | 'no' | 'unknown';

/** `GET /access`. `grantsHidden` is absent on servers older than 2026-12-27. */
export interface DataExplorerAccessResult {
    source: string;
    account: { name: string; host?: string; database?: string; superuser?: boolean };
    roles?: string[];
    server: { product: string; version: string };
    readOnlySource: boolean;
    summary: { read: DataExplorerAccessLevel; write: DataExplorerAccessLevel; ddl: DataExplorerAccessFlag; admin: DataExplorerAccessFlag };
    objects: { items: { object: string; namespace?: string; privileges: string[] }[]; total: number };
    grants?: string[];
    grantsHidden?: boolean;
    notes: string[];
}
