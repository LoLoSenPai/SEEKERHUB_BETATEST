"use client";

import { useEffect, useReducer, useRef, type Dispatch } from "react";
import { ArrowRight, Check, CirclePlay, X } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { Textarea } from "@/src/components/ui/textarea";
import { AsterInvite } from "./aster-invite";
import { builds, examples, initialDemo, updateDemo, type DemoAction, type DemoState } from "./demo-data";

const stages = ["Invite", "Test", "Review", "Retest"];
const titles = {
  Invite: "Who can test your build?",
  Test: "Your beta invitation",
  Review: "Back in your inbox",
  Retest: `Try the update on ${builds.target}`,
  Result: `Retest result · ${builds.target}`,
};
const choice = "flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-xl border border-border p-3 text-left font-semibold hover:border-brand aria-pressed:border-brand aria-pressed:bg-brand-soft";

export function DemoPanel({ state, dispatch }: { state: DemoState; dispatch: Dispatch<DemoAction> }) {
  const { step, sgt, type, description, fixed } = state;
  const current = step === "Result" ? "Retest" : step;
  return <>
    <ol className="mb-5 grid grid-cols-4 gap-2 text-xs font-bold">
      {stages.map((stage, index) => <li key={stage} aria-current={stage === current ? "step" : undefined}
        className={index <= stages.indexOf(current) ? "border-t-2 border-brand pt-2 text-brand" : "border-t-2 border-border pt-2 text-muted-foreground"}>
        {index + 1}. {stage}
      </li>)}
    </ol>
    <h3 id="demo-stage" tabIndex={-1} className="mb-4 text-2xl font-extrabold tracking-tight">{titles[step]}</h3>
    {step !== "Test" && <div className="mb-5 flex items-center gap-3">
      <div className="aster-icon size-14 shrink-0 rounded-2xl" />
      <div><strong>Aster Trails</strong><p className="text-muted-foreground">
        {step === "Retest" || step === "Result" ? builds.target : builds.original} · Android APK · 42 MB
      </p></div>
    </div>}

    {step === "Invite" && <>
      <p className="mb-3 text-muted-foreground">Your sample APK is ready. Choose who can use your private link.</p>
      <div role="group" aria-label="Invite access" className="mb-5 grid gap-2">
        {["Private invite", "Seeker Genesis Token"].map((label, index) => (
          <button key={label} type="button" className={choice} aria-pressed={sgt === Boolean(index)}
            onClick={() => dispatch({ kind: "audience", sgt: Boolean(index) })}>
            <span>{label}<span className="block text-xs font-normal text-muted-foreground">
              {index ? "Only verified SGT holders" : "Anyone with the link can join as a guest"}
            </span></span>
            {sgt === Boolean(index) && <Check size={18} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <Button className="w-full" onClick={() => dispatch({ kind: "preview" })}>
        Preview invite <ArrowRight size={16} aria-hidden="true" />
      </Button>
    </>}

    {step === "Test" && <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 md:gap-8">
      <AsterInvite sgt={sgt} />
      <form className="grid min-w-0 gap-4 rounded-2xl border border-border bg-surface p-4" autoComplete="off"
        onSubmit={event => { event.preventDefault(); dispatch({ kind: "send" }); }}>
        <div>
          <h4 className="text-xl font-extrabold">Give feedback</h4>
          <p className="mt-1 text-muted-foreground">Testing {builds.original} · Pick a sample and edit it.</p>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-semibold">Feedback type</legend>
          {(["Bug", "Idea"] as const).map(key => (
            <button type="button" key={key} className={choice} aria-pressed={key === type}
              onClick={() => dispatch({ kind: "example", type: key })}>
              {key} · {examples[key].label}
              {key === type && <Check size={16} aria-hidden="true" />}
            </button>
          ))}
        </fieldset>
        <label className="grid gap-2 font-semibold">
          {type === "Bug" ? "What happened?" : "What would you change?"}
          <Textarea value={description} className="rounded-xl text-base font-normal" required maxLength={500}
            onChange={event => dispatch({ kind: "edit", description: event.target.value })} />
        </label>
        <Button type="submit" disabled={!description.trim()} className="h-auto min-h-11">Send sample feedback</Button>
      </form>
    </div>}

    {(step === "Review" || step === "Retest" || step === "Result") && <>
      <div className="mb-4 grid gap-2 rounded-2xl bg-surface p-4">
        <span className="text-xs text-muted-foreground">Reported on {builds.original}</span>
        <strong>{type} · {step === "Review" ? "New" : step === "Retest" ? "Ready to retest" : fixed ? "Fixed" : "In progress"}</strong>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{description}</p>
        {step !== "Result" && <div className="mt-2 border-t border-border pt-3">
          <strong>{step === "Review" ? "Sample reply" : "Developer reply"} · {builds.target}</strong>
          <p className="mt-1">{examples[type].reply}</p>
        </div>}
      </div>
      {step === "Review" && <>
        <p className="mb-4 text-muted-foreground">The new build is published. Ask the tester to check {builds.target} instead of {builds.original}.</p>
        <Button className="h-auto min-h-11 w-full" onClick={() => dispatch({ kind: "request" })}>Reply and request a retest</Button>
      </>}
      {step === "Retest" && <fieldset>
        <legend className="mb-3 font-semibold">What happened when you tried {builds.target}?</legend>
        <div className="flex flex-wrap gap-2">
          {[true, false].map(answer => <Button key={String(answer)} className="grow" variant={answer ? "primary" : "outline"}
            onClick={() => dispatch({ kind: "answer", version: builds.target, fixed: answer })}>
            {answer ? "Fixed" : "Still happening"}
          </Button>)}
        </div>
      </fieldset>}
      {step === "Result" && <>
        <p className="mb-4" role="status">{fixed ? "Fixed · The tester confirmed the change" : "Still happening · The report is back in progress"} on {builds.target}.</p>
        <Button className="w-full" onClick={() => dispatch({ kind: "reset" })}>Restart demo</Button>
      </>}
    </>}
  </>;
}

export function BetaDemo() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, dispatch] = useReducer(updateDemo, initialDemo);

  useEffect(() => {
    const modal = dialog.current;
    if (!modal?.open) return;
    modal.scrollTop = 0;
    modal.querySelector<HTMLElement>("#demo-stage")?.focus({ preventScroll: true });
  }, [state.step]);

  return <>
    <button className="home-secondary" type="button" data-traffic="demo" onClick={() => dialog.current?.showModal()} aria-haspopup="dialog">
      <CirclePlay size={19} aria-hidden="true" />Try the demo
    </button>
    <dialog ref={dialog} onClose={() => dispatch({ kind: "reset" })} aria-labelledby="demo-title" aria-describedby="demo-notice"
      className={`m-auto max-h-[92dvh] w-[94%] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card text-sm text-foreground shadow-2xl backdrop:bg-black/65 ${state.step === "Test" ? "max-w-4xl" : "max-w-md"}`}>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-card px-4 pt-3 sm:px-7">
        <h2 id="demo-title" className="font-bold">SeekerHub · Interactive demo</h2>
        <Button variant="ghost" className="size-11 p-0" aria-label="Close demo" onClick={() => dialog.current?.close()}>
          <X size={20} aria-hidden="true" />
        </Button>
      </div>
      <div className="px-4 pb-5 sm:px-7 sm:pb-7">
        <p id="demo-notice" className="mb-4 text-xs text-muted-foreground">Simulation only. Nothing is sent, signed or downloaded.</p>
        <DemoPanel state={state} dispatch={dispatch} />
      </div>
    </dialog>
  </>;
}
