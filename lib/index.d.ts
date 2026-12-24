export type EnvMap = Record<string, string | undefined>;

export interface TypeSpec {
  readonly baseType: string;
  readonly args: readonly string[];
  readonly hasArguments?: boolean;
  readonly error?: string | null;
}

export interface SchemaRule {
  key: string;
  type: string;
  typeSpec?: TypeSpec;
  enumValues?: string[];
  required: boolean;
  description: string;
  pattern: RegExp | null;
  lineNumber?: number;
  defaultValue: string | undefined;
  allowEmpty: boolean;
  deprecated: boolean;
  deprecatedReason: string;
  minLength?: number;
  maxLength?: number;
  sensitive?: boolean;
}

export interface RequireIfCondition {
  type: 'require-if' | 'forbidden-if';
  sourceKey: string;
  expectedValue: string;
  targetKey: string;
  reason: string;
  lineNumber?: number;
}

export interface PresenceCondition {
  type: 'require-if-missing' | 'require-if-present' | 'mutually-exclusive';
  sourceKey: string;
  targetKey: string;
  reason: string;
  lineNumber?: number;
}

export interface RequireOneOfCondition {
  type: 'require-one-of';
  keys: string[];
  reason: string;
  lineNumber?: number;
}

export type ConditionalRule = RequireIfCondition | PresenceCondition | RequireOneOfCondition;
export const SCHEMA_CONDITIONS: unique symbol;
export interface Schema {
  [key: string]: SchemaRule;
  [SCHEMA_CONDITIONS]?: ConditionalRule[];
}

export class EnvParseError extends Error {
  code: string;
  line?: number;
  key?: string;
}

export class SchemaParseError extends Error {
  code: string;
  line?: number;
  key?: string;
}

export interface ParseEnvOptions {
  allowDuplicates?: boolean;
  expandVariables?: boolean;
}

export interface ParseSchemaOptions {
  validateDefaults?: boolean;
  maxPatternLength?: number;
}

export interface EnvLine {
  key: string;
  value: string;
  lineNumber: number;
  endLineNumber: number;
  quote?: '\'' | '"' | null;
}

export function isValidEnvKey(key: unknown): key is string;
export function parseEnvContent(content: string, options?: ParseEnvOptions): EnvMap;
export function parseEnvLines(content: string, options?: ParseEnvOptions): EnvLine[];
export function parseEnvFile(filePath: string, options?: ParseEnvOptions): EnvMap;
export function parseSchemaContent(content: string, options?: ParseSchemaOptions): Schema;
export function parseSchemaFile(filePath: string, options?: ParseSchemaOptions): Schema;
export function getConditions(schema: Schema): ConditionalRule[];
export function cloneSchema(schema: Schema): Schema;
export function serializeSchema(schema: Schema): string;

export const SUPPORTED_TYPES: readonly string[];
export const RESULT_CODES: {
  readonly OK: 'OK';
  readonly MISSING_REQUIRED: 'MISSING_REQUIRED';
  readonly OPTIONAL_NOT_SET: 'OPTIONAL_NOT_SET';
  readonly EMPTY_VALUE: 'EMPTY_VALUE';
  readonly EMPTY_ALLOWED: 'EMPTY_ALLOWED';
  readonly INVALID_TYPE: 'INVALID_TYPE';
  readonly INVALID_SCHEMA: 'INVALID_SCHEMA';
  readonly INVALID_DEFAULT: 'INVALID_DEFAULT';
  readonly INVALID_PATTERN: 'INVALID_PATTERN';
  readonly PATTERN_MISMATCH: 'PATTERN_MISMATCH';
  readonly LENGTH_TOO_SHORT: 'LENGTH_TOO_SHORT';
  readonly LENGTH_TOO_LONG: 'LENGTH_TOO_LONG';
  readonly DEFAULT_DECLARED: 'DEFAULT_DECLARED';
  readonly DEPRECATED: 'DEPRECATED';
  readonly CONDITION_REQUIRED: 'CONDITION_REQUIRED';
  readonly CONDITION_FORBIDDEN: 'CONDITION_FORBIDDEN';
  readonly UNKNOWN_KEY: 'UNKNOWN_KEY';
  readonly EMPTY_SCHEMA: 'EMPTY_SCHEMA';
};

export type CoreResultCode = (typeof RESULT_CODES)[keyof typeof RESULT_CODES];
export type SecretResultCode =
  | 'SECRET_PLACEHOLDER'
  | 'SECRET_JWT_SHORT'
  | 'SECRET_SHORT'
  | 'SECRET_LOW_ENTROPY'
  | 'SECRET_PROD_LOCALHOST'
  | 'SECRET_PROD_TEST_CREDENTIAL'
  | 'SECRET_PROD_INSECURE_HTTP'
  | 'SECRET_PEM_KEY'
  | 'SECRET_EMPTY';
export type ResultCode = CoreResultCode | SecretResultCode;
export type RuleKind = 'rule' | 'conditional' | 'strict' | 'secret' | 'schema';
export type Severity = 'info' | 'warning' | 'error';

