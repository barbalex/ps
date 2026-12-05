/**
 * Where the tester's guide for ArcGIS Pro lies: the companion's public
 * repository, the files of companion/testing — one link for each language a
 * guide is written in. The same in every language of the window. The main
 * process lets the window hand exactly these to the desktop's browser
 * (src/main/outside.ts).
 */
const TESTING = 'https://github.com/barbalex/ps/blob/main/companion/testing/'

/** the tester's guide says how — by the language it is written in */
export const TESTERS_GUIDES = [
  { language: 'English', address: `${TESTING}arcgis-pro_en.md` },
  { language: 'Deutsch', address: `${TESTING}arcgis-pro_de.md` },
] as const
