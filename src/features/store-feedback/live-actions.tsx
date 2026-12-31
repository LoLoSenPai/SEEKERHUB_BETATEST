import { useId, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, RotateCw, X } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { FileDropZone } from "@/src/components/ui/file-drop-zone";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Select } from "@/src/components/ui/select";
import { Textarea } from "@/src/components/ui/textarea";
import type { LivePage, LiveThread } from "./live-types";
import { fullCode, repliesFull, threadCapacity } from "./live-capacity";
import { afterLiveSave } from "./live-navigation";
import { feedbackTypes as types } from "./game-links";

const screenshots = ["image/jpeg", "image/png", "image/webp"];
const actions = {
  retest: "Request retest", close: "Close thread", reopen: "Reopen thread",
  confirm: "Confirm fix", still_broken: "Still broken",
};
type Action = keyof typeof actions;
type Request = { payload: Record<string, unknown>; screenshot?: File };

function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

export function createRequest(form: FormData, versionCode: number): Request {
  const title = field(form, "title");
  const description = field(form, "description");
  const type = field(form, "type");
  const installedVersion = field(form, "installedVersion");
  const file = form.get("screenshot");
  if (title.length < 3 || title.length > 120) throw new Error("Enter a title of 3 to 120 characters.");
  if (!Object.hasOwn(types, type)) throw new Error("Choose a feedback type.");
  if (description.length < 5 || description.length > 4000) throw new Error("Use 5 to 4,000 characters for the description.");
  if (installedVersion.length > 80) throw new Error("Use up to 80 characters for the installed version.");
  const screenshot = file instanceof File && file.name ? file : undefined;
  if (screenshot && (!screenshots.includes(screenshot.type) || !screenshot.size || screenshot.size > 3 * 1024 * 1024)) {
    throw new Error("Choose a JPEG, PNG or WebP screenshot up to 3 MiB.");
  }
  return {
    payload: { action: "create", versionCode, title, type, description, ...(installedVersion && { installedVersion }),
      ...(form.get("notifyByEmail") === "on" && { notifyByEmail: true }) },
    screenshot,
  };
}

export function threadRequest(thread: LiveThread, versionCode: number, action: Action | "reply", body = ""): Request {
  const base = { action, threadId: thread.id, updatedAt: thread.updatedAt };
  if (action === "reply") {
    const text = body.trim();
    if (!text || text.length > 2000) throw new Error("Enter a reply of 1 to 2,000 characters.");
    return { payload: { ...base, body: text } };
  }
  return { payload: action === "retest" ? { ...base, versionCode } : base };
}

class Conflict extends Error {}

export async function postLive(id: string, { payload, screenshot }: Request) {
  const json = JSON.stringify(payload);
  let body: FormData | string = json;
  if (screenshot) {
    body = new FormData();
    body.set("payload", json);
    body.set("screenshot", screenshot);
  }
  const response = await fetch("/api/live/" + encodeURIComponent(id), {
    method: "POST", mode: "same-origin", redirect: "error", cache: "no-store",
    headers: screenshot ? undefined : { "Content-Type": "application/json" },
    body,
  });
  const result = await response.json().catch(() => null);
  if (response.status === 409 && result?.code === fullCode) {
    throw new Error(result.error || repliesFull);
  }
  if (response.status === 409 && result?.code !== "ATTACHMENT_LIMIT") {
    throw new Conflict("This page has changed. Check that you're still signed in and refresh before trying again.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new Conflict("Check that you're signed in with the right account, then refresh.");
  }
  if (!response.ok || result?.ok !== true) {
    throw new Error(typeof result?.error === "string" && result.error ? result.error :
      "No confirmation received. Refresh to check before trying again.");
  }
}

function useLiveAction(data: LivePage, revision: string | number, threadId?: string) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const locked = useRef(false);
  const [error, setError] = useState<Error>();
  const [saved, setSaved] = useState("");
  // A refresh from another thread must not silently retarget an unfinished draft.
  const [draftRevision, setDraftRevision] = useState<typeof revision>();
  const changed = draftRevision !== undefined && draftRevision !== revision;
  const conflict = error instanceof Conflict;
  const disabled = pending || conflict || changed;

  function edit() {
    setDraftRevision(current => current ?? revision);
    setSaved("");
    if (!conflict) setError(undefined);
  }

  function send(request: () => Request, message: string, form?: HTMLFormElement) {
    if (locked.current || disabled) return;
    locked.current = true;
    setError(undefined);
    setSaved("");
    start(async () => {
      try {
        await postLive(data.id, request());
        form?.reset();
        if (form) setDraftRevision(undefined);
        setSaved(message);
        const destination = afterLiveSave(data, threadId);
        if (destination) router.replace(destination);
        else router.refresh();
      } catch (reason) {
        setError(reason instanceof Error && !(reason instanceof TypeError) ? reason :
          new Error("Check your connection and refresh to see if the change was saved."));
      } finally {
        locked.current = false;
      }
    });
  }

  const notice = <>
    <p role="status" className="text-sm text-brand empty:hidden">{pending ? "Saving..." : saved}</p>
    {error && <p role="alert" className="text-sm text-danger">{error.message}</p>}
    {conflict && <Button type="button" variant="outline" disabled={pending} onClick={() => start(() => {
      router.refresh();
      setError(undefined);
    })}>Refresh feedback</Button>}
    {!conflict && changed && <div className="space-y-2 text-sm">
      <p role="alert">{typeof revision === "number" ? "The Store version changed." : "This thread changed."} Review the update before sending.</p>
      <Button type="button" variant="outline" onClick={() => setDraftRevision(revision)}>Continue with update</Button>
    </div>}
  </>;
  return { send, edit, disabled, pending, notice };
}

