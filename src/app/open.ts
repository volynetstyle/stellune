// Starts the planetarium on its page (src/pages/sky.astro).
void import('./main.ts').catch(() => {
  const message = 'Could not load the planetarium. Reload to try again.';
  document.body.dataset.error = message;
  document.getElementById('status')!.textContent = message;
});
