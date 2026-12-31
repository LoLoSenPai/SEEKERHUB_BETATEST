// Plain text only: keep link labels, never render publisher HTML or load embedded images.
export function librarySummary(description?: string | null) {
  return (description ?? "")
    .replace(/^\s*(?:```|~~~).*$/gm, " ")
    .replace(/^\s*(?:[-*_]{3,}|=+)\s*$/gm, " ")
    .replace(/^\s*(?:>\s*)+/gm, "")
    .replace(/^\s*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s*)?)/gm, "")
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, " ")
    .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, "$1")
    .replace(/(`+|\*{1,3}|~~)([^\n]+?)\1/g, "$2")
    .replace(/(?<!\w)_{1,3}([^_\n]+)_{1,3}(?!\w)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
