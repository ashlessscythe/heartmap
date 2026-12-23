// Kids in a family space. A kid is a person with kid = 1 and one or more parents (the guardians table). Their parents
// keep their page and write about them; the kid has no account and never uses the app. From MIN_AGE a parent can
// invite them, and once they join they're a member like anyone else (kid = 0; the parents stay on record, since
// "Parents only" moments and shared gift ideas go by them).

/** Heartmap is for people this old and up. */
export const MIN_AGE = 13;
/** What a phone on an app up to 1.23 is told when it asks for something as a kid. */
export const NOT_FOR_KIDS = `Heartmap is for ages ${MIN_AGE} and up now. Give the phone back to a parent, then update the app.`;

/** Whole years old on `now`, from 'MM-DD' and a year; null when either is missing. */
export function ageOf(md, year, now = Date.now()) {
  if (!md || !year) return null;
  const today = new Date(now).toISOString().slice(0, 10);
  return Number(today.slice(0, 4)) - Number(year) - (today.slice(5) < md ? 1 : 0);
}
