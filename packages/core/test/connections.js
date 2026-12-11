import { createKnex } from '../src/index.js';
import { testAppUrl, testOwnerUrl } from '../../../test/env.js';

/** Connects as inspecthub_app, the role the API and the worker use. */
export const connectAsApp = (options) => createKnex(testAppUrl, options);

/** Connects as inspecthub_owner, the role migrations and seeds use. */
export const connectAsOwner = (options) => createKnex(testOwnerUrl, options);
