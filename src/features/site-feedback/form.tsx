"use client";

import { useRef, useState, type FormEvent } from "react";
import { Bug, CheckCircle2, Lightbulb, MessageSquare, Send } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { Textarea } from "@/src/components/ui/textarea";
import { categories, categoryLabels, maxLength, messageError, minLength } from "./feedback";

const icons = { BUG: Bug, IDEA: Lightbulb, OTHER: MessageSquare };
const hints = {
  BUG: "Which page were you on? What happened, and what did you expect?",
  IDEA: "What would you like to do on SeekerHub? How would it help?",
  OTHER: "What would you like the SeekerHub team to know?",
};

export function SiteFeedbackForm({ signedIn, allowReply }: { signedIn: boolean; allowReply: boolean }) {
  const [category, setCategory] = useState<typeof categories[number]>("BUG");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const status = useRef<HTMLParagraphElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const invalid = messageError(message);
    if (invalid) {
      setError(invalid);
      event.currentTarget.querySelector("textarea")?.focus();
      return;
    }
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/site-feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category, message, website: fields.get("website"), mayContact: allowReply && fields.has("mayContact"),
        }),
      });
      if (response.status === 201) {
        setMessage("");
        setSent(true);
      } else {
        setError(response.status === 429 ? "Too many attempts. Please try again in an hour."
          : response.status === 403 ? "Please open SeekerHub directly and try again."
          : "Could not send feedback. Check your message and try again later.");
      }
    } catch {
      setError("Could not confirm delivery. Check your connection before trying again.");
    } finally {
      setPending(false);
      requestAnimationFrame(() => status.current?.focus());
    }
  }

  return <div className="rounded-2xl border border-border bg-card p-4 sm:p-6">
    {!sent && <form method="post" onSubmit={submit} aria-busy={pending}>
      <fieldset disabled={pending} className="min-w-0 space-y-5">
        <legend className="mb-2 text-sm font-bold">What is this about?</legend>
        <div className="grid grid-cols-3 gap-2">
          {categories.map(value => {
            const Icon = icons[value];
            return <label key={value} className="cursor-pointer">
              <input className="peer sr-only" type="radio" name="category" value={value}
                checked={category === value} onChange={() => setCategory(value)} />
              <span className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-input text-sm font-semibold peer-checked:border-brand peer-checked:bg-brand-soft peer-checked:text-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
                <Icon size={16} aria-hidden />{categoryLabels[value]}
              </span>
            </label>;
          })}
        </div>
        <div hidden>
          <label>Leave blank<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <label htmlFor="message" className="text-sm font-bold">Message</label>
            <span className="text-xs tabular-nums text-muted-foreground">{message.length} / {maxLength}</span>
          </div>
          <Textarea id="message" name="message" required minLength={minLength} maxLength={maxLength}
            className="block rounded-xl bg-background text-base" aria-describedby="safety result"
            placeholder={hints[category]} value={message} onChange={event => {
              setMessage(event.target.value);
              setError("");
            }} />
          <p id="safety" className="mt-2 text-sm leading-5 text-muted-foreground">
            Text only, no links. Never share passwords, private keys, recovery phrases or other secrets.
          </p>
        </div>
        {allowReply ? <label className="flex cursor-pointer items-start gap-3 text-sm leading-5">
          <input type="checkbox" name="mayContact" autoComplete="off" className="size-5 shrink-0 accent-brand" />
          The team may reply to my verified account email.
        </label> : <p className="text-sm text-muted-foreground">
          {signedIn ? "You can send feedback without a verified email, but we can't reply." : "No sign-in required. We can't reply to visitor feedback."}
        </p>}
        <Button type="submit" className="w-full bg-brand text-background sm:w-auto">
          <Send size={16} aria-hidden />{pending ? "Sending..." : "Send feedback"}
        </Button>
      </fieldset>
    </form>}
    <p ref={status} id="result" tabIndex={-1} role="status"
      className={sent ? "flex items-center gap-3 font-semibold text-brand" : "text-sm font-semibold text-danger not-empty:mt-3"}>
      {sent ? <><CheckCircle2 className="shrink-0" aria-hidden />Thanks! Your feedback was sent to the SeekerHub team.</> : error}
    </p>
  </div>;
}
