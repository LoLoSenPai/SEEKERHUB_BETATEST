export function parseTestTasks(notes: string) {
  // Odd split positions are persisted keys. Even a blank capture must keep its slot.
  const parts = notes.split(/^[ \t]*[-*] \[ \][ \t]+(.+)$/gm);
  const tasks = parts.flatMap((part, index) => index % 2 && part.trim() ? [index] : []);
  return { parts, tasks };
}

export function taskIndexes(notes: string): number[] {
  return parseTestTasks(notes).tasks;
}

type Batch = { tasks: number[]; checked: boolean };
type Progress = {
  changes: Record<number, boolean>;
  pending: number[];
  saving: Batch | null;
  error: string | null;
};
type Action =
  | { type: "import"; tasks: number[]; unchecked?: number[] }
  | { type: "toggle"; task: number; checked: boolean }
  | { type: "saved" }
  | { type: "failed"; message: string }
  | { type: "retry" };

export const initialProgress: Progress = { changes: {}, pending: [], saving: null, error: null };

export function updateProgress(state: Progress, action: Action): Progress {
  if (action.type === "failed") return { ...state, saving: null, error: action.message };

  const changes = { ...state.changes };
  const pending = new Set(state.pending);
  let saving = state.saving;
  if (action.type === "import") {
    const unchecked = new Set(action.unchecked);
    for (const task of [...action.tasks, ...unchecked]) {
      if (changes[task] !== undefined) continue;
      changes[task] = !unchecked.has(task);
      pending.add(task);
    }
  } else if (action.type === "toggle") {
    changes[action.task] = action.checked;
    pending.add(action.task);
  } else if (action.type === "saved" && saving) {
    // A click during the request may have superseded the acknowledged value.
    for (const task of saving.tasks) {
      if (changes[task] === saving.checked) pending.delete(task);
    }
    saving = null;
  }

  const tasks = [...pending];
  if (!saving && tasks.length) {
    const checked = changes[tasks[0]];
    saving = { checked, tasks: tasks.filter(task => changes[task] === checked) };
  }
  return { changes, pending: tasks, saving, error: null };
}
