/**
 * `node:child_process`, loaded the first time a process is started. Loading it takes about
 * 2.5 ms, and the commands that only read task notes (status, list, result) never start one.
 */
import type * as ChildProcessModule from 'node:child_process';

let loaded: typeof ChildProcessModule | undefined;

export function childProcess(): typeof ChildProcessModule {
  return (loaded ??= require('node:child_process') as typeof ChildProcessModule);
}
