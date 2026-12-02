import { register } from 'node:module';
import { AsyncLocalStorage } from 'node:async_hooks';
register('./hook.mjs', import.meta.url);
globalThis.__als = new AsyncLocalStorage();
for (const u of ['a', 'b']) await globalThis.__als.run(u, () => import(`./m.mjs?unit=${u}`));
