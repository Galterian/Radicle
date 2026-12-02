import { n, bump } from './dep.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
bump();
console.log('m', import.meta.url.split('/').pop(), 'dep n', n(), 'store', globalThis.__als.getStore());
setTimeout(() => console.log('timer store', globalThis.__als.getStore()), 10);
await new Promise(r => setTimeout(r, 5));
console.log('after await store', globalThis.__als.getStore());
