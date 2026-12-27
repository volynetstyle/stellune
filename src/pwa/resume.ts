/** Where a reload leads. The planetarium sets it to the scene on screen (src/app/runtime/recover.ts). */
export const resume = { address: () => location.href };

export function reopen() {
  const address = resume.address();
  if (address === location.href) location.reload();
  else location.replace(address);
}
