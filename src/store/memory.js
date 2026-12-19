// In-memory store with the same conditional semantics as the DynamoDB store.
// Used for local runs and tests. Node runs each method to completion before the next,
// so every method here is atomic, like a single DynamoDB conditional write.
import { ConflictError, NotFoundError } from '../core.js';

const clone = (x) => structuredClone(x);

export function createMemoryStore() {
  const tables = { hub: new Map(), shelter: new Map(), bundle: new Map(), event: new Map(), call: new Map() };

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
    async clear() {
      for (const t of Object.values(tables)) t.clear();
    },
    async claim(id, fields, now) {
      const b = tables.bundle.get(id);
      if (!b) throw new NotFoundError(`bundle ${id} not found`);
      const free = b.status === 'available' || (b.status === 'claimed' && b.expiresAt < now);
      if (!free) throw new ConflictError('Someone already claimed this bundle', 'ALREADY_CLAIMED');
      Object.assign(b, fields, { status: 'claimed' });
      return clone(b);
    },
    async transition(id, { from, volunteerId, set = {}, remove = [] }) {
      const b = tables.bundle.get(id);
      if (!b) throw new NotFoundError(`bundle ${id} not found`);
      if (!from.includes(b.status) || b.claimedBy !== volunteerId)
        throw new ConflictError('This run is no longer yours or has moved on', 'NOT_YOURS');
      Object.assign(b, set);
      for (const k of remove) delete b[k];
      return clone(b);
    },
    async patchShelter(id, fields) {
      const s = tables.shelter.get(id);
      if (!s) throw new NotFoundError(`shelter ${id} not found`);
      Object.assign(s, clone(fields));
      return clone(s);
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
