import { test } from "node:test";
import assert from "node:assert/strict";
import { redisConnection } from "../../lib/platform/queue";

test("hosted Redis URLs retain TLS and decode credentials before authenticating", () => {
  const previous = process.env.REDIS_URL;
  try {
    process.env.REDIS_URL =
      "rediss://queue%40user:p%40ss%3Aword%2F%25@redis.example.com:6380/2";
    const connection = redisConnection();
    assert.equal(connection.host, "redis.example.com");
    assert.equal(connection.port, 6380);
    assert.equal(connection.username, "queue@user");
    assert.equal(connection.password, "p@ss:word/%");
    assert.equal(connection.db, 2);
    assert.deepEqual(connection.tls, {});
    assert.equal(connection.maxRetriesPerRequest, null);

    process.env.REDIS_URL = "https://redis.example.com";
    assert.throws(redisConnection, /not a REST URL/);

    delete process.env.REDIS_URL;
    const local = redisConnection();
    assert.equal(local.host, "127.0.0.1");
    assert.equal(local.port, 6379);
    assert.equal(local.tls, undefined);
  } finally {
    if (previous === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previous;
  }
});
