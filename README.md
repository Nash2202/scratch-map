# Scratch map

A scratch-off map of the world. Rub the gold foil off the countries you've been to, mark where you want to go and what you have planned, and pin as many cities and attractions as you like.

- Press **Scratch** and rub a country with your finger, or tap it and choose **Been**
- Mark countries and places as **Want to go** or **Planned**. A planned trip takes a date and counts down to it
- Search about 72,000 towns and 1,500 attractions, or press and hold the map to drop your own pin
- Pinning somewhere you've been scratches its country off too
- Paste a list of places to add them all at once
- Save a picture of the map, or a backup file you can restore on another phone
- Works with no signal, once it's been opened once
- Updates itself. It looks for a new version whenever it's opened and switches to it. If you're already in the middle of something, it asks first. The version date is at the bottom of the **More** menu

## Put it on your phone

1. Open the site in Safari.
2. Tap **Share**, then **Add to Home Screen**.
3. Open it from the Home Screen, then start scratching.

Do it in that order. On an iPhone, Safari and the Home Screen app keep separate storage, so places added in Safari don't carry over.

## Host it on GitHub Pages

**Settings > Pages > Deploy from a branch > main, / (root)**. There's nothing to build.

## Good to know

- Everything is saved on one device, in the browser. Nothing is uploaded, nothing syncs, and none of your places are ever in this repo. Deleting the app from the Home Screen can delete them too, so save a backup first.
- The 195 countries are the 193 United Nations members plus its two observer states, Vatican City and Palestine. Everywhere else, such as Greenland, Hong Kong, Kosovo and Taiwan, can be scratched too and is counted separately.
- England, Scotland, Wales and Northern Ireland scratch separately but count once, as the UK. The US is one piece, not separate states.
- A pin belongs to the country whose outline it falls in.
- Zooming in shows borders and place names, not streets.

## Where things are

| File | What it does |
| --- | --- |
| `core.js` | Matching names, counting, dates and checking backups |
| `map.js` | Drawing the map, scratching, zooming and tapping |
| `app.js` | Saving, the lists, search and the panel |
| `style.css` | How it looks |
| `sw.js`, `update.js` | Offline support and updates |
| `files.json` | The files kept for offline use |
| `data/places.csv` | Attractions, islands and main cities. The order within a country is the order they're suggested in |
| `data/towns.csv` | Every other town, for search |
| `data/units.json` | Countries: code, name, continent, whether it's one of the 195, position, capital, other names, area in km² |
| `data/lo.json`, `data/hi.json` | Country outlines, light and detailed |
| `test/` | Checks on the sums and the data |

Run the tests with `npm test`. They need Node 20 or later and nothing else.

To add an attraction, add a line to `data/places.csv`.

Phones pick up changes by themselves, so there's no version number to raise. If you add a file, put it in `files.json` too, or it won't be there when there's no signal.

## Credits

- Outlines, lakes and state borders: [Natural Earth](https://www.naturalearthdata.com/), public domain, simplified
- Towns: [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), with some names changed to the usual English ones
- Country names, capitals and regions: [mledoze/countries](https://github.com/mledoze/countries), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). `data/units.json` is shared under the same licence
- Flags: [flag-icons](https://github.com/lipis/flag-icons), MIT (`data/flag-icons-LICENSE.txt`)
- Barlow typeface: SIL Open Font License (`fonts/OFL.txt`)
