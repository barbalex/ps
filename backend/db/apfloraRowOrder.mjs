// apf2 (apflora.ch) orders its dated lists itself, and a project imported
// from it keeps that order: by year and date, the oldest on top — except its
// observations, which apf2 shows newest first. apf2's lists, by the hook that
// reads them:
//   Kontrollen (useTpopfeldkontrsNavData, useTpopfreiwkontrsNavData)  jahr, datum
//   Massnahmen (useTpopmassnsNavData)                                 jahr, datum
//   Ziele (useZielsOfJahrNavData, useZieljahrsNavData)                jahr, label
//   Berichte (useApbersNavData, use*bersNavData)                      label, i.e. jahr
//   Beobachtungen (useBeob*NavData)                                   datum desc, autor
// A Massnahme's date carries its year (generate_apflora_example_sql.mjs),
// so its date alone orders as apf2's year and date do.
//
// The values are what a designer picks (src/modules/rowOrder.ts: column:<name>
// and data:<field>, each with a direction). Every other project shows the
// newest row on top where nothing is designed. The generator writes these into
// the project row; 33_apfloraRowOrder.sql does for the pinned public seed and
// for imported projects that exist already. tests/datedRowOrder.test.ts holds
// the three together.
export const apfloraRowOrder = Object.freeze({
  checks: 'column:source_year,column:source_date',
  actions: 'column:date',
  goals: 'column:year',
  goal_reports: 'column:year',
  check_reports: 'column:year',
  action_reports: 'column:year',
  subproject_reports: 'column:year',
  project_reports: 'column:year',
  observations: 'datum DESC,autor ASC',
})
