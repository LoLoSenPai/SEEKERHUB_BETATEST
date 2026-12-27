import type { ReactNode } from "react";
import type { FeedbackStatus } from "@prisma/client";
import styles from "./feedback-inbox.module.css";

export type ReportConversation = {
  status?: FeedbackStatus;
  messages?: { id: string; author: "BUILDER" | "TESTER"; body: string; createdAt: Date }[];
  testerRepliedAt?: Date | null;
  builderReadAt?: Date | null;
  builderReply: string | null;
  repliedAt: Date | null;
};

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function Conversation({ report, testerLabel, unread, children }: {
  report: ReportConversation;
  testerLabel?: string;
  unread?: boolean;
  children?: ReactNode;
}) {
  const messages = report.messages?.length ? report.messages : report.builderReply
    ? [{ id: "legacy", author: "BUILDER", body: report.builderReply, createdAt: report.repliedAt }]
    : [];
  if (!messages.length && !unread && !children) return null;
  const newReply = messages.some(message => message.author === "BUILDER" &&
    message.createdAt?.getTime() === report.repliedAt?.getTime());

  return (
    <section className={styles.conversation}>
      <div className={styles.threadHeader}>
        <h3 className="font-semibold">Conversation</h3>
        {unread && <span className={styles.unread}>
          {newReply ? "New builder reply" : report.status === "READY_TO_RETEST" ? "New retest request" : "New builder update"}
        </span>}
        {unread && !newReply && report.repliedAt && <time className="text-xs text-muted-foreground"
          dateTime={report.repliedAt.toISOString()}>{date.format(report.repliedAt)} UTC</time>}
        {children}
      </div>
      {messages.length > 0 && <ol className={styles.messages}>
        {messages.map(message => (
          <li key={message.id} data-author={message.author}>
            <div className={styles.messageMeta}>
              <strong dir="auto">{message.author === "BUILDER" ? "Publisher" : testerLabel ?? "Tester"}</strong>
              {message.createdAt && <time dateTime={message.createdAt.toISOString()}>
                {date.format(message.createdAt)} UTC
              </time>}
            </div>
            <p dir="auto">{message.body}</p>
          </li>
        ))}
      </ol>}
    </section>
  );
}