export interface ValidationResult {
  key: string;
  type: string;
  required: boolean;
  value?: string | undefined;
  pass: boolean;
  reason: string;
  code: ResultCode;
  ruleKind: RuleKind;
  severity?: Severity;
  keys?: string[];
  lineNumber?: number;
}

export interface ValidateOptions {
  strict?: boolean;
  includeValues?: boolean;
  warnEmptySchema?: boolean;
  allowUnknown?: boolean | Iterable<string>;
  ignoreKeys?: Iterable<string>;
}

export interface SecretWarningOptions {
  schema?: Schema;
  warnEmptySensitive?: boolean;
}

export function validate(env: EnvMap, schema: Schema, options?: ValidateOptions): ValidationResult[];
export function validateKey(env: EnvMap, rule: SchemaRule, options?: ValidateOptions): ValidationResult;
export function validateDefault(rule: SchemaRule): string | null;
export function validateSchema(schema: Schema): ValidationResult[];
export function resolveEnv(env: EnvMap, schema: Schema): EnvMap;
export function checkType(value: string, type: string): string | null;
export function parseTypeSpec(type: string): TypeSpec;
export function validateTypeSpec(type: string, value?: string): string | null;
export function testPattern(pattern: unknown, value: unknown): boolean;

export function isEmpty(value: unknown): boolean;
export function isNumber(value: unknown): boolean;
export function isInteger(value: unknown): boolean;
export function isBoolean(value: unknown): boolean;
export function isUrl(value: unknown): boolean;
export function isUri(value: unknown, allowedProtocols?: string | string[]): boolean;
export function isEmail(value: unknown): boolean;
export function isPort(value: unknown): boolean;
export function isJson(value: unknown): boolean;
export function isHostname(value: unknown): boolean;
export function isIp(value: unknown, version?: 'v4' | 'v6' | '4' | '6' | 4 | 6): boolean;
export function isUuid(value: unknown): boolean;
export function isDuration(value: unknown): boolean;
export function isSemver(value: unknown): boolean;
export function isBase64(value: unknown): boolean;
export function isHex(value: unknown): boolean;

export interface PresetDescription {
  name: string;
  description: string;
  keys: string[];
}

export function presetNames(): string[];
export function describePresets(): PresetDescription[];
export function presetMetadata(): PresetDescription[];
export function schemaFromPreset(name: unknown): string | null;

export function secretWarnings(env: EnvMap, options?: SecretWarningOptions): ValidationResult[];
export function shannonEntropy(value: unknown): number;

export interface ResultSummary {
  valid: boolean;
  passed: number;
  warnings: number;
  failed: number;
  total: number;
}

export interface SanitizedResult {
  key: string;
  type: string;
  required: boolean;
  pass: boolean;
  severity: Severity;
  code?: ResultCode;
  ruleKind?: RuleKind;
  line?: number;
  lineNumber?: number;
  reason: string;
}

export type ReportableResult = ValidationResult | SanitizedResult;

export interface FormatOptions {
  color?: boolean;
  quiet?: boolean;
  onlyFailures?: boolean;
  maxColumnWidth?: number;
  pretty?: boolean;
  env?: Record<string, string | undefined>;
  stream?: { isTTY?: boolean };
  failOnWarnings?: boolean;
}

export function summarizeResults(results: readonly ReportableResult[], options?: Pick<FormatOptions, 'failOnWarnings'>): ResultSummary;
export function sanitizeResult(result: ReportableResult): SanitizedResult;
export function sanitizeResults(results: readonly ReportableResult[]): SanitizedResult[];
export function formatJson(results: readonly ReportableResult[], options?: FormatOptions): string;
export function formatJsonError(error: Error | string, code?: string): string;
export function formatResults(results: readonly ReportableResult[], options?: FormatOptions): string;
export function formatSummary(results: readonly ReportableResult[], options?: FormatOptions): string;
export function formatCompact(results: readonly ReportableResult[], options?: FormatOptions): string;
export function formatGithubAnnotations(results: readonly ReportableResult[], options?: FormatOptions): string;
export function sanitizeTerminalText(text: unknown): string;

export function starterSchema(): string;
export function looksLikeJson(value: unknown): boolean;
export function inferType(key: string, value: unknown): string;
export function schemaFromEnv(env: EnvMap, options?: { defaultRequired?: boolean }): string;

export function isDebugEnabled(): boolean;
export function redactError(error: unknown, context?: string): string;
export function debugCaught(error: unknown, context?: string): void;

export interface CheckOptions extends ValidateOptions, SecretWarningOptions {
  secrets?: boolean;
  secretWarnings?: boolean;
  failOnWarnings?: boolean;
}

export interface CheckResult {
  valid: boolean;
  summary: ResultSummary;
  results: SanitizedResult[];
}

export function check(env: EnvMap, schema: Schema, options?: CheckOptions): CheckResult;
export function checkFiles(envPath: string, schemaPath: string, options?: CheckOptions & ParseEnvOptions & ParseSchemaOptions): CheckResult;
