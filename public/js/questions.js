// The question of the day on the wall. Everyone in a space gets the same one on the same day, worked out here from the
// space and the date, so nothing has to be fetched. Answers keep the question's id (its letter and place in the list),
// so only ever add at the end of a list, and reword only fixes.

const LISTS = {
  // For everyone.
  g: [
    'What made you laugh this week?', 'What’s the best thing you ate lately?', 'What small thing made today better?', 'What song is stuck in your head?',
    'What are you looking forward to?', 'If today had a title, what would it be?', 'What’s something you learned recently?', 'What would you do with a surprise day off tomorrow?',
    'What’s your perfect breakfast?', 'Which place would you go back to tomorrow?', 'What’s a smell that takes you right back somewhere?', 'What’s the best gift you ever got?',
    'What are you proud of lately?', 'What’s your go-to snack, no judging?', 'What’s a movie you could watch forever?', 'What’s the kindest thing someone did for you?',
    'What would your superpower be, and what would you really use it for?', 'Beach, mountains or couch?', 'What’s one thing you’d like to get better at?', 'What’s the last photo you took?',
    'What was your favorite toy or game as a kid?', 'What’s something you believed for way too long?', 'What’s your hidden talent?', 'Who would play you in a movie?',
    'What’s the best advice you ever ignored?', 'What’s a tiny thing you’re picky about?', 'What did you want to be when you grew up?', 'What’s the weirdest food you like?',
    'What’s a word you love?', 'What’s one thing on your bucket list?', 'What’s your favorite season, and why?', 'What would you cook to impress someone?',
    'What’s the longest you’ve ever stayed awake, and why?', 'What’s a rule you’d make for the whole world?', 'What animal are you today?', 'What’s your comfort show?',
    'What’s something you’re grateful for today?', 'What’s your favorite room at home?', 'What’s the best trip you ever took?', 'What’s a skill everyone should have?',
    'What’s your most useless fact?', 'What would you put in a time capsule this year?', 'What’s something that always makes you feel better?', 'What’s a chore you secretly like?',
    'What’s the best birthday you remember?', 'If you could have dinner with anyone, who would it be?', 'What’s your earliest memory?', 'What’s a sound you love?',
    'What’s the bravest thing you’ve done?', 'What’s your unpopular food opinion?', 'What would you name a boat?', 'What’s the best thing about where you live?',
    'What do you do when you can’t sleep?', 'What’s a book or story that stayed with you?', 'What’s your ideal rainy day?', 'What’s one thing you’d tell yourself ten years ago?',
    'What’s something new you’d like to try this year?', 'Pancakes or waffles? Defend your answer.', 'What’s the most fun you’ve had doing nothing?', 'What’s been the best part of this month?',
  ],
  // Families.
  f: [
    'What’s your favorite family story?', 'Which family recipe should never be lost?', 'Who in the family makes you laugh the most?', 'What’s a family tradition you want to keep?',
    'What’s a tradition we should start?', 'What did you get from your parents, for better or worse?', 'What’s the funniest thing a kid in this family ever said?', 'What’s our best holiday memory?',
    'What was your bedtime like as a kid?', 'Where should our next family trip be?', 'What’s something you learned from a grandparent?', 'Which old photo do you love most?',
    'What’s a saying only our family understands?', 'What was dinner like when you were little?', 'What’s a time someone here helped you?', 'Who are you most like in this family?',
    'What game would you win against all of us?', 'What’s something about you that we don’t know?', 'What trouble did you get into as a kid?', 'What should we all do together this month?',
  ],
  // Couples.
  c: [
    'What did you first notice about me?', 'What’s your favorite day we’ve had together?', 'What little thing do I do that you love?', 'Where should we go next, just us?',
    'What’s our song, and why?', 'What’s a date you’d repeat exactly?', 'When did you laugh hardest with me?', 'What’s something we should learn together?',
    'What’s a perfect Sunday for the two of us?', 'What do you brag about when I’m not there?', 'What would our cooking show be called?', 'What’s a small thing I can do for you this week?',
    'What’s a memory of us you think about often?', 'What have we gotten better at?', 'What’s a dream you haven’t told me about?', 'What’s our best inside joke?',
    'What would you like more of from us?', 'What did you think on our first day together?', 'What’s a trip you still smile about?', 'What are you looking forward to with me?',
  ],
};

export const questionText = (id) => LISTS[id?.[0]]?.[Number(id.slice(1))] || 'Question of the day';

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
/** The question for a day ('YYYY-MM-DD') in a space: { id, text }. None comes round again until all have. */
export function questionFor(space, day, kind) {
  const pool = [...LISTS.g.map((_, i) => `g${i}`), ...(LISTS[kind] || []).map((_, i) => `${kind}${i}`)];
  let seed = 7;
  for (const ch of space) seed = (seed * 31 + ch.charCodeAt(0)) % 1000003;
  let step = Math.round(pool.length * 0.38);
  while (gcd(step, pool.length) !== 1) step++;
  const n = Math.round(Date.parse(`${day}T00:00:00Z`) / 86400e3);
  const id = pool[(seed + n * step) % pool.length];
  return { id, text: questionText(id) };
}
