"use client";

import { useEffect, useReducer } from "react";
import styles from "./beta.module.css";
import { initialProgress, parseTestTasks, taskIndexes, updateProgress } from "./test-tasks";

type TestPlanProps = {
  notes: string;
  focus?: string;
  progressKey: string;
  releaseId: string;
  completedTasks: number[];
};

export function TestPlan(props: TestPlanProps) {
  return <ReleaseTestPlan key={props.progressKey} {...props} />;
}

function ReleaseTestPlan({ notes, focus, progressKey, releaseId, completedTasks }: TestPlanProps) {
  const { parts, tasks } = parseTestTasks(notes);
  const [{ changes, saving, error }, dispatch] = useReducer(updateProgress, initialProgress);
  const saved = new Set(completedTasks);
  const checked = (index: number) => changes[index] ?? saved.has(index);
  const completed = tasks.filter(checked).length;

  useEffect(() => {
    try {
      const tasks = taskIndexes(notes);
      const value = (task: number) => localStorage.getItem(`${progressKey}:${task}`);
      const checked = tasks.filter(task => value(task) === "1");
      const unchecked = tasks.filter(task => value(task) === "0");
      if (checked.length || unchecked.length) dispatch({ type: "import", tasks: checked, unchecked });
    } catch { /* Storage is optional in private browsing. */ }
  }, [notes, progressKey]);

  useEffect(() => {
    if (!saving) return;
    let active = true;
    async function save(batch: NonNullable<typeof saving>) {
      try {
        const response = await fetch(`/api/releases/${releaseId}/test-checks`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ progressKey, ...batch }),
          signal: AbortSignal.timeout(15_000),
        });
        if (response.status !== 204) {
          if (!active) return;
          const message = response.status === 403 ? "Complete tester access to save progress."
            : [400, 401, 409].includes(response.status) ? "Refresh the page to check your access and tasks."
            : "Progress not saved.";
          dispatch({ type: "failed", message });
          return;
        }
        try {
          for (const task of batch.tasks) {
            const key = `${progressKey}:${task}`;
            if (localStorage.getItem(key) === (batch.checked ? "1" : "0")) localStorage.removeItem(key);
          }
        } catch { /* The server has already saved the changes. */ }
        if (active) dispatch({ type: "saved" });
      } catch {
        if (active) dispatch({ type: "failed", message: "Progress not saved. Check your connection." });
      }
    }
    void save(saving);
    return () => { active = false; };
  }, [progressKey, releaseId, saving]);

  return (
    <section className="border-t border-foreground/20 py-6 xl:border-0 xl:pt-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className={`${styles.display} flex items-center gap-2 text-[clamp(1.375rem,6.5vw,1.875rem)]`}>
          <span className="brand-sun" aria-hidden="true" />
          What to test
        </h2>
        {tasks.length > 0 && (
          <div className="min-w-16 shrink-0 text-right text-sm font-bold text-muted-foreground tabular-nums">
            <span aria-live="polite" aria-atomic="true">{completed} of {tasks.length}<span className="sr-only"> tasks complete</span></span>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-foreground/15" aria-hidden="true">
              <div className="h-full rounded-full bg-[var(--sunset)] motion-safe:transition-[width]" style={{ width: `${completed / tasks.length * 100}%` }} />
            </div>
          </div>
        )}
      </div>
      {focus && !notes.includes(focus) && <p className="mb-3 whitespace-pre-wrap font-semibold [overflow-wrap:anywhere]">{focus}</p>}
      <div className="text-base leading-6 [overflow-wrap:anywhere]">
        {parts.map((part, index) => !part.trim() ? null : index % 2 ? (
          <label key={index} className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-primary"
              checked={checked(index)} onChange={event => {
                const checked = event.currentTarget.checked;
                // Reload can interrupt the request. Replay only changes not yet acknowledged.
                try { localStorage.setItem(`${progressKey}:${index}`, checked ? "1" : "0"); } catch { /* Optional storage */ }
                dispatch({ type: "toggle", task: index, checked });
              }} />
            <span>{part.trim()}</span>
          </label>
        ) : <p key={index} className="py-1 whitespace-pre-wrap">{part.trim()}</p>)}
      </div>
      {tasks.length > 0 && (
        <p role="status" className="mt-2 text-sm leading-5 text-muted-foreground">
          {error ? <>{error} <button type="button" className="font-semibold text-foreground underline"
            onClick={() => dispatch({ type: "retry" })}>Retry</button></>
            : saving ? "Saving progress..." : Object.keys(changes).length ? "Progress saved." : "Progress saves automatically."}
        </p>
      )}
    </section>
  );
}
