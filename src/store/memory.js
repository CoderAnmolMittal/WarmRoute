// In-memory store with the same conditional semantics as the DynamoDB store.
// Used for local runs and tests. Node runs each method to completion before the next,
// so every method here is atomic, like a single DynamoDB conditional write.
import { ConflictError, NotFoundError } from '../core.js';

const clone = (x) => structuredClone(x);
const TYPES = ['hub', 'shelter', 'bundle', 'event', 'call', 'user', 'cred'];

export function createMemoryStore() {
  const tables = Object.fromEntries(TYPES.map((t) => [t, new Map()]));

  return {
    kind: 'memory',
    async list(type) {
      return [...tables[type].values()].map(clone);
    },
    async get(type, id) {
      const item = tables[type].get(id);
      if (!item) throw new NotFoundError(`${type} ${id} not found`);
      return clone(item);
    },
    async put(type, item) {
      tables[type].set(item.id, clone(item));
      return clone(item);
    },
    async clear(types = ['shelter', 'bundle', 'event', 'call']) {
      for (const t of types) tables[t].clear();
    },
    async patch(type, id, fields) {
      const it = tables[type].get(id);
      if (!it) throw new NotFoundError(`${type} ${id} not found`);
      Object.assign(it, clone(fields));
      return clone(it);
    },
    async claim(id, fields, now) {
      const b = tables.bundle.get(id);
      if (!b) throw new NotFoundError(`bundle ${id} not found`);
      const free = b.status === 'available' || (b.status === 'claimed' && b.expiresAt < now);
      if (!free) throw new ConflictError('Someone already claimed this pickup', 'ALREADY_CLAIMED');
      Object.assign(b, fields, { status: 'claimed' });
      return clone(b);
    },
    // Move a bundle between states only if it is in one of `from` and every `where` field matches.
    async transition(id, { from, where = {}, set = {}, remove = [] }) {
      const b = tables.bundle.get(id);
      if (!b) throw new NotFoundError(`bundle ${id} not found`);
      if (!from.includes(b.status) || Object.entries(where).some(([k, v]) => b[k] !== v))
        throw new ConflictError('This pickup has moved on or is not yours', 'NOT_YOURS');
      Object.assign(b, clone(set));
      for (const k of remove) delete b[k];
      return clone(b);
    },
    async updateShelterNeeds(id, expectedVersion, needs, now) {
      const s = tables.shelter.get(id);
      if (!s) throw new NotFoundError(`shelter ${id} not found`);
      if (s.version !== expectedVersion) throw new ConflictError('Shelter changed, retry', 'STALE');
      Object.assign(s, { needs: clone(needs), version: s.version + 1, needsUpdatedAt: now });
      return clone(s);
    },
  };
}
