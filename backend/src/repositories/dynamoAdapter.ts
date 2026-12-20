import fs from 'node:fs';
import path from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { getConfig } from '../config/env.js';
import { TABLE_SCHEMAS, TableKey, TableSchemaDefinition } from './tableSchemas.js';

export type DynamoRecord = Record<string, unknown>;

export interface ConditionSpec {
  expression: string;
  names?: Record<string, string>;
  values?: Record<string, unknown>;
}

export interface UpdateParams {
  table: TableKey;
  key: Record<string, string>;
  updateExpression: string;
  condition?: ConditionSpec;
  names?: Record<string, string>;
  values?: Record<string, unknown>;
}

export interface QueryParams {
  table: TableKey;
  indexName?: string;
  pkName?: string;
  pkValue: string;
  skName?: string;
  skPrefix?: string;
  scanIndexForward?: boolean;
  limit?: number;
  exclusiveStartKey?: Record<string, unknown>;
}

export interface QueryResult {
  items: DynamoRecord[];
  lastEvaluatedKey?: Record<string, unknown>;
}

export type TransactItem =
  | {
      kind: 'Put';
      table: TableKey;
      item: DynamoRecord;
      condition?: ConditionSpec;
    }
  | {
      kind: 'Update';
      params: UpdateParams;
    }
  | {
      kind: 'Delete';
      table: TableKey;
      key: Record<string, string>;
      condition?: ConditionSpec;
    }
  | {
      kind: 'ConditionCheck';
      table: TableKey;
      key: Record<string, string>;
      condition: ConditionSpec;
    };

export interface IDynamoStore {
  get(table: TableKey, key: Record<string, string>): Promise<DynamoRecord | null>;
  put(table: TableKey, item: DynamoRecord, condition?: ConditionSpec): Promise<void>;
  update(params: UpdateParams): Promise<DynamoRecord>;
  delete(table: TableKey, key: Record<string, string>, condition?: ConditionSpec): Promise<void>;
  query(params: QueryParams): Promise<QueryResult>;
  transactWrite(items: TransactItem[]): Promise<void>;
}

export class ConditionalCheckFailedError extends Error {
  public readonly name = 'ConditionalCheckFailedException';
  constructor(message = 'Conditional check failed') {
    super(message);
  }
}

export class TransactionCanceledError extends Error {
  public readonly name = 'TransactionCanceledException';
  constructor(message = 'Transaction canceled due to condition failure') {
    super(message);
  }
}

const schemaMap = new Map<string, TableSchemaDefinition>(
  TABLE_SCHEMAS.map((s) => [s.baseName, s]),
);

function resolveName(token: string, names?: Record<string, string>): string {
  if (token.startsWith('#') && names && names[token]) {
    return names[token];
  }
  return token;
}

function resolveValue(token: string, values?: Record<string, unknown>): unknown {
  const trimmed = token.trim();
  if (trimmed.startsWith(':') && values && trimmed in values) {
    return values[trimmed];
  }
  return trimmed;
}

