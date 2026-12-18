# Heartmap import template

This file has three parts: a prompt to paste into any AI chat, the format it must return, and a filled-in example.

How to use it:
1. Copy everything below the line "Prompt" into ChatGPT, Claude, Gemini or any LLM.
2. Under it, paste your old notes: texts, a notes app dump, a spreadsheet, or a photo of a paper journal.
3. Save what it returns as a `.json` file and open it in Heartmap (Us, then Import). You will see a preview before anything is saved, and you can undo the whole import in one tap.
4. Photos: if the notes name photo files (like `IMG_0412.jpg`), pick the `.json` and those photos together when you import, or put them all in one `.zip`. They're matched by file name.

## Prompt

You are turning someone's notes about time spent together into a Heartmap import file.

Return ONLY one JSON object, with no words before or after it and no code fences. Follow the format below exactly.

Rules:
- One entry in "moments" for each date, happening, trip, milestone or plan you find in the notes.
- "date" is required and must be a real day written YYYY-MM-DD. If only a month is known, use the 1st and say so in "note". If no date can be worked out, leave that moment out.
- "kind" is one of: date (an outing or time together), happening (something that just happened, not an outing: a talk, a surprise, a funny moment), trip (more than a day away; give "end_date" if known), milestone (an anniversary, moving in, a first), plan (something in the future).
- "title" is short, like a diary heading: "Ice skating", "Weekend in Lisbon".
- "place" is the name of the place as people would search for it, with the city: "Civic Park ice rink, Denver". Leave it out if unknown. Do not invent coordinates; leave "lat" and "lng" out unless the notes give them.
- "with" lists the names of the people who were there, spelled the same way every time. Use the same names in "people".
- "note" is one or two sentences in the writer's own words, if there is something worth keeping.
- "photos" lists photo file names only when the notes name them (like IMG_0412.jpg), or https links to photos online.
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
      "kind": "date",                   required: date, happening, trip, milestone or plan
      "title": "Ice skating",           required
      "place": "Civic Park ice rink, Denver",   optional
      "lat": 39.7337, "lng": -104.9856, optional, only if known
      "with": ["Riley"],                optional, names from "people"
      "note": "Riley fell twice",       optional
      "sticker": "heart",               optional: heart, star, laugh, cozy, spicy, sparkle, flower or coffee
      "favorite": true,                 optional
      "yearly": false,                  optional, milestones only: they repeat every year (an anniversary) unless this is false
      "photos": ["IMG_0412.jpg"]        optional: file names of photos you'll import with this file, or https links
    }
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
    { "date": "2025-12-12", "time": "19:00", "kind": "date", "title": "Ice skating", "place": "Civic Park ice rink, Denver", "lat": 39.7337, "lng": -104.9856, "with": ["Yael", "Riley"], "note": "Riley fell twice", "sticker": "heart" }
  ]
}
```
