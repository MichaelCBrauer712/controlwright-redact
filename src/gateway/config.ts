import { ENTITY_TYPES, type EntityType } from '../core/index.js';

/**
 * What a firm writes to describe a system the gateway may read from. The file is checked as untrusted input: the
 * gateway only ever sends GET requests, only to the host named in baseUrl, and only to the paths listed here.
 */

export type FieldMode = 'keep' | 'drop' | 'scan' | EntityType;

export interface FieldRule {
  /**
   * Where the rule applies. A bare key name ("ssn") matches that key at any depth. A dotted path ("accounts.owner")
   * matches that path, where arrays are not counted. "*" stands for any one key and "**" for any number of keys.
   */
  path: string;
  mode: FieldMode;
}

export interface ParamConfig {
  name: string;
  description: string;
  type: 'string' | 'number' | 'boolean';
  in: 'path' | 'query';
  required?: boolean;
  enum?: string[];
  /**
   * The parameter takes a token from an earlier result (for example [ACCOUNT_3]) and the gateway swaps it for the real
   * value on this computer before the request is made. The value is the entity type the token must have.
   */
  handle?: EntityType;
}

export interface OperationConfig {
  id: string;
  description: string;
  /** Path under baseUrl, with {name} where a path parameter goes. */
  path: string;
  params: ParamConfig[];
  /** Rules that apply to this operation first. */
  fields: FieldRule[];
  /** Dotted path of the part of the response to return, for systems that wrap the data. Default is the whole body. */
  resultPath?: string;
}

export type AuthConfig = { type: 'none' } | { type: 'bearer' } | { type: 'header'; header: string };

export interface SystemConfig {
  id: string;
  title: string;
  baseUrl: string;
  auth: AuthConfig;
  operations: OperationConfig[];
  /** Rules for every operation of this system, after the operation's own. */
  fields: FieldRule[];
  /** What happens to a text field no rule covers. Default scan, which runs the full detection on it. */
  defaultMode: 'scan' | 'keep' | 'drop';
}

export interface GatewayConfig {
  version: 1;
  /** Phrases that are never masked as names, such as the firm and its staff. */
  allowlist: string[];
  /** Industry profiles to switch on. */
  profiles: string[];
  systems: SystemConfig[];
}

export class ConfigError extends Error {}

const ID_RE = /^[a-z][a-z0-9_]{0,23}$/;
const PARAM_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const TYPE_SET = new Set<string>(ENTITY_TYPES);
const LIMITS = { systems: 20, operations: 60, params: 12, rules: 300, allow: 2000 };

function obj(v: unknown, where: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ConfigError(`${where} must be an object.`);
  return v as Record<string, unknown>;
}

function str(v: unknown, where: string, max = 400): string {
  if (typeof v !== 'string' || !v.trim()) throw new ConfigError(`${where} must be a non empty text value.`);
  if (v.length > max) throw new ConfigError(`${where} is longer than ${max} characters.`);
  return v.trim();
}

function arr(v: unknown, where: string, max: number): unknown[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ConfigError(`${where} must be a list.`);
  if (v.length > max) throw new ConfigError(`${where} has more than ${max} items.`);
  return v;
}

function mode(v: unknown, where: string): FieldMode {
  if (v === 'keep' || v === 'drop' || v === 'scan') return v;
  if (typeof v === 'string' && TYPE_SET.has(v)) return v as EntityType;
  throw new ConfigError(`${where} must be keep, drop, scan or one of the entity types (${ENTITY_TYPES.join(', ')}).`);
}

function rules(v: unknown, where: string): FieldRule[] {
  return arr(v, where, LIMITS.rules).map((r, i) => {
    const o = obj(r, `${where}[${i}]`);
    const path = str(o.path, `${where}[${i}].path`, 200);
    if (!/^[A-Za-z0-9_.*\-\[\]]+$/.test(path)) throw new ConfigError(`${where}[${i}].path may only hold letters, digits, dots, "*" and "**".`);
    return { path, mode: mode(o.mode, `${where}[${i}].mode`) };
  });
}

export function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
}