function evaluateSingleCondition(
  item: DynamoRecord | undefined,
  clause: string,
  names?: Record<string, string>,
  values?: Record<string, unknown>,
): boolean {
  const trimmed = clause.trim();
  const attrNotExists = /^attribute_not_exists\(([^)]+)\)$/.exec(trimmed);
  if (attrNotExists) {
    const field = resolveName(attrNotExists[1]!.trim(), names);
    return !item || item[field] === undefined;
  }

  const attrExists = /^attribute_exists\(([^)]+)\)$/.exec(trimmed);
  if (attrExists) {
    const field = resolveName(attrExists[1]!.trim(), names);
    return Boolean(item && item[field] !== undefined);
  }

  const inMatch = /^([#a-zA-Z0-9_]+)\s+IN\s+\(([^)]+)\)$/i.exec(trimmed);
  if (inMatch) {
    if (!item) return false;
    const field = resolveName(inMatch[1]!.trim(), names);
    const list = inMatch[2]!.split(',').map((v) => resolveValue(v, values));
    return list.includes(item[field]);
  }

  const cmpMatch = /^([#a-zA-Z0-9_]+)\s*(>=|<=|<>|=|>|<)\s*(:[a-zA-Z0-9_]+)$/.exec(trimmed);
  if (cmpMatch) {
    if (!item) return false;
    const field = resolveName(cmpMatch[1]!.trim(), names);
    const op = cmpMatch[2]!;
    const expected = resolveValue(cmpMatch[3]!, values);
    const actual = item[field];
    if (actual === undefined) return false;
    const bothNumbers = typeof actual === 'number' && typeof expected === 'number';
    const cmpVal = (a: unknown, b: unknown) =>
      bothNumbers ? Number(a) - Number(b) : String(a).localeCompare(String(b));
    switch (op) {
      case '=':
        return actual === expected;
      case '<>':
        return actual !== expected;
      case '>':
        return cmpVal(actual, expected) > 0;
      case '>=':
        return cmpVal(actual, expected) >= 0;
      case '<':
        return cmpVal(actual, expected) < 0;
      case '<=':
        return cmpVal(actual, expected) <= 0;
      default:
        return false;
    }
  }

  throw new Error(`Unsupported condition clause: ${trimmed}`);
}

function evaluateCondition(item: DynamoRecord | undefined, condition?: ConditionSpec): boolean {
  if (!condition) return true;
  const orParts = condition.expression.split(/\s+OR\s+/i);
  return orParts.some((orPart) => {
    const andParts = orPart.split(/\s+AND\s+/i);
    return andParts.every((clause) => {
      let cleaned = clause.trim();
      while (cleaned.startsWith('(') && cleaned.endsWith(')')) {
        cleaned = cleaned.slice(1, -1).trim();
      }
      return evaluateSingleCondition(item, cleaned, condition.names, condition.values);
    });
  });
}

function applyUpdateExpression(
  existing: DynamoRecord | undefined,
  key: Record<string, string>,
  updateExpression: string,
  names?: Record<string, string>,
  values?: Record<string, unknown>,
): DynamoRecord {
  const next: DynamoRecord = existing ? structuredClone(existing) : { ...key };

  const setMatch = /\bSET\b([\s\S]*?)(?=\bADD\b|\bREMOVE\b|$)/i.exec(updateExpression);
  const addMatch = /\bADD\b([\s\S]*?)(?=\bSET\b|\bREMOVE\b|$)/i.exec(updateExpression);
  const removeMatch = /\bREMOVE\b([\s\S]*?)(?=\bSET\b|\bADD\b|$)/i.exec(updateExpression);

  if (setMatch && setMatch[1]) {
    for (const raw of setMatch[1].split(',')) {
      const part = raw.trim();
      if (!part) continue;
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) continue;
      const lhs = resolveName(part.slice(0, eqIdx).trim(), names);
      const rhs = part.slice(eqIdx + 1).trim();

      const ifNotExists = /^if_not_exists\(([^,]+),\s*([^)]+)\)\s*([+-])\s*(.+)$/.exec(rhs);
      if (ifNotExists) {
        const f = resolveName(ifNotExists[1]!.trim(), names);
        const defVal = Number(resolveValue(ifNotExists[2]!.trim(), values));
        const op = ifNotExists[3]!;
        const delta = Number(resolveValue(ifNotExists[4]!.trim(), values));
        const base = next[f] !== undefined ? Number(next[f]) : defVal;
        next[lhs] = op === '+' ? base + delta : base - delta;
        continue;
      }

      const arith = /^([#a-zA-Z0-9_]+)\s*([+-])\s*(:[a-zA-Z0-9_]+)$/.exec(rhs);
      if (arith) {
        const baseField = resolveName(arith[1]!.trim(), names);
        const base = Number(next[baseField] ?? 0);
        const delta = Number(resolveValue(arith[3]!, values));
        next[lhs] = arith[2] === '+' ? base + delta : base - delta;
        continue;
      }

      next[lhs] = structuredClone(resolveValue(rhs, values));
    }
  }

  if (addMatch && addMatch[1]) {
    for (const raw of addMatch[1].split(',')) {
      const part = raw.trim();
      if (!part) continue;
      const tokens = part.split(/\s+/);
      if (tokens.length < 2) continue;
      const field = resolveName(tokens[0]!, names);
      const delta = Number(resolveValue(tokens[1]!, values));
      next[field] = Number(next[field] ?? 0) + delta;
    }
  }

  if (removeMatch && removeMatch[1]) {
    for (const raw of removeMatch[1].split(',')) {
      const field = resolveName(raw.trim(), names);
      delete next[field];
    }
  }

  return next;
}

export class InMemoryMultiTableStore implements IDynamoStore {
  private readonly tables = new Map<string, Map<string, DynamoRecord>>();
  private readonly stateFile?: string;

  constructor(stateFile?: string) {
    this.stateFile = stateFile;
    for (const s of TABLE_SCHEMAS) {
      this.tables.set(s.baseName, new Map());
    }
    if (this.stateFile && fs.existsSync(this.stateFile)) {
      try {
        const raw = fs.readFileSync(this.stateFile, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, DynamoRecord[]>;
        for (const [tbl, rows] of Object.entries(parsed)) {
          const map = this.tables.get(tbl) ?? new Map<string, DynamoRecord>();
          for (const row of rows) {
            map.set(this.rowKey(tbl as TableKey, row), row);
          }
          this.tables.set(tbl, map);
        }
      } catch {
        // Ignore corrupted cache
      }
    }
  }

  private getTableMap(table: TableKey): Map<string, DynamoRecord> {
    let map = this.tables.get(table);
    if (!map) {
      map = new Map();
      this.tables.set(table, map);
    }
    return map;
  }

  private rowKey(table: TableKey, obj: Record<string, unknown>): string {
    const schema = schemaMap.get(table);
    if (!schema) throw new Error(`Unknown table schema: ${table}`);
    const pkVal = String(obj[schema.pk] ?? '');
    if (schema.sk) {
      return `${pkVal}\u0000${String(obj[schema.sk] ?? '')}`;
    }
    return pkVal;
  }

  private extractKeyObj(table: TableKey, item: DynamoRecord): Record<string, unknown> {
    const schema = schemaMap.get(table)!;
    return {
      [schema.pk]: item[schema.pk],
      ...(schema.sk ? { [schema.sk]: item[schema.sk] } : {}),
    };
  }

  private isExpired(table: TableKey, item: DynamoRecord): boolean {
    const ttlAttr = schemaMap.get(table)?.ttlAttribute;
    if (!ttlAttr) return false;
    const v = item[ttlAttr];
    return typeof v === 'number' && v <= Math.floor(Date.now() / 1000);
  }

  private persist(): void {
    if (!this.stateFile) return;
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    const dump: Record<string, DynamoRecord[]> = {};
    for (const [tbl, map] of this.tables.entries()) {
      dump[tbl] = Array.from(map.values());
    }
    fs.writeFileSync(this.stateFile, JSON.stringify(dump), 'utf8');
  }

  async get(table: TableKey, key: Record<string, string>): Promise<DynamoRecord | null> {
    await Promise.resolve();
    const map = this.getTableMap(table);
    const item = map.get(this.rowKey(table, key));
    if (!item || this.isExpired(table, item)) return null;
    return structuredClone(item);
  }

  async put(table: TableKey, item: DynamoRecord, condition?: ConditionSpec): Promise<void> {
    await Promise.resolve();
    const map = this.getTableMap(table);
    const k = this.rowKey(table, item);
    const existing = map.get(k);
    const effective = existing && !this.isExpired(table, existing) ? existing : undefined;
    if (!evaluateCondition(effective, condition)) {
      throw new ConditionalCheckFailedError();
    }
    map.set(k, structuredClone(item));
    this.persist();
  }

  async update(params: UpdateParams): Promise<DynamoRecord> {
    await Promise.resolve();
    const map = this.getTableMap(params.table);
    const k = this.rowKey(params.table, params.key);
    const existing = map.get(k);
    const effective = existing && !this.isExpired(params.table, existing) ? existing : undefined;
    if (!evaluateCondition(effective, params.condition)) {
      throw new ConditionalCheckFailedError();
    }
    const updated = applyUpdateExpression(
      effective,
      params.key,
      params.updateExpression,
      params.names,
      params.values,
    );
    map.set(k, updated);
    this.persist();
    return structuredClone(updated);
  }

  async delete(table: TableKey, key: Record<string, string>, condition?: ConditionSpec): Promise<void> {
    await Promise.resolve();
    const map = this.getTableMap(table);
    const k = this.rowKey(table, key);
    const existing = map.get(k);
    const effective = existing && !this.isExpired(table, existing) ? existing : undefined;
    if (!evaluateCondition(effective, condition)) {
      throw new ConditionalCheckFailedError();
    }
    map.delete(k);
    this.persist();
  }

  async query(params: QueryParams): Promise<QueryResult> {
    await Promise.resolve();
    const schema = schemaMap.get(params.table)!;
    const gsi = params.indexName ? schema.gsis?.find((g) => g.indexName === params.indexName) : undefined;
    const pkAttr = params.pkName ?? gsi?.pk ?? schema.pk;
    const skAttr = params.skName ?? gsi?.sk ?? schema.sk;

    const map = this.getTableMap(params.table);
    const matched: DynamoRecord[] = [];
    for (const item of map.values()) {
      if (this.isExpired(params.table, item)) continue;
      if (item[pkAttr] !== params.pkValue) continue;
      if (params.skPrefix !== undefined && skAttr) {
        const skVal = item[skAttr];
        if (typeof skVal !== 'string' || !skVal.startsWith(params.skPrefix)) continue;
      }
      matched.push(structuredClone(item));
    }

    if (skAttr) {
      matched.sort((a, b) => {
        const cmp = String(a[skAttr] ?? '').localeCompare(String(b[skAttr] ?? ''));
        return params.scanIndexForward === false ? -cmp : cmp;
      });
    }

    let startIdx = 0;
    if (params.exclusiveStartKey) {
      const targetKey = this.rowKey(params.table, params.exclusiveStartKey);
      const found = matched.findIndex((m) => this.rowKey(params.table, m) === targetKey);
      if (found !== -1) startIdx = found + 1;
    }

    const limit = params.limit ?? 50;
    const sliced = matched.slice(startIdx, startIdx + limit);
    const hasMore = startIdx + limit < matched.length;
    const last = sliced[sliced.length - 1];

    return {
      items: sliced,
      lastEvaluatedKey:
        hasMore && last
          ? {
              ...this.extractKeyObj(params.table, last),
              ...(gsi
                ? {
                    [pkAttr]: last[pkAttr],
                    ...(skAttr ? { [skAttr]: last[skAttr] } : {}),
                  }
                : {}),
            }
          : undefined,
    };
  }

  async transactWrite(txItems: TransactItem[]): Promise<void> {
    await Promise.resolve();
    const staged = new Map<string, { table: TableKey; key: string; value: DynamoRecord | null }>();
    const mapKey = (table: TableKey, k: string) => `${table}\u0001${k}`;

    const readItem = (table: TableKey, keyObj: Record<string, unknown>): DynamoRecord | undefined => {
      const k = this.rowKey(table, keyObj);
      const mk = mapKey(table, k);
      if (staged.has(mk)) {
        return staged.get(mk)!.value ?? undefined;
      }
      const existing = this.getTableMap(table).get(k);
      return existing && !this.isExpired(table, existing) ? existing : undefined;
    };

    for (const op of txItems) {
      if (op.kind === 'ConditionCheck') {
        const existing = readItem(op.table, op.key);
        if (!evaluateCondition(existing, op.condition)) {
          throw new TransactionCanceledError(`ConditionCheck failed on ${op.table}`);
        }
      } else if (op.kind === 'Put') {
        const existing = readItem(op.table, op.item);
        if (!evaluateCondition(existing, op.condition)) {
          throw new TransactionCanceledError(`Put condition failed on ${op.table}`);
        }
        const k = this.rowKey(op.table, op.item);
        staged.set(mapKey(op.table, k), {
          table: op.table,
          key: k,
          value: structuredClone(op.item),
        });
      } else if (op.kind === 'Update') {
        const existing = readItem(op.params.table, op.params.key);
        if (!evaluateCondition(existing, op.params.condition)) {
          throw new TransactionCanceledError(`Update condition failed on ${op.params.table}`);
        }
        const next = applyUpdateExpression(
          existing,
          op.params.key,
          op.params.updateExpression,
          op.params.names,
          op.params.values,
        );
        const k = this.rowKey(op.params.table, op.params.key);
        staged.set(mapKey(op.params.table, k), {
          table: op.params.table,
          key: k,
          value: next,
        });
      } else if (op.kind === 'Delete') {
        const existing = readItem(op.table, op.key);
        if (!evaluateCondition(existing, op.condition)) {
          throw new TransactionCanceledError(`Delete condition failed on ${op.table}`);
        }
        const k = this.rowKey(op.table, op.key);
        staged.set(mapKey(op.table, k), {
          table: op.table,
          key: k,
          value: null,
        });
      }
    }

    for (const entry of staged.values()) {
      const tbl = this.getTableMap(entry.table);
      if (entry.value === null) {
        tbl.delete(entry.key);
      } else {
        tbl.set(entry.key, entry.value);
      }
    }
    this.persist();
  }
}

const TRANSIENT_DYNAMO_ERRORS = new Set([
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
  'ThrottlingException',
  'InternalServerError',
  'TransactionInProgressException',
]);

async function withBoundedRetry<T>(fn: () => Promise<T>, maxAttempts = 4): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      const name = err instanceof Error ? err.name : '';
      if (attempt >= maxAttempts || !TRANSIENT_DYNAMO_ERRORS.has(name)) {
        throw err;
      }
      const baseMs = 25 * 2 ** (attempt - 1);
      const jitterMs = Math.floor(Math.random() * baseMs);
      await new Promise((r) => setTimeout(r, baseMs + jitterMs));
    }
  }
}

export class AwsMultiTableStore implements IDynamoStore {
  private readonly docClient: DynamoDBDocumentClient;
  private readonly prefix: string;

  constructor(prefix?: string) {
    const cfg = getConfig();
    const client = new DynamoDBClient({
      region: cfg.AWS_REGION,
      ...(cfg.DYNAMODB_ENDPOINT ? { endpoint: cfg.DYNAMODB_ENDPOINT } : {}),
    });
    this.docClient = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
    this.prefix = prefix ?? cfg.DYNAMODB_TABLE_PREFIX;
  }

  private fullName(table: TableKey): string {
    return `${this.prefix}${table}`;
  }

  async get(table: TableKey, key: Record<string, string>): Promise<DynamoRecord | null> {
    const res = await withBoundedRetry(() =>
      this.docClient.send(
        new GetCommand({
          TableName: this.fullName(table),
          Key: key,
          ConsistentRead: true,
        }),
      ),
    );
    return (res.Item as DynamoRecord | undefined) ?? null;
  }

  async put(table: TableKey, item: DynamoRecord, condition?: ConditionSpec): Promise<void> {
    await withBoundedRetry(() =>
      this.docClient.send(
        new PutCommand({
          TableName: this.fullName(table),
          Item: item,
          ...(condition
            ? {
                ConditionExpression: condition.expression,
                ExpressionAttributeNames: condition.names,
                ExpressionAttributeValues: condition.values,
              }
            : {}),
        }),
      ),
    );
  }

  async update(params: UpdateParams): Promise<DynamoRecord> {
    const mergedNames = { ...params.names, ...params.condition?.names };
    const mergedValues = { ...params.values, ...params.condition?.values };
    const res = await withBoundedRetry(() =>
      this.docClient.send(
        new UpdateCommand({
          TableName: this.fullName(params.table),
          Key: params.key,
          UpdateExpression: params.updateExpression,
          ConditionExpression: params.condition?.expression,
          ...(Object.keys(mergedNames).length ? { ExpressionAttributeNames: mergedNames } : {}),
          ...(Object.keys(mergedValues).length ? { ExpressionAttributeValues: mergedValues } : {}),
          ReturnValues: 'ALL_NEW',
        }),
      ),
    );
    return res.Attributes as DynamoRecord;
  }

  async delete(table: TableKey, key: Record<string, string>, condition?: ConditionSpec): Promise<void> {
    await withBoundedRetry(() =>
      this.docClient.send(
        new DeleteCommand({
          TableName: this.fullName(table),
          Key: key,
          ...(condition
            ? {
                ConditionExpression: condition.expression,
                ExpressionAttributeNames: condition.names,
                ExpressionAttributeValues: condition.values,
              }
            : {}),
        }),
      ),
    );
  }

  async query(params: QueryParams): Promise<QueryResult> {
    const schema = schemaMap.get(params.table)!;
    const gsi = params.indexName ? schema.gsis?.find((g) => g.indexName === params.indexName) : undefined;
    const pkAttr = params.pkName ?? gsi?.pk ?? schema.pk;
    const skAttr = params.skName ?? gsi?.sk ?? schema.sk;

    const keyCondition =
      params.skPrefix && skAttr ? '#pk = :pk AND begins_with(#sk, :skPrefix)' : '#pk = :pk';

    const res = await withBoundedRetry(() =>
      this.docClient.send(
        new QueryCommand({
          TableName: this.fullName(params.table),
          IndexName: params.indexName,
          KeyConditionExpression: keyCondition,
          ExpressionAttributeNames: {
            '#pk': pkAttr,
            ...(params.skPrefix && skAttr ? { '#sk': skAttr } : {}),
          },
          ExpressionAttributeValues: {
            ':pk': params.pkValue,
            ...(params.skPrefix && skAttr ? { ':skPrefix': params.skPrefix } : {}),
          },
          ScanIndexForward: params.scanIndexForward ?? true,
          Limit: params.limit ?? 50,
          ExclusiveStartKey: params.exclusiveStartKey,
        }),
      ),
    );

    return {
      items: (res.Items as DynamoRecord[] | undefined) ?? [],
      lastEvaluatedKey: res.LastEvaluatedKey,
    };
  }

  async transactWrite(items: TransactItem[]): Promise<void> {
    await withBoundedRetry(() =>
      this.docClient.send(
        new TransactWriteCommand({
          TransactItems: items.map((op) => {
            if (op.kind === 'Put') {
              return {
                Put: {
                  TableName: this.fullName(op.table),
                  Item: op.item,
                  ...(op.condition
                    ? {
                        ConditionExpression: op.condition.expression,
                        ExpressionAttributeNames: op.condition.names,
                        ExpressionAttributeValues: op.condition.values,
                      }
                    : {}),
                },
              };
            }
            if (op.kind === 'Delete') {
              return {
                Delete: {
                  TableName: this.fullName(op.table),
                  Key: op.key,
                  ...(op.condition
                    ? {
                        ConditionExpression: op.condition.expression,
                        ExpressionAttributeNames: op.condition.names,
                        ExpressionAttributeValues: op.condition.values,
                      }
                    : {}),
                },
              };
            }
            if (op.kind === 'ConditionCheck') {
              return {
                ConditionCheck: {
                  TableName: this.fullName(op.table),
                  Key: op.key,
                  ConditionExpression: op.condition.expression,
                  ExpressionAttributeNames: op.condition.names,
                  ExpressionAttributeValues: op.condition.values,
                },
              };
            }
            const mergedNames = { ...op.params.names, ...op.params.condition?.names };
            const mergedValues = { ...op.params.values, ...op.params.condition?.values };
            return {
              Update: {
                TableName: this.fullName(op.params.table),
                Key: op.params.key,
                UpdateExpression: op.params.updateExpression,
                ConditionExpression: op.params.condition?.expression,
                ...(Object.keys(mergedNames).length ? { ExpressionAttributeNames: mergedNames } : {}),
                ...(Object.keys(mergedValues).length ? { ExpressionAttributeValues: mergedValues } : {}),
              },
            };
          }),
        }),
      ),
    );
  }
}

export function createDynamoStore(): IDynamoStore {
  const cfg = getConfig();
  if (cfg.NODE_ENV === 'production' && cfg.STORAGE_MODE !== 'aws') {
    throw new Error('Production environment cannot use local/in-memory storage mode.');
  }
  if (cfg.STORAGE_MODE === 'aws') {
    return new AwsMultiTableStore(cfg.DYNAMODB_TABLE_PREFIX);
  }
  return new InMemoryMultiTableStore(cfg.LOCAL_STATE_FILE);
}
