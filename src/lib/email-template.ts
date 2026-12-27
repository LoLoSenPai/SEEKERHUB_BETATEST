export type EmailApp = { label: string; details?: string; icon?: Buffer };

export type EmailInput = {
  to: string;
  subject: string;
  heading?: string;
  section: "Account" | "Moderation" | "Publishing" | "Testing";
  text: string;
  footer?: string;
  notification?: { key: string };
  app?: EmailApp;
} & (
  | { actionLabel: string; actionUrl: string; secondary?: { label: string; url: string }; code?: never }
  | { code: string; actionLabel?: never; actionUrl?: never; secondary?: never }
);

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

function appRow({ label, details, icon }: EmailApp) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="margin-bottom:20px">
    <tr>${icon ? '<td width="64"><img src="cid:app-icon" width="52" height="52" style="display:block;border-radius:12px" alt=""></td>' : ""}
    <td><strong style="font-size:19px;line-height:1.35">${escapeHtml(label)}</strong>
    ${details ? `<div style="font-size:14px;line-height:1.5;color:#465768">${escapeHtml(details)}</div>` : ""}</td></tr>
  </table>`;
}

export function renderEmail(input: EmailInput, origin: string) {
  const { app, code, secondary, actionUrl, actionLabel } = input;
  const heading = input.heading ?? input.subject;
  const footer = input.footer ?? "If you didn't request this, you can ignore this email.";
  const text = [
    heading, app && [app.label, app.details].filter(Boolean).join(" | "), input.text,
    code ?? `${actionLabel}: ${actionUrl}`, secondary && `${secondary.label}: ${secondary.url}`,
    footer, "SeekerHub by LoLo Labs",
  ].filter(Boolean).join("\n\n");
  const action = code !== undefined
    ? `<strong style="display:inline-block;font:700 29px/1.6 monospace;letter-spacing:5px;color:#073841;background:#ddfafb;padding:6px 16px;border-radius:10px">${escapeHtml(code)}</strong>`
    : `<a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:14px 22px;background:#59edf2;color:#04181c;font-size:16px;line-height:20px;font-weight:700;border-radius:12px;text-decoration:none">${escapeHtml(actionLabel)}</a>`;
  const logo = new URL("/brand/favicon-white-32.png", origin).href;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#eff4f7;color:#09111a;font-family:Arial,Helvetica,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(input.text)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#eff4f7">
    <tr><td align="center" style="padding:28px 12px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff"
        style="max-width:540px;table-layout:fixed;border-radius:20px;text-align:left;overflow-wrap:anywhere">
        <tr><td bgcolor="#08121c" style="padding:24px 26px 26px;border-radius:20px 20px 0 0;color:#ffffff;background-image:linear-gradient(115deg,#05090e 25%,#072034 70%,#085960)">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
            <td><img width="26" height="26" alt="" src="${escapeHtml(logo)}" style="display:block"></td>
            <td align="right" style="color:#9df8fa;font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase">${input.section}</td>
          </tr></table>
          <h1 style="font-size:27px;line-height:1.2;letter-spacing:-0.6px;margin:22px 0 0">${escapeHtml(heading)}</h1>
        </td></tr>
        <tr><td style="padding:26px">
          ${app ? appRow(app) : ""}
          <p style="font-size:16px;color:#344457;line-height:1.55;margin:0 0 22px">${escapeHtml(input.text)}</p>
          ${action}
          ${secondary ? `<a href="${escapeHtml(secondary.url)}" style="display:inline-block;padding:14px 16px;font-size:15px;line-height:20px;color:#105967;font-weight:bold">${escapeHtml(secondary.label)}</a>` : ""}
          <p style="margin:24px 0 0;border-top:1px solid #dfe7ed;padding-top:16px;font-size:13px;line-height:1.55;color:#506174">${escapeHtml(footer)}</p>
        </td></tr>
      </table>
      <p style="margin:18px 0 0;font-size:12px;color:#526373"><strong>SeekerHub</strong> by LoLo Labs</p>
    </td></tr>
  </table>
</body></html>`;
  return {
    subject: input.subject, text, html,
    ...(app?.icon && { attachments: [{
      filename: "app-icon.jpg", content: app.icon.toString("base64"), contentId: "app-icon", contentType: "image/jpeg",
    }] }),
  };
}
