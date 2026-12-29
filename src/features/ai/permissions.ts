export const permissions = {
  feedback: "Read feedback and tester conversations",
  screenshots: "Read attached feedback screenshots",
  builds: "Upload signed APK drafts",
  images: "Add or replace app profile images",
  profile: "Propose app creation and profile edits",
  private: "Propose private releases",
  open: "Propose unlisted or public releases",
  invites: "Propose release invitations",
  replies: "Propose replies and retest requests",
} as const;

export type Permission = keyof typeof permissions;
export const modes = {
  READ_ONLY: "Read Only",
  ASK: "Ask Before Acting",
  FULL: "Full Access",
} as const;
export type Mode = keyof typeof modes;
export function modeName(value: string) {
  return Object.hasOwn(modes, value) ? modes[value as Mode] : "Legacy permissions";
}

export function modeScopes(mode: Mode): Permission[] {
  return mode === "READ_ONLY" ? ["feedback", "screenshots"] : Object.keys(permissions) as Permission[];
}
export const readTools = ["list_apps", "list_builds", "get_analytics", "get_feedback", "get_feedback_screenshot"];
export const uploadTools = ["start_upload", "finalize_upload", "upload_image"];
export const actions = {
  prepare_upload: "Approve file upload",
  create_app: "Create app",
  update_listing: "Update app profile",
  publish_build: "Publish build",
  create_invite: "Create invite link",
  reply_feedback: "Send reply",
  request_retest: "Request retest",
} as const;
export type Action = keyof typeof actions;

export function allowed(tool: string, scopes: string[], projectId: string | null, open?: boolean) {
  const has = (permission: Permission) => scopes.includes(permission);
  switch (tool) {
    case "get_connection":
    case "list_apps":
    case "list_builds":
    case "get_analytics":
    case "get_action": return true;
    case "get_feedback": return has("feedback");
    case "get_feedback_screenshot": return has("feedback") && has("screenshots");
    case "prepare_upload": return has("builds") || has("images");
    case "start_upload":
    case "finalize_upload": return has("builds");
    case "upload_image": return has("images");
    case "create_app": return !projectId && has("profile");
    case "update_listing": return has("profile");
    case "publish_build": return open === undefined ? has("open") || has("private") : has(open ? "open" : "private");
    case "create_invite": return has("invites");
    case "reply_feedback":
    case "request_retest": return has("feedback") && has("replies");
    default: return false;
  }
}
