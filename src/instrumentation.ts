/** Vercel runs in UTC and does not let you set TZ, which would make "today" start at the wrong hour. */
export function register() {
  if (process.env.LIFEOS_TIMEZONE) process.env.TZ = process.env.LIFEOS_TIMEZONE;
}
