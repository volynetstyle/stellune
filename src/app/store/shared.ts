export const utcInputValue = (date: Date) => date.toISOString().slice(0, 19);
export const isMobile = () => typeof window !== 'undefined' && window.innerWidth <= 760;
export const isEditingDate = () =>
  typeof document !== 'undefined' && document.activeElement?.id === 'date-utc';
