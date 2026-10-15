import { createStore, leaf } from '@volynets/reflex-store';
import { MAX_DATE, MIN_DATE } from '../../runtime/controls.ts';
import type { TimeCommands } from './commands.ts';
import { isEditingDate, utcInputValue } from './shared.ts';

export function createTimeStore(initialDate: Date, commands: Partial<TimeCommands> = {}) {
  let resumeRate = 1;
  const store = createStore(
    {
      currentDate: leaf(initialDate),
      eventDay: utcInputValue(initialDate).slice(0, 10),
      dateDraft: utcInputValue(initialDate),
      scale: 1,
      validationMessage: '',
      changeDate(value: Date) {
        const timestamp = value.getTime();
        if (!Number.isFinite(timestamp)) {
          this.validationMessage = 'Enter a valid date and time.';
          return;
        }
        if (timestamp < MIN_DATE || timestamp > MAX_DATE) {
          this.validationMessage = 'Choose a date between 1900 and 2100.';
          return;
        }
        this.validationMessage = '';
        this.currentDate = leaf(value);
        this.eventDay = utcInputValue(value).slice(0, 10);
        this.dateDraft = utcInputValue(value);
        commands.setDate?.(value);
      },
      setRate(value: number) {
        if (!Number.isFinite(value)) return;
        if (value !== 0) resumeRate = value;
        this.scale = value;
        commands.setRate?.(value);
      },
      acceptFrame(date: Date, rate: number) {
        this.currentDate = leaf(date);
        this.eventDay = utcInputValue(date).slice(0, 10);
        this.scale = rate;
        if (!isEditingDate()) this.dateDraft = utcInputValue(date);
      },
      goToNow() {
        this.changeDate(new Date());
        this.setRate(1);
      },
      shiftDate(days: number) {
        this.changeDate(new Date(this.currentDate.getTime() + days * 86_400_000));
      },
      togglePlayback() {
        this.setRate(this.scale === 0 ? resumeRate : 0);
      },
      reverse() {
        this.setRate(-(Math.abs(this.scale) || Math.abs(resumeRate)));
      },
      selectRate(rate: number) {
        this.setRate((this.scale < 0 ? -1 : 1) * rate);
      },
    },
    { name: 'Stellune.time' },
  );
  return store;
}
export type TimeStore = ReturnType<typeof createTimeStore>;
