// Safe loading and saving of a project.
//  - Nothing is saved until the project has loaded, and only when something has changed.
//  - A failed save is tried again up to MAX_SAVE_RETRIES times before the user is told.

export const MAX_SAVE_RETRIES = 5;
export const SAVE_RETRY_DELAYS_MS = [1000, 2000, 3000, 4000, 5000];
export const SAVE_TIMEOUT_MS = 5000;
export const LOAD_TIMEOUT_MS = 20000;
export const GUEST_DRAFT_KEY = 'prevue_guest_project';
export const GUEST_DRAFT_BACKUP_KEY = 'prevue_guest_project_backup';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Fails when the promise takes longer than ms
export function withTimeout(promise, ms) {
    let timer;
    const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out')), ms);
    });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// What a Firestore reply means. Offline, "does not exist" may only mean "not on this device".
export function readLoadResult(snapshot) {
    if (snapshot.exists()) return 'ready';
    return snapshot.metadata && snapshot.metadata.fromCache ? 'failed' : 'missing';
}

export function shouldSave(loadStatus, savedSnapshot, nextSnapshot) {
    return loadStatus === 'ready' && savedSnapshot !== null && savedSnapshot !== nextSnapshot;
}

// Reads the guest draft. A draft that can't be read is copied before anything replaces it.
// canSave is false only when that copy could not be made.
export function readGuestDraft(storage, normalize) {
    let raw;
    try {
        raw = storage.getItem(GUEST_DRAFT_KEY);
    } catch {
        return { draft: normalize({}), canSave: true, damaged: false };
    }
    try {
        return { draft: normalize(JSON.parse(raw || '{}')), canSave: true, damaged: false };
    } catch {
        let canSave = true;
        try {
            storage.setItem(GUEST_DRAFT_BACKUP_KEY, raw);
        } catch {
            canSave = false;
        }
        return { draft: normalize({}), canSave, damaged: true };
    }
}

// Saves one project. Saves run one after another, and each attempt writes the newest data.
// onFailed is called when the first attempt and all its retries fail; onSaved when it recovers.
export function createProjectSaver({
    write,
    onFailed = () => {},
    onSaved = () => {},
    delays = SAVE_RETRY_DELAYS_MS,
    timeoutMs = SAVE_TIMEOUT_MS,
    sleep = wait,
}) {
    let pending = null;
    let running = false;
    let reported = false;
    let inFlight = null;

    const finish = (data) => {
        if (pending === data) pending = null;
        if (pending === null && reported) {
            reported = false;
            onSaved();
        }
    };

    const attempt = (data) => {
        // An unanswered write is still queued by Firestore, so wait for it rather than send it again
        if (!inFlight || inFlight.data !== data) {
            const current = { data, promise: Promise.resolve().then(() => write(data)) };
            const clear = () => {
                if (inFlight === current) inFlight = null;
            };
            current.promise.then(() => {
                clear();
                finish(data);
            }, clear);
            inFlight = current;
        }
        return withTimeout(inFlight.promise, timeoutMs);
    };

    const run = async () => {
        if (running) return;
        running = true;
        let failures = 0;
        while (pending !== null) {
            try {
                await attempt(pending);
                failures = 0;
            } catch (error) {
                if (pending === null) break;
                if (failures >= delays.length) {
                    reported = true;
                    onFailed(error);
                    break;
                }
                failures += 1;
                await sleep(delays[failures - 1]);
            }
        }
        running = false;
    };

    return {
        save(data) {
            pending = data;
            return run();
        },
        retry: run,
        getUnsaved: () => pending,
        discard() {
            pending = null;
        },
    };
}
