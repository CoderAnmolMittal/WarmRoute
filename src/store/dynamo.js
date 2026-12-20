// DynamoDB store. One table, partition key `pk` = "<TYPE>#<id>", plus a GSI `byType`
// (type, pk) so each kind of item can be listed with a Query instead of a Scan.
// Every state change is a single conditional write, which is what stops two volunteers
// from claiming the same bundle.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  DeleteCommand,
} from '@aws-sdk/lib-dynamodb';
import { ConflictError, NotFoundError } from '../core.js';

const key = (type, id) => ({ pk: `${type.toUpperCase()}#${id}` });
const strip = (item) => {
  if (!item) return item;
  const { pk, ttl, ...rest } = item;
  return rest;
};
const isConditionFail = (e) => e?.name === 'ConditionalCheckFailedException';

export function createDynamoStore({ tableName, client } = {}) {
  const TableName = tableName || process.env.TABLE_NAME;
  const doc = DynamoDBDocumentClient.from(client || new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });

  async function update(type, id, { set = {}, remove = [], condition, values = {}, names = {} }) {
    const sets = Object.keys(set).map((k, i) => {
      names[`#s${i}`] = k;
      values[`:s${i}`] = set[k];
      return `#s${i} = :s${i}`;
    });
    const removes = remove.map((k, i) => {
      names[`#r${i}`] = k;
      return `#r${i}`;
    });
    let expr = sets.length ? `SET ${sets.join(', ')}` : '';
    if (removes.length) expr += ` REMOVE ${removes.join(', ')}`;
    const res = await doc.send(
      new UpdateCommand({
        TableName,
        Key: key(type, id),
        UpdateExpression: expr.trim(),
        ConditionExpression: `attribute_exists(pk) AND (${condition})`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ReturnValues: 'ALL_NEW',
      })
    );
    return strip(res.Attributes);
  }

  async function exists(type, id) {
    const r = await doc.send(new GetCommand({ TableName, Key: key(type, id) }));
    return !!r.Item;
  }

  return {
    kind: 'dynamodb',
    async list(type) {
      const out = [];
      let ExclusiveStartKey;
      do {
        const r = await doc.send(
          new QueryCommand({
            TableName,
            IndexName: 'byType',
            KeyConditionExpression: '#t = :t',
            ExpressionAttributeNames: { '#t': 'type' },
            ExpressionAttributeValues: { ':t': type },
            ExclusiveStartKey,
          })
        );
        out.push(...r.Items.map(strip));
        ExclusiveStartKey = r.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return out;
    },
    async get(type, id) {
      const r = await doc.send(new GetCommand({ TableName, Key: key(type, id), ConsistentRead: true }));
      if (!r.Item) throw new NotFoundError(`${type} ${id} not found`);
      return strip(r.Item);
    },
    async put(type, item) {
      const extra = type === 'event' || type === 'call' ? { ttl: Math.floor(Date.now() / 1000) + 7 * 86400 } : {};
      await doc.send(new PutCommand({ TableName, Item: { ...item, ...key(type, item.id), type, ...extra } }));
      return item;
    },
    async clear(types = ['shelter', 'bundle', 'event', 'call']) {
      for (const type of types) {
        for (const it of await this.list(type))
          await doc.send(new DeleteCommand({ TableName, Key: key(type, it.id) }));
      }
    },
    async patch(type, id, fields) {
      try {
        return await update(type, id, { set: fields, condition: 'attribute_exists(pk)' });
      } catch (e) {
        if (isConditionFail(e)) throw new NotFoundError(`${type} ${id} not found`);
        throw e;
      }
    },
    async claim(id, fields, now) {
      try {
        return await update('bundle', id, {
          set: { ...fields, status: 'claimed' },
          condition: '#st = :available OR (#st = :claimed AND #exp < :now)',
          names: { '#st': 'status', '#exp': 'expiresAt' },
          values: { ':available': 'available', ':claimed': 'claimed', ':now': now },
        });
      } catch (e) {
        if (!isConditionFail(e)) throw e;
        if (!(await exists('bundle', id))) throw new NotFoundError(`bundle ${id} not found`);
        throw new ConflictError('Someone already claimed this pickup', 'ALREADY_CLAIMED');
      }
    },
    async transition(id, { from, where = {}, set = {}, remove = [] }) {
      const values = {};
      const names = { '#st': 'status' };
      from.forEach((f, i) => (values[`:f${i}`] = f));
      const conds = [`#st IN (${from.map((_, i) => `:f${i}`).join(', ')})`];
      Object.entries(where).forEach(([k, v], i) => {
        names[`#w${i}`] = k;
        values[`:w${i}`] = v;
        conds.push(`#w${i} = :w${i}`);
      });
      try {
        return await update('bundle', id, { set, remove, condition: conds.join(' AND '), names, values });
      } catch (e) {
        if (!isConditionFail(e)) throw e;
        if (!(await exists('bundle', id))) throw new NotFoundError(`bundle ${id} not found`);
        throw new ConflictError('This pickup has moved on or is not yours', 'NOT_YOURS');
      }
    },
    async updateShelterNeeds(id, expectedVersion, needs, now) {
      try {
        return await update('shelter', id, {
          set: { needs, version: expectedVersion + 1, needsUpdatedAt: now },
          condition: '#v = :expected',
          names: { '#v': 'version' },
          values: { ':expected': expectedVersion },
        });
      } catch (e) {
        if (!isConditionFail(e)) throw e;
        if (!(await exists('shelter', id))) throw new NotFoundError(`shelter ${id} not found`);
        throw new ConflictError('Shelter changed, retry', 'STALE');
      }
    },
  };
}