export function NewFeedback({ data }: { data: LivePage }) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [attached, setAttached] = useState<File>();
  const [fileError, setFileError] = useState("");
  const { send, edit, disabled, pending, notice } = useLiveAction(data, data.versionCode);
  function attach(files: FileList | null) {
    if (!files?.length) return;
    const file = files[0];
    if (files.length !== 1 || !file.size || file.size > 3 * 1024 * 1024 || !screenshots.includes(file.type)) {
      setFileError("Choose one JPEG, PNG or WebP up to 3 MiB. No image attached.");
      return;
    }
    setFileError("");
    setAttached(file);
    edit();
  }
  return <form method="post" aria-label="New feedback" className="space-y-3" onChange={edit}
    onReset={() => { setAttached(undefined); setFileError(""); }} onSubmit={event => {
    event.preventDefault();
    const form = event.currentTarget;
    send(() => {
      const fields = new FormData(form);
      if (attached) fields.set("screenshot", attached);
      return createRequest(fields, data.versionCode);
    }, "Feedback sent.", form);
  }}>
    <fieldset disabled={pending} className="grid min-w-0 grid-cols-1 gap-3 min-[375px]:grid-cols-[minmax(0,1fr)_8.5rem] sm:grid-cols-[minmax(0,1fr)_12rem] sm:gap-4">
      <div className="grid min-w-0 grid-cols-1 gap-1.5">
        <Label htmlFor={id + "title"}>Title</Label>
        <Input id={id + "title"} name="title" required minLength={3} maxLength={120} className="px-3 text-base" />
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-1.5">
        <Label htmlFor={id + "type"}>Type</Label>
        <Select id={id + "type"} name="type" defaultValue={data.entry?.type ?? "BUG"} className="px-2 text-base sm:px-4">
          {Object.entries(types).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </Select>
      </div>
      <div className="col-span-full grid min-w-0 gap-1.5">
        <Label htmlFor={id + "description"}>Description</Label>
        <Textarea id={id + "description"} name="description" required minLength={5} maxLength={4000}
          className="min-h-24 rounded-2xl text-base" placeholder="What happened or could be better?" />
      </div>
      <div className="col-span-full grid min-w-0 items-start gap-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={id + "installed"}>Installed version (optional)</Label>
          <Input id={id + "installed"} name="installedVersion" maxLength={80} className="text-base"
            defaultValue={data.entry?.version} placeholder="On your device"
            aria-describedby={data.entry?.version ? id + "hint" : undefined} />
          {data.entry?.version && <p id={id + "hint"} className="text-xs leading-5 text-muted-foreground">From the link. Check before sending.</p>}
        </div>
        <FileDropZone disabled={pending || !!attached} onFiles={attach} className="grid min-w-0 grid-cols-1 gap-1.5 rounded-xl">
          <span className="text-sm font-medium">Screenshot (optional)</span>
          <input hidden ref={fileInput} type="file" accept={screenshots.join(",")} onChange={event => {
            attach(event.currentTarget.files);
            event.currentTarget.value = "";
          }} />
          {attached ? <div className="flex items-center justify-between gap-2 rounded-xl border border-border pl-3 text-sm">
            <span className="truncate">{attached.name}</span>
            <Button type="button" variant="ghost" aria-label="Remove screenshot" onClick={() => {
              setAttached(undefined);
              edit();
            }}><X size={16}/></Button>
          </div> : <Button type="button" variant="outline" className="h-auto min-h-11 border-dashed px-2 py-2"
            onClick={() => fileInput.current?.click()}><ImagePlus size={16}/>Attach or drop a screenshot</Button>}
          <p className="text-xs leading-5 text-muted-foreground">JPEG, PNG or WebP up to 3 MiB. Visible for 30 days. Hide personal details.</p>
          {fileError && <p role="alert" className="text-sm text-danger">{fileError}</p>}
        </FileDropZone>
      </div>
      {data.canNotify && <label className="col-span-full flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 shrink-0 accent-brand" name="notifyByEmail" />
        Email me about unread replies and retest requests
      </label>}
      <div className="col-span-full flex flex-wrap items-center justify-between gap-3">
        <p className="hidden text-sm text-muted-foreground sm:block">Store version: {data.versionName} ({data.versionCode})</p>
        <Button type="submit" className="w-full sm:w-auto" disabled={disabled}>Send feedback</Button>
      </div>
    </fieldset>
    {notice}
  </form>;
}

