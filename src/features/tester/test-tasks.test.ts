import { describe, expect, it } from "vitest";
import { initialProgress, parseTestTasks, taskIndexes, updateProgress } from "./test-tasks";

describe("test task keys", () => {
  it("preserves legacy split positions across prose, blank captures and CRLF", () => {
    const notes = "Intro\r\n  - [ ] First\r\n- [ ]   \r\nMore text\r\n\t* [ ]\tFirst";
    const { parts, tasks } = parseTestTasks(notes);
    expect(tasks).toEqual([1, 5]);
    expect(tasks.map(task => parts[task])).toEqual(["First", "First"]);
    expect(taskIndexes(notes)).toEqual(tasks);
  });

  it("ignores inline, already checked and empty items", () => {
    expect(taskIndexes("Try - [ ] inline\n- [x] old\n* [ ]\n- [ ]  ")).toEqual([]);
  });
});

describe("test plan synchronization", () => {
  it("replays both directions after reloading before the server responds", () => {
    const restored = updateProgress(initialProgress, { type: "import", tasks: [1], unchecked: [3] });
    expect(restored.changes).toEqual({ 1: true, 3: false });
    expect(restored.saving).toEqual({ tasks: [1], checked: true });
    const second = updateProgress(restored, { type: "saved" });
    expect(second.saving).toEqual({ tasks: [3], checked: false });
    expect(updateProgress(second, { type: "saved" }).pending).toEqual([]);
  });

  it("imports only once and keeps an uncheck made during the import", () => {
    const first = updateProgress(initialProgress, { type: "import", tasks: [1, 3] });
    expect(first.saving).toEqual({ tasks: [1, 3], checked: true });
    const click = updateProgress(first, { type: "toggle", task: 1, checked: false });
    const repeated = updateProgress(click, { type: "import", tasks: [1, 3] });
    expect(repeated.saving).toBe(first.saving);
    const next = updateProgress(repeated, { type: "saved" });
    expect(next.saving).toEqual({ tasks: [1], checked: false });
    expect(updateProgress(next, { type: "saved" })).toEqual({
      changes: { 1: false, 3: true }, pending: [], saving: null, error: null,
    });
  });

  it("retries the latest values without losing other queued tasks", () => {
    const start = updateProgress(initialProgress, { type: "toggle", task: 3, checked: true });
    const more = updateProgress(start, { type: "toggle", task: 5, checked: true });
    const undo = updateProgress(more, { type: "toggle", task: 3, checked: false });
    const failed = updateProgress(undo, { type: "failed", message: "Offline" });
    expect(failed).toMatchObject({ saving: null, error: "Offline", pending: [3, 5] });
    const retry = updateProgress(failed, { type: "retry" });
    expect(retry).toMatchObject({ error: null, saving: { tasks: [3], checked: false } });
    expect(updateProgress(retry, { type: "saved" }).saving).toEqual({ tasks: [5], checked: true });
  });
});
