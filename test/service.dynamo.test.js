// Runs the same behaviour tests against the real DynamoDB store code, using dynalite
// (an in-process DynamoDB implementation) so no AWS account is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import dynalite from 'dynalite';
import { DynamoDBClient, CreateTableCommand } from '@aws-sdk/client-dynamodb';
import { createDynamoStore } from '../src/store/dynamo.js';
import { serviceSuite } from './helpers.js';

const server = dynalite({ createTableMs: 0 });
await new Promise((r) => server.listen(0, r));
const endpoint = `http://127.0.0.1:${server.address().port}`;
const client = new DynamoDBClient({ endpoint, region: 'local', credentials: { accessKeyId: 'x', secretAccessKey: 'x' } });
test.after(() => server.close());

let n = 0;
serviceSuite(test, assert, async () => {
  const TableName = `warmroute-${n++}`;
  await client.send(
    new CreateTableCommand({
      TableName,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [
        { AttributeName: 'pk', AttributeType: 'S' },
        { AttributeName: 'type', AttributeType: 'S' },
      ],
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
      GlobalSecondaryIndexes: [
        {
          IndexName: 'byType',
          KeySchema: [
            { AttributeName: 'type', KeyType: 'HASH' },
            { AttributeName: 'pk', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'ALL' },
        },
      ],
    })
  );
  return createDynamoStore({ tableName: TableName, client });
});