export function ThreadActions({ data, thread, children }: { data: LivePage; thread: LiveThread; children: React.ReactNode }) {
  const id = useId();
  const { send, edit, disabled, pending, notice } = useLiveAction(data, thread.updatedAt, thread.id);
  const [noticeAtRetest, setNoticeAtRetest] = useState(false);
  const [subscribed, setSubscribed] = useOptimistic(!!thread.notifyByEmail);
  const publisher = data.role === "publisher";
  const open = thread.status !== "CLOSED" && thread.status !== "FIXED";
  const ready = thread.status === "READY_TO_RETEST";
  const capacity = threadCapacity(thread.messages.length);
  function button(action: Action) {
    return <Button type="button" variant={action === "confirm" ? "primary" : "outline"} disabled={disabled}
      className="min-w-0 px-3 sm:px-4"
      onClick={() => {
        setNoticeAtRetest(action === "confirm" || action === "still_broken" || action === "retest");
        send(() => threadRequest(thread, data.versionCode, action), "Thread updated.");
      }}>
      {actions[action]}
    </Button>;
  }

  return <>
    {!capacity.reply && <p className="rounded-xl border bg-muted p-3 text-sm" role="note">
      {repliesFull}{" "}
      {publisher && open && !ready && !capacity.retest && capacity.close && "Only closing this thread is still possible."}
      {publisher && thread.status === "CLOSED" && !capacity.reopen && "This thread cannot be reopened."}
      {!publisher && data.canSubmitFeedback && "Use New feedback to continue in a new thread."}
    </p>}
    {publisher && open && !ready && capacity.retest && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-soft p-3 text-sm sm:px-4">
      <p>Ready to test on <strong>{data.versionName} (#{data.versionCode})</strong>?</p>
      {button("retest")}
    </div>}
    {ready && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brand-soft p-3 text-sm sm:px-4">
      {thread.retestVersionName ? <>
        <div className="flex min-w-0 items-center gap-2">
          <RotateCw size={17} aria-hidden className="shrink-0 text-brand" />
          <p>{publisher ? "Retest requested for" : "Have you tested"} <strong>{thread.retestVersionName}</strong>{publisher ? "." : "?"}
            {thread.retestVersionCode && <span className="block text-xs text-muted-foreground">Store build #{thread.retestVersionCode}</span>}
          </p>
        </div>
        {!publisher && <div className="grid w-full grid-cols-1 gap-2 min-[375px]:grid-cols-2 sm:w-auto">
          {capacity.confirm && button("confirm")}{capacity.still_broken && button("still_broken")}
        </div>}
      </> : <p>Retest version unavailable. Refresh before confirming.</p>}
    </div>}
    {noticeAtRetest && notice}
    {children}
    {open && capacity.reply && <form method="post" className="grid grid-cols-1 gap-2" onChange={() => {
      setNoticeAtRetest(false);
      edit();
    }} onSubmit={event => {
      event.preventDefault();
      setNoticeAtRetest(false);
      const form = event.currentTarget;
      send(() => threadRequest(thread, data.versionCode, "reply", field(new FormData(form), "body")), "Reply sent.", form);
    }}>
      <Label htmlFor={id}>Reply</Label>
      <Textarea id={id} name="body" required maxLength={2000} disabled={pending}
        className="min-h-20 rounded-2xl text-base" aria-describedby={id + "help"} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span id={id + "help"} className="text-xs text-muted-foreground">Up to 2,000 characters</span>
        <Button type="submit" className="w-full sm:w-auto" disabled={disabled}>Send reply</Button>
      </div>
    </form>}
    {publisher && open && capacity.close && <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
      <span className="text-sm text-muted-foreground">End without a confirmed fix</span>
      {button("close")}
    </div>}
    {publisher && thread.status === "CLOSED" && capacity.reopen && button("reopen")}
    {!publisher && (data.canNotify || thread.notifyByEmail) && <label className="flex min-h-11 items-center gap-2 border-t pt-3 text-sm text-muted-foreground">
      <input type="checkbox" className="size-4 shrink-0 accent-brand" checked={subscribed}
        disabled={disabled} onChange={event => {
          const enabled = event.currentTarget.checked;
          setNoticeAtRetest(false);
          send(() => {
            setSubscribed(enabled);
            return { payload: { action: "notifications", threadId: thread.id, updatedAt: thread.updatedAt, enabled } };
          }, enabled ? "Email updates on." : "Email updates off.");
        }} />
      Email me about updates to this thread
    </label>}
    {!noticeAtRetest && notice}
  </>;
}
