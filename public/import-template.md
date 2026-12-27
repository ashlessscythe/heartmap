# Heartmap import template

This file has three parts: a prompt to paste into any AI chat, the format it must return, and a filled-in example.

How to use it:
1. Copy everything below the line "Prompt" into ChatGPT, Claude, Gemini or any LLM.
2. Under it, paste your old notes: texts, a notes app dump, a spreadsheet, or a photo of a paper journal.
3. Save what it returns as a `.json` file and open it in Heartmap (Settings, Import and export, then Import a file). You will see a preview before anything is saved, and you can undo the whole import in one tap.
4. Photos: if the notes name photo files (like `IMG_0412.jpg`), pick the `.json` and those photos together when you import, or put them all in one `.zip`. They're matched by file name.

## Prompt

You are turning someone's notes about time spent together into a Heartmap import file.

Return ONLY one JSON object, with no words before or after it and no code fences. Follow the format below exactly.

Rules:
- One entry in "moments" for each date, happening, journal entry, trip, milestone or plan you find in the notes.
- "date" is required and must be a real day written YYYY-MM-DD. If only a month is known, use the 1st and say so in "note". If no date can be worked out, leave that moment out.
- "kind" is one of: date (an outing or time together), happening (something that just happened, not an outing: a talk, a surprise, a funny moment), journal (something written to look back on: thoughts, feelings, a diary or paper journal page), trip (more than a day away; give "end_date" if known), milestone (an anniversary, moving in, a first), plan (something in the future).
- "title" is short, like a diary heading: "Ice skating", "Weekend in Lisbon".
- "place" is the name of the place as people would search for it, with the city: "Civic Park ice rink, Denver". Leave it out if unknown. Do not invent coordinates; leave "lat" and "lng" out unless the notes give them.
- "with" lists the names of the people who were there, spelled the same way every time. Use the same names in "people".
- "note" is one or two sentences in the writer's own words, if there is something worth keeping. For a journal entry it is the whole entry, word for word, up to 20,000 characters: don't shorten or tidy it, and keep paragraph breaks as \n\n. A journal entry may leave "title" out; its first words stand in.
- A journal entry's "note" can carry formatting, if the original has it: **bold**, *italic*, <u>underlined</u>, ~~crossed out~~, and lines starting with "## " (heading), "- " (list), "1. " (numbered list) or "> " (quote). Nothing else, and don't add any that wasn't there. A \* is a plain star (written \\* in JSON). Other kinds of moment have no formatting.
- "only_me" is about who can see a moment. Journal entries are seen only by whoever imports the file, unless "only_me" is false. Set it to false only if the notes say the entry is shared, and leave it out otherwise.
- "photos" lists photo file names only when the notes name them (like IMG_0412.jpg), or https links to photos online.
- "little_things" lists things worth remembering about a person: a coffee order, sizes, allergies, favorite flowers, what they can't stand. "about" is their name (as in "people"), "label" says what it is ("Coffee order"), "text" is the thing itself.
- "gift_ideas" lists things a person mentioned wanting. "for" is their name, "text" is the idea, and "given": true if it was already given. Only whoever imports the file will see gift ideas.
- Leave "little_things" or "gift_ideas" out if the notes have none.
- Leave any field you are not sure about out. Never guess.

My notes:

[paste your notes here]

## Format

```text
{
  "version": 1,                         required, always 1
  "people": [                           everyone named in "with"
    { "name": "Riley" }
  ],
  "moments": [
    {
      "date": "2025-12-12",             required, YYYY-MM-DD
      "time": "19:00",                  optional, HH:MM 24-hour
      "end_date": "2025-12-14",         optional, for trips
      "kind": "date",                   required: date, happening, journal, trip, milestone or plan
      "title": "Ice skating",           required (optional for a journal entry)
      "place": "Civic Park ice rink, Denver",   optional
      "lat": 39.7337, "lng": -104.9856, optional, only if known
      "with": ["Riley"],                optional, names from "people"
      "note": "Riley fell twice",       optional; for a journal entry, everything you wrote, with **bold** and so on
      "only_me": true,                  optional: only you can see it. Journal entries are like this unless it is false
      "sticker": "heart",               optional: heart, star, laugh, cozy, spicy, sparkle, flower or coffee
      "favorite": true,                 optional
      "yearly": false,                  optional, milestones only: they repeat every year (an anniversary) unless this is false
      "photos": ["IMG_0412.jpg"]        optional: file names of photos you'll import with this file, or https links
    }
  ],
  "little_things": [                    optional: things to remember about someone (everyone in your space sees these)
    { "about": "Riley", "label": "Coffee order", "text": "Oat cortado, extra hot" }
  ],
  "gift_ideas": [                       optional: only you will see these, never the person they're for
    { "for": "Riley", "text": "Green ceramic mug from the Sunday market", "given": false }
  ]
}
```

## Example

```json
{
  "version": 1,
  "people": [{ "name": "Yael" }, { "name": "Riley" }],
  "moments": [
    { "date": "2024-02-14", "kind": "milestone", "title": "First date", "place": "Menya Ramen, Denver", "with": ["Yael", "Riley"], "note": "First time we got the spicy one", "sticker": "spicy", "favorite": true },
    { "date": "2024-06-21", "end_date": "2024-06-24", "kind": "trip", "title": "Weekend in Santa Fe", "place": "Santa Fe, New Mexico", "with": ["Yael", "Riley"] },
    { "date": "2025-12-12", "time": "19:00", "kind": "date", "title": "Ice skating", "place": "Civic Park ice rink, Denver", "lat": 39.7337, "lng": -104.9856, "with": ["Yael", "Riley"], "note": "Riley fell twice", "sticker": "heart" },
    { "date": "2025-12-13", "time": "22:10", "kind": "journal", "title": "The quiet part of the lake", "note": "I keep thinking about how **quiet** it got.\n\n> A year ago I would have filled that silence." }
  ],
  "little_things": [
    { "about": "Riley", "label": "Coffee order", "text": "Oat cortado, extra hot" },
    { "about": "Riley", "label": "Can't stand", "text": "Cilantro" },
    { "about": "Yael", "label": "Favorite flowers", "text": "Ranunculus" }
  ],
  "gift_ideas": [
    { "for": "Riley", "text": "Green ceramic mug from the Sunday market" }
  ]
}
```
