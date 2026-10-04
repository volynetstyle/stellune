/** Keep line boundaries: GLSL preprocessor directives and concatenated chunks need them. */
export function minifyShader(source: string): string {
  return "\n" + source
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => " " + "\n".repeat((comment.match(/\n/g) ?? []).length))
    .replace(/\/\/[^\n\r]*/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n") + "\n";
}
