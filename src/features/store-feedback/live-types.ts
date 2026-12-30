import type { FeedbackAuthor, FeedbackStatus, FeedbackType } from "@prisma/client";
import type { GameEntry } from "./game-links";

export type LiveThread = {
  id: string;
  title: string;
  type: FeedbackType;
  description: string;
  installedVersion: string | null;
  versionName: string;
  versionCode: number;
  createdAt: string;
  updatedAt: string;
  hasScreenshot: boolean;
  unread: boolean;
  needsReply: boolean;
  notifyByEmail?: boolean;
  status: FeedbackStatus;
  retestVersionName: string | null;
  messages: { id: string; author: FeedbackAuthor; body: string; createdAt: string }[];
};

export type StorePresentation = {
  listingDescription?: string | null;
  listingIcon?: string | null;
  listingBanner?: string | null;
  listingScreenshots?: string[];
};

export type LivePage = StorePresentation & {
  inbox?: "unread" | "needsReply";
  canNotify?: boolean;
  entry?: GameEntry;
  id: string;
  name: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  isPublic: boolean;
  canSubmitFeedback: boolean;
  role: "visitor" | "tester" | "publisher";
  threads: LiveThread[];
  nextCursor: string | null;
  signInUrl: string;
  backUrl: string;
};