export function parseGatewayConfig(input: unknown): { config: GatewayConfig; warnings: string[] } {
  const warnings: string[] = [];
  const root = obj(input, 'The configuration');
  if (root.version !== 1) throw new ConfigError('The configuration must say "version": 1.');
  const allowlist = arr(root.allowlist, 'allowlist', LIMITS.allow).map((a, i) => str(a, `allowlist[${i}]`, 120));
  const profiles = arr(root.profiles, 'profiles', 10).map((p, i) => str(p, `profiles[${i}]`, 40));
  const systems: SystemConfig[] = [];
  const toolNames = new Set<string>();
  for (const [i, s] of arr(root.systems, 'systems', LIMITS.systems).entries()) {
    const w = `systems[${i}]`;
    const o = obj(s, w);
    const id = str(o.id, `${w}.id`, 24);
    if (!ID_RE.test(id)) throw new ConfigError(`${w}.id must be lower case letters, digits and underscores, starting with a letter.`);
    if (systems.some((x) => x.id === id)) throw new ConfigError(`${w}.id "${id}" is used twice.`);
    const baseUrl = str(o.baseUrl, `${w}.baseUrl`, 300).replace(/\/+$/, '');
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      throw new ConfigError(`${w}.baseUrl is not a web address.`);
    }
    if (url.username || url.password) throw new ConfigError(`${w}.baseUrl must not hold a user name or password. Credentials go in the extension settings.`);
    if (url.search || url.hash) throw new ConfigError(`${w}.baseUrl must not hold a query or fragment.`);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalHost(url.hostname))) throw new ConfigError(`${w}.baseUrl must start with https:// (plain http is only allowed for this computer).`);
    let auth: AuthConfig = { type: 'none' };
    if (o.auth !== undefined) {
      const a = obj(o.auth, `${w}.auth`);
      if (a.type === 'none') auth = { type: 'none' };
      else if (a.type === 'bearer') auth = { type: 'bearer' };
      else if (a.type === 'header') {
        const header = str(a.header, `${w}.auth.header`, 60);
        if (!/^[A-Za-z0-9-]+$/.test(header)) throw new ConfigError(`${w}.auth.header is not a valid header name.`);
        auth = { type: 'header', header };
      } else throw new ConfigError(`${w}.auth.type must be none, bearer or header.`);
    }
    // A credential only travels over https, except on this computer where nothing leaves the machine.
    if (auth.type !== 'none' && url.protocol !== 'https:' && !isLocalHost(url.hostname)) throw new ConfigError(`${w} sends a credential, so its baseUrl must use https://.`);
    const defaultMode = o.defaultMode === undefined ? 'scan' : o.defaultMode;
    if (defaultMode !== 'scan' && defaultMode !== 'keep' && defaultMode !== 'drop') throw new ConfigError(`${w}.defaultMode must be scan, keep or drop.`);
    if (defaultMode === 'keep') warnings.push(`${w} keeps every text field no rule covers. Only the fields you list and the built in field names are masked there.`);
    const operations: OperationConfig[] = [];
    for (const [j, op] of arr(o.operations, `${w}.operations`, LIMITS.operations).entries()) {
      const ow = `${w}.operations[${j}]`;
      const po = obj(op, ow);
      const opId = str(po.id, `${ow}.id`, 24);
      if (!ID_RE.test(opId)) throw new ConfigError(`${ow}.id must be lower case letters, digits and underscores, starting with a letter.`);
      if (po.method !== undefined && po.method !== 'GET') throw new ConfigError(`${ow}.method: the gateway only reads. Only GET is allowed.`);
      const tool = `${id}_${opId}`;
      if (tool.length > 48) throw new ConfigError(`${ow}: the tool name ${tool} is too long.`);
      if (toolNames.has(tool)) throw new ConfigError(`${ow}: the tool name ${tool} is used twice.`);
      toolNames.add(tool);
      const path = str(po.path, `${ow}.path`, 300);
      if (!path.startsWith('/')) throw new ConfigError(`${ow}.path must start with "/".`);
      if (/[?#]/.test(path) || path.includes('..') || path.includes('//')) throw new ConfigError(`${ow}.path must not hold a query, a fragment, ".." or "//". Put query values in params.`);
      const params: ParamConfig[] = [];
      for (const [k, p] of arr(po.params, `${ow}.params`, LIMITS.params).entries()) {
        const pw = `${ow}.params[${k}]`;
        const pp = obj(p, pw);
        const name = str(pp.name, `${pw}.name`, 32);
        if (!PARAM_RE.test(name)) throw new ConfigError(`${pw}.name may only hold letters, digits and underscores.`);
        if (params.some((x) => x.name === name)) throw new ConfigError(`${pw}.name "${name}" is used twice.`);
        const type = pp.type === undefined ? 'string' : pp.type;
        if (type !== 'string' && type !== 'number' && type !== 'boolean') throw new ConfigError(`${pw}.type must be string, number or boolean.`);
        const where = pp.in === undefined ? (path.includes(`{${name}}`) ? 'path' : 'query') : pp.in;
        if (where !== 'path' && where !== 'query') throw new ConfigError(`${pw}.in must be path or query.`);
        if (where === 'path' && !path.includes(`{${name}}`)) throw new ConfigError(`${pw}: the path has no {${name}}.`);
        const en = pp.enum === undefined ? undefined : arr(pp.enum, `${pw}.enum`, 50).map((e, n) => str(e, `${pw}.enum[${n}]`, 60));
        let handle: EntityType | undefined;
        if (pp.handle !== undefined) {
          if (typeof pp.handle !== 'string' || !TYPE_SET.has(pp.handle)) throw new ConfigError(`${pw}.handle must be an entity type.`);
          handle = pp.handle as EntityType;
          if (type !== 'string') throw new ConfigError(`${pw}: a handle parameter must be a string.`);
        }
        params.push({
          name,
          description: str(pp.description ?? name, `${pw}.description`, 300),
          type,
          in: where,
          required: where === 'path' ? true : pp.required === true,
          ...(en ? { enum: en } : {}),
          ...(handle ? { handle } : {}),
        });
      }
      for (const m of path.matchAll(/\{([^}]*)\}/g)) {
        if (!params.some((x) => x.name === m[1] && x.in === 'path')) throw new ConfigError(`${ow}.path uses {${m[1]}} but no parameter has that name.`);
      }
      const resultPath = po.resultPath === undefined ? undefined : str(po.resultPath, `${ow}.resultPath`, 120);
      operations.push({ id: opId, description: str(po.description, `${ow}.description`, 600), path, params, fields: rules(po.fields, `${ow}.fields`), ...(resultPath ? { resultPath } : {}) });
    }
    if (!operations.length) throw new ConfigError(`${w} has no operations.`);
    systems.push({ id, title: str(o.title ?? id, `${w}.title`, 80), baseUrl, auth, operations, fields: rules(o.fields, `${w}.fields`), defaultMode });
  }
  if (!systems.length) throw new ConfigError('The configuration has no systems.');
  return { config: { version: 1, allowlist, profiles, systems }, warnings };
}
