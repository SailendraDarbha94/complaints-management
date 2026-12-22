/**
 * Today, in the council's own calendar.
 *
 * Every date a form defaults to is a council-local date, not the browser's. An officer in
 * Bengaluru at half past midnight and a server running in UTC must agree about what day it
 * is, because these dates start statutory periods.
 *
 * A function, worked out each time it is asked. It was a constant, fixed when the page's
 * code first loaded - so a tab opened on Monday and left open filled Tuesday's RTI forms
 * with Monday, refused Tuesday as "in the future", and dated the officer's s.11 decision a
 * day early without showing the date at all.
 */
export function todayInIndia(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
