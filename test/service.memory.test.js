import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store/memory.js';
import { serviceSuite } from './helpers.js';

serviceSuite(test, assert, () => createMemoryStore());
