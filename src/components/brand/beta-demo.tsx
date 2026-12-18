"use client";

import { useRef, useState } from "react";
import { ArrowRight, Check, CirclePlay, X } from "lucide-react";
import { Button } from "@/src/components/ui/button";

const stages = ["Publish", "Test", "Review"];
const issues = ["The compass freezes after I open the map.", "I’d love an offline map for long hikes."];
const rules = ["Private invite", "Seeker Genesis Token"];

export function BetaDemo() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const [audience, setAudience] = useState(0);
  const [issue, setIssue] = useState(0);
  const [replied, setReplied] = useState(false);

  function reset() {
    setStep(0);
    setAudience(0);
    setIssue(0);
    setReplied(false);
  }

  return <>
    <button className="home-secondary" onClick={() => { reset(); dialog.current?.showModal(); }} aria-haspopup="dialog">
      <CirclePlay size={19} aria-hidden="true" />Try the demo
    </button>
    <dialog ref={dialog} className="m-auto max-h-[92dvh] w-[min(94%,31rem)] overflow-y-auto rounded-3xl bg-card p-5 text-foreground shadow-2xl backdrop:bg-[#000d29]/65 sm:p-7" aria-labelledby="demo-title">
      <div className="flex items-center justify-between">
        <h2 id="demo-title" className="text-sm font-bold">SeekerHub · Interactive demo</h2>
        <Button size="sm" variant="ghost" aria-label="Close demo" onClick={() => dialog.current?.close()}><X size={20} /></Button>
      </div>
      <ol className="mb-5 mt-3 grid grid-cols-3 gap-2 text-xs font-bold">
        {stages.map((stage, index) => <li key={stage} aria-current={index === step ? "step" : undefined}
          className={index <= step ? "border-t-2 border-brand pt-2 text-brand" : "border-t-2 border-border pt-2 text-muted-foreground"}>{index+1}. {stage}</li>)}
      </ol>
      <div className="mb-4 flex min-w-0 items-center gap-3">
        <div className="aster-icon size-14 rounded-2xl" />
        <div><strong>Aster Trails</strong><p className="text-xs text-muted-foreground">v1.4.0 · Android · 42 MB</p></div>
      </div>
      <div aria-live="polite">
        <h3 className="text-xl font-extrabold">{["Who can test your build?", "Try the tester’s view", "Back in your inbox"][step]}</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {step === 0 ? "Your sample APK is ready. Choose who can use your link." : step === 1 ?
            (audience ? "A tester with verified SGT ownership opens the map. What would they tell you?" : "A guest opens the map. What would they tell you?") :
            "Feedback stays with the build it came from. Reply when the next version is ready."}
        </p>
        <div className="my-5 grid gap-2">
          {step < 2 ? (step ? issues : rules).map((text, i) => <button key={text} type="button" aria-pressed={(step ? issue : audience) === i}
            className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border p-3 text-left text-sm font-semibold aria-pressed:border-brand aria-pressed:bg-brand-soft"
            onClick={() => step ? setIssue(i) : setAudience(i)}>{text}{(step ? issue : audience) === i && <Check className="size-4 shrink-0 text-brand" />}</button>)
            : <div className="space-y-2 rounded-xl bg-muted p-4 text-sm">
                <strong>{issue ? "Idea" : "Bug"} · {replied ? "Ready to retest" : "New"}</strong>
                <p>{issues[issue]}</p>
                {replied && <p className="mt-3 border-t border-border pt-3 font-semibold">Your reply: Thanks! Please try v1.4.1 and let us know how it goes.</p>}
              </div>}
        </div>
      </div>
      <Button className="w-full" onClick={() => {
        if (step < 2) setStep(step + 1);
        else if (!replied) setReplied(true);
        else reset();
      }}>{replied ? "Restart demo" : ["Preview invite", "Send sample feedback", "Reply and request a retest"][step]}<ArrowRight size={16} /></Button>
      <p className="mt-3 text-center text-xs text-muted-foreground">Simulation only. Nothing is sent, signed or downloaded.</p>
    </dialog>
  </>;
}
