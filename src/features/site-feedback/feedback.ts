export const categories = ["BUG", "IDEA", "OTHER"] as const;
export const categoryLabels = { BUG: "Bug", IDEA: "Idea", OTHER: "Other" };
export const minLength = 10;
export const maxLength = 1500;

export function messageError(message: string) {
  const text = message.trim();
  if (text.length < minLength || message.length > maxLength || !/[\p{L}\p{N}]/u.test(text)) {
    return `Describe your feedback in ${minLength} to ${maxLength} characters.`;
  }
  if (/\b(?:https?:\/\/|www\.|t\.me\/|discord\.gg\/)|\/(?:invite|claim)\//i.test(text)) {
    return "Remove links, including private invitations. You can name the page instead.";
  }
  if (/[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]/u.test(message.replace(/[\r\n\t]/g, "")) ||
    /^(.)\1{9,}$/u.test(text)) {
    return "Please use plain text to describe your feedback.";
  }
}
