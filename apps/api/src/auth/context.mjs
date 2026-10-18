/**
 * Who is asking, for the whole life of a request, without passing it through
 * every call: the store reads it to apply row-level security (auth/scope.mjs).
 * Background work (import jobs, refreshes) runs as the system, never as the
 * user whose click started it.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();
export const runAs = (user, fn) => als.run({ user }, fn);
export const asSystem = (fn) => als.run({ user: null }, fn);
export const currentUser = () => als.getStore()?.user ?? null;
