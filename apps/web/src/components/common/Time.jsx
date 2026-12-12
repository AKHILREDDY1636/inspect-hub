import { formatTime, formatTimeFull } from './format.js';

/** A timestamp: compact on screen, the full date and time in its tooltip. */
export function Time({ value }) {
  if (!value) return '—';
  return (
    <time dateTime={value} title={formatTimeFull(value)}>
      {formatTime(value)}
    </time>
  );
}
