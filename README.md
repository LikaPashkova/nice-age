# nice-age

Brain-training PWA for an elderly user: one word game and one memory game, Ukrainian UI.
Vanilla JS (ES modules), no build step, no dependencies.
Progress and history are an append-only event log (IndexedDB on the device, Supabase in the cloud).

## Run locally

```
python3 -m http.server 8080
```

Open `http://localhost:8080`.

## Layout

```
index.html, config.js, manifest.webmanifest, sw.js
css/app.css
js/main.js            boot, navigation, screens
js/core/              event log, progress, sync, content loader, dictionary, platform, difficulty tiers, praise
js/engines/           anagram.js (word game), memory.js (memory game), rules.js (content validation)
js/screens/admin.js   hidden history screen
content/manifest.json modes, activities, packs
content/packs/        levels
content/dict/uk.txt   word list, 56,345 words
content/bank/         word bank for new word game levels
supabase/schema.sql   tables, functions, analytics views
tools/                content checker, word finder, level builder, dictionary builder, smoke test
```

## Deploy

1. Supabase: run `supabase/schema.sql` in the SQL editor. It is idempotent.
2. `config.js`: set `supabaseUrl` and `supabaseKey` (publishable key only, never the database password).
   There is no profile in the config: without a link the site plays locally and talks to no server.
3. Upload the repository to any static hosting with HTTPS. `index.html` must be at the root.
4. Phone, once: open the URL in Chrome, install to the home screen, launch once while online.

Content, code and `config.js` are picked up on the next online launch. Offline the last loaded version is used.

## Profiles and links

A device joins a profile through a link that ends with `#k=<key>`. The key is checked, kept on
the device and removed from the address. Keys live in the table `access_keys`:

- `role` `owner`: the device sends its events to the profile and reads the others.
- `role` `family`: the device reads the profile; whatever is done on it stays on it.
- `device_id`: when set, the key works on that device only.
- `auto`: the device named in `device_id` gets the key by itself at its next start, no link needed.
  The flag is cleared when that device sends its first events.

A device that joins for the first time as an owner moves its own history to the profile.
The hidden screen shows the profile and disconnects it in two taps. Never commit a key.

## Content

`content/manifest.json` lists modes, activities and packs. `enabled: false` hides an item.
The ids of activities, packs and levels are progress keys: never rename them.

Every level has a `tier`: `easy`, `mid`, `hard` or `genius`. Set it on the level or once on the pack.
The activity screen shows one button per tier that has levels; there is no level list.

Word game pack (`content/packs/words.json`):

- `letters`: the tiles of a level.
- `words`: riddles, each with `w`, optional `emoji` or `image`, and `hint`.
- `dict`: word list of the pack. Every other word from it that fits the letters is a bonus word.
- `bonus`: extra bonus words missing from the dictionary. `skip`: dictionary words that must not count.
- `picture`: `always` (default) or `hint`. `lang`: text-to-speech language.

Word bank (`content/bank/words-uk.json`), the source for new word game levels:

- `words`: riddle words, each with `w`, optional `emoji` and one or more `hints`.
- `pool`: dictionary words that may become riddles once they get an entry in `words`.
- `diminutive`: the letter that marks a pet form of a word; a word and its pet form never share a level.
- `tools/build-words.mjs` builds levels from the bank and the pool: a level is a word and the
  shorter words that fit its letters. It prefers words not used in the pack yet, uses a word at
  most five times in the whole pack, keeps the word grid within four rows on a 384 px wide phone,
  appends the levels after the last one and never touches existing levels.

Memory game packs (`content/packs/pairs-*.json`):

- A pack is a difficulty group: its `tier` applies to all its levels.
- A level has `pairs`, `cols` and `set`: one set name or a list of names from `pairs-sets.json`.
- A card is an emoji, an image path, one or two characters, or `{ "a", "b" }` for two different faces.

Tools:

```
node tools/check-content.mjs            validate content
node tools/check-content.mjs --words    also list bonus words per level
node tools/find-words.mjs <LETTERS>     every dictionary word that fits the letters
node tools/build-words.mjs easy=20 mid=20 hard=20 genius=20           plan new word levels, list words without hints
node tools/build-words.mjs easy=20 mid=20 hard=20 genius=20 --write   append them to words.json
```

## History

On the device: five quick taps on the version line of the home screen open the admin screen.

In Supabase:

```sql
select * from analytics.daily         order by day desc;
select * from analytics.sessions      order by started_at desc;
select * from analytics.levels        order by ts desc;
select * from analytics.mistakes      order by ts desc;
select * from analytics.bonus         order by ts desc;
select * from analytics.bonus_balance;
select * from public.events           where type = 'error' order by ts desc;
```

Event types: `app_open`, `app_hidden`, `level_start`, `word_found`, `attempt_wrong`, `hint_used`,
`bonus_earned`, `level_complete`, `level_exit`, `setting_change`, `progress_reset`, `error`.

## Dictionary

`content/dict/uk.txt` is built from [brown-uk/dict_uk](https://github.com/brown-uk/dict_uk)
(data licence: CC BY-NC-SA 4.0, non-commercial use, attribution, share-alike).

```
git clone --depth 1 https://github.com/brown-uk/dict_uk
python3 tools/build-dict.py dict_uk content/dict/uk.txt
```

Words listed in `tools/dict-block.txt` are left out.

## Tests

```
pip install playwright && playwright install chromium
python3 tools/smoke_test.py
```
