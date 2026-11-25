// Tests for safe project loading and saving.
// Run from the project folder with:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    GUEST_DRAFT_BACKUP_KEY,
    GUEST_DRAFT_KEY,
    MAX_SAVE_RETRIES,
    SAVE_RETRY_DELAYS_MS,
    createProjectSaver,
    readGuestDraft,
    readLoadResult,
    shouldSave,
    withTimeout,
} from './projectSave.js';

const noWait = async () => {};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A saver whose first `failures` writes fail
function setup(failures, options = {}) {
    const log = { writes: [], failed: 0, saved: 0 };
    const saver = createProjectSaver({
        write: async (data) => {
            log.writes.push(data);
            if (log.writes.length <= failures) throw new Error('no');
        },
        onFailed: () => { log.failed += 1; },
        onSaved: () => { log.saved += 1; },
        sleep: noWait,
        ...options,
    });
    return { log, saver };
}

test('nothing is saved until the project has loaded and changed', () => {
    for (const status of ['loading', 'failed', 'missing']) assert.equal(shouldSave(status, 'a', 'b'), false);
    assert.equal(shouldSave('ready', null, 'b'), false);
    assert.equal(shouldSave('ready', 'a', 'a'), false);
    assert.equal(shouldSave('ready', 'a', 'b'), true);
});

test('an offline "not found" counts as a failed load, not a deleted project', () => {
    const snap = (exists, fromCache) => ({ exists: () => exists, metadata: { fromCache } });
    assert.equal(readLoadResult(snap(true, false)), 'ready');
    assert.equal(readLoadResult(snap(false, false)), 'missing');
    assert.equal(readLoadResult(snap(false, true)), 'failed');
});

test('there are five retries', () => {
    assert.equal(MAX_SAVE_RETRIES, 5);
    assert.equal(SAVE_RETRY_DELAYS_MS.length, MAX_SAVE_RETRIES);
});

test('a save that works on the fifth retry shows no message', async () => {
    const { log, saver } = setup(5);
    await saver.save({ n: 1 });
    assert.equal(log.writes.length, 6);
    assert.equal(log.failed, 0);
    assert.equal(log.saved, 0);
    assert.equal(saver.getUnsaved(), null);
});

test('the user is told once, after five retries fail, and the data is kept', async () => {
    const { log, saver } = setup(6);
    const data = { n: 1 };
    await saver.save(data);
    assert.equal(log.writes.length, 6);
    assert.equal(log.failed, 1);
    assert.equal(saver.getUnsaved(), data);
    await saver.retry();
    assert.equal(log.writes.length, 7);
    assert.equal(log.saved, 1);
    assert.equal(saver.getUnsaved(), null);
});

test('a retry writes the newest data', async () => {
    const writes = [];
    const saver = createProjectSaver({
        write: async (data) => {
            writes.push(data);
            if (writes.length === 1) throw new Error('no');
        },
        sleep: async () => { saver.save('new'); },
    });
    await saver.save('old');
    assert.deepEqual(writes, ['old', 'new']);
});

test('an edit made during a save is saved afterwards', async () => {
    const writes = [];
    let release;
    const saver = createProjectSaver({
        write: (data) => {
            writes.push(data);
            return writes.length === 1 ? new Promise((resolve) => { release = resolve; }) : Promise.resolve();
        },
    });
    const first = saver.save('a');
    await pause(1);
    saver.save('b');
    release();
    await first;
    assert.deepEqual(writes, ['a', 'b']);
    assert.equal(saver.getUnsaved(), null);
});

test('an unanswered write is not sent again, and recovers when it is answered', async () => {
    let release;
    let writes = 0;
    const { log, saver } = setup(0, {
        write: () => {
            writes += 1;
            return new Promise((resolve) => { release = resolve; });
        },
        timeoutMs: 5,
    });
    await saver.save('a');
    assert.equal(writes, 1);
    assert.equal(log.failed, 1);
    release();
    await pause(5);
    assert.equal(log.saved, 1);
    assert.equal(saver.getUnsaved(), null);
});

test('a write that throws at once is handled', async () => {
    const { log, saver } = setup(0, { write: () => { throw new Error('bad data'); } });
    await saver.save('a');
    assert.equal(log.failed, 1);
});

test('a slow promise times out', async () => {
    await assert.rejects(withTimeout(new Promise(() => {}), 5), /Timed out/);
    assert.equal(await withTimeout(Promise.resolve(1), 50), 1);
});

test('an unreadable guest draft is copied before it can be replaced', () => {
    const items = { [GUEST_DRAFT_KEY]: '{broken' };
    const storage = { getItem: (k) => items[k] ?? null, setItem: (k, v) => { items[k] = v; } };
    const result = readGuestDraft(storage, (d) => ({ question: d.question || '' }));
    assert.deepEqual(result, { draft: { question: '' }, canSave: true, damaged: true });
    assert.equal(items[GUEST_DRAFT_BACKUP_KEY], '{broken');
    assert.equal(items[GUEST_DRAFT_KEY], '{broken');
});

test('saving stops when an unreadable guest draft cannot be copied', () => {
    const storage = { getItem: () => '{broken', setItem: () => { throw new Error('full'); } };
    assert.equal(readGuestDraft(storage, (d) => d).canSave, false);
});

test('a good or empty guest draft loads normally', () => {
    const read = (raw) => readGuestDraft({ getItem: () => raw }, (d) => d.question || '');
    assert.equal(read('{"question":"Q"}').draft, 'Q');
    assert.equal(read(null).damaged, false);
});
