import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  buildSearchSql,
  highlightLabel,
  hitsPerGroup,
  labelDate,
  normalizeSearchTerm,
  search,
  searchTarget,
  type SearchHit,
} from '../src/modules/globalSearch.ts'
import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

/**
 * the global search: the term, the one query over the browser's rows, the
 * names above a hit, the route to its form, and the highlighting.
 */

describe('label date', () => {
  it.each([
    ['19.3.2015', '2015.03.19'],
    ['19-03-2015', '2015.03.19'],
    ['2015-03-19', '2015.03.19'],
    ['3.5.2015', '2015.05.03'],
    ['2015.03.19', '2015.03.19'],
  ])('%s names the label %s', (word, expected) => {
    expect(labelDate(word)).toBe(expected)
  })

  it.each(['2015', '19.3.20', '19.13.2015x', 'aesch', ''])(
    '%s names no label',
    (word) => {
      expect(labelDate(word)).toBe(null)
    },
  )
})

describe('search term', () => {
  it('is too short below two characters', () => {
    expect(normalizeSearchTerm('')).toBe(null)
    expect(normalizeSearchTerm(' a ')).toBe(null)
  })

  it('splits on whitespace and keeps the date a word may name', () => {
    expect(normalizeSearchTerm('  Aesch   19.3.2015 ')).toEqual([
      { raw: 'Aesch', escaped: 'Aesch', labelDate: null },
      { raw: '19.3.2015', escaped: '19.3.2015', labelDate: '2015.03.19' },
    ])
  })

  it("escapes LIKE's wildcards", () => {
    expect(
      normalizeSearchTerm('100% a_b \\c')?.map((word) => word.escaped),
    ).toEqual(['100\\%', 'a\\_b', '\\\\c'])
  })

  it('takes at most five words', () => {
    expect(
      normalizeSearchTerm('eins zwei drei vier fünf sechs sieben'),
    ).toHaveLength(5)
  })
})

describe('buildSearchSql', () => {
  it('is null for a term that is too short', () => {
    expect(buildSearchSql('a')).toBe(null)
    expect(buildSearchSql('   ')).toBe(null)
  })

  it("binds the words, with LIKE's wildcards escaped", () => {
    const built = buildSearchSql('Zürich 100%')
    // every arm binds its own parameters: what reaches the database is
    // only the two words, escaped, in the patterns they are matched with
    expect([...new Set(built?.params)].toSorted()).toEqual([
      '% Zürich%',
      '%100\\%%',
      '%Zürich%',
      '100\\%',
      'Zürich',
      'Zürich%',
    ])
    // the folded column folds the word itself, so the term matches exactly
    // what searchText.sql stored
    expect(built?.sql).toContain("LIKE '%' || ps_fold($")
    expect(built?.sql).toContain(") || '%'")
  })
})

describe('search', () => {
  let fixture: TestFixture
  // the fixture's two places, named here
  let zurichberg: string
  let aesch: string
  const aeschSued = 'a0000000-0000-7000-8000-000000000003'
  const check2015 = 'a1000000-0000-7000-8000-000000000001'
  const check2016 = 'a2000000-0000-7000-8000-000000000001'
  const checkOnSued = 'a3000000-0000-7000-8000-000000000001'
  const report2015 = 'a4000000-0000-7000-8000-000000000001'
  const action2015 = 'a5000000-0000-7000-8000-000000000001'
  const goal = 'a6000000-0000-7000-8000-000000000001'
  const goalReport = 'a7000000-0000-7000-8000-000000000001'
  const subprojectReport = 'a8000000-0000-7000-8000-000000000001'
  const projectReport = 'a9000000-0000-7000-8000-000000000001'

  const run = async (term: string) => search(fixture.db, term)
  const labels = (hits: SearchHit[], entity: SearchHit['entity']) =>
    hits.filter((hit) => hit.entity === entity).map((hit) => hit.label)
  const hit = (hits: SearchHit[], entity: SearchHit['entity'], id: string) =>
    hits.find((candidate) => candidate.entity === entity && candidate.id === id)

  beforeAll(async () => {
    fixture = await createTestDb()
    zurichberg = fixture.ids.place
    aesch = fixture.ids.otherPlace
    const { project, subproject } = fixture.ids
    await fixture.db.exec(`
      UPDATE projects SET name = 'Aesch-Projekt', places_label_by = 'name'
        WHERE project_id = '${project}';
      UPDATE places SET name = 'Zürichberg' WHERE place_id = '${zurichberg}';
      UPDATE places SET name = 'Aesch' WHERE place_id = '${aesch}';

      INSERT INTO places (place_id, subproject_id, parent_id, level, name)
        VALUES ('${aeschSued}', '${subproject}', '${aesch}', 2, 'Aesch Süd');

      INSERT INTO checks (check_id, place_id, date)
        VALUES ('${check2015}', '${aesch}', '2015-03-19'),
               ('${check2016}', '${aesch}', '2016-05-20'),
               ('${checkOnSued}', '${aeschSued}', '2015-03-19'),
               ('a1000000-0000-7000-8000-000000000002', '${aesch}', '2015-04-01'),
               ('a1000000-0000-7000-8000-000000000003', '${aesch}', '2015-04-02'),
               ('a1000000-0000-7000-8000-000000000004', '${aesch}', '2015-04-03'),
               ('a1000000-0000-7000-8000-000000000005', '${aesch}', '2015-04-04'),
               ('a1000000-0000-7000-8000-000000000006', '${aesch}', '2015-04-05'),
               ('a1000000-0000-7000-8000-000000000007', '${aesch}', '2015-04-06'),
               ('a1000000-0000-7000-8000-000000000008', '${aesch}', '2015-04-07'),
               ('a1000000-0000-7000-8000-000000000009', '${aesch}', '2015-04-08'),
               ('a1000000-0000-7000-8000-000000000010', '${aesch}', '2015-04-09'),
               ('a1000000-0000-7000-8000-000000000011', '${zurichberg}', '2015-04-10');

      INSERT INTO actions (action_id, place_id, date)
        VALUES ('${action2015}', '${aesch}', '2015-06-01');
      INSERT INTO check_reports (place_check_report_id, place_id, year)
        VALUES ('${report2015}', '${aesch}', 2015);
      INSERT INTO goals (goal_id, subproject_id, year, name)
        VALUES ('${goal}', '${subproject}', 2015, 'Aesch erhalten');
      INSERT INTO goal_reports (goal_report_id, goal_id, year)
        VALUES ('${goalReport}', '${goal}', 2015);
      INSERT INTO subproject_reports (subproject_report_id, subproject_id, year)
        VALUES ('${subprojectReport}', '${subproject}', 2015);
      INSERT INTO project_reports (project_report_id, project_id, year)
        VALUES ('${projectReport}', '${project}', 2015);
    `)
  })

  afterAll(async () => {
    await fixture?.db.close()
  })

  it('finds nothing for a term that is too short', async () => {
    expect(await run('a')).toEqual([])
  })

  it('finds nothing when nothing matches', async () => {
    expect(await run('nirgendwo')).toEqual([])
  })

  it('matches a place by its name, typed without capitals or accents', async () => {
    const hits = await run('zurichberg')
    expect(labels(hits, 'places')).toEqual(['Zürichberg'])
    expect(labels(hits, 'checks')).toEqual(['2015.04.10'])
  })

  it('finds the entity itself and, for a name, what lies below it', async () => {
    const hits = await run('Subproject')
    expect(labels(hits, 'subprojects')).toEqual(['Test Subproject'])
    expect(labels(hits, 'places')).toEqual(['Aesch', 'Aesch Süd', 'Zürichberg'])
    expect(labels(hits, 'checks')).toHaveLength(hitsPerGroup)
    expect(
      hits.filter((candidate) => candidate.entity === 'checks')[0]?.total,
    ).toBe(13)
  })

  it('finds a project and a goal by their names', async () => {
    const hits = await run('aesch')
    expect(labels(hits, 'projects')).toEqual(['Aesch-Projekt'])
    expect(labels(hits, 'goals')).toEqual(['2015: Aesch erhalten'])
    // a report is found by the place it belongs to, or by its year — a
    // goal report is not below the place name
    expect(hit(hits, 'reports', report2015)).toBeDefined()
    expect(hit(hits, 'reports', goalReport)).toBeUndefined()
  })

  it('finds every kind of report by its year', async () => {
    const hits = await run('2015')
    expect(hit(hits, 'reports', goalReport)).toBeDefined()
    expect(hit(hits, 'reports', subprojectReport)).toBeDefined()
    expect(hit(hits, 'reports', projectReport)).toBeDefined()
    expect(hit(hits, 'reports', report2015)).toBeDefined()
  })

  it('narrows with a second word', async () => {
    const hits = await run('aesch 2015')
    expect(labels(hits, 'checks')).not.toContain('2016.05.20')
    expect(labels(hits, 'actions')).toEqual(['2015.06.01'])
    expect(hit(hits, 'reports', report2015)).toBeDefined()
    expect(hit(hits, 'reports', projectReport)).toBeUndefined()
    // a year alone names the project report
    expect(hit(await run('2015'), 'reports', projectReport)).toBeDefined()
  })

  it('accepts a date in any notation', async () => {
    const hits = await run('19.3.2015')
    expect(labels(hits, 'checks').toSorted()).toEqual([
      '2015.03.19',
      '2015.03.19',
    ])
    expect(hit(hits, 'checks', checkOnSued)).toBeDefined()
    expect(hit(hits, 'checks', check2016)).toBeUndefined()
  })

  it('shows at most a few per group, and how many there are', async () => {
    const checks = (await run('aesch 2015')).filter(
      (candidate) => candidate.entity === 'checks',
    )
    expect(checks).toHaveLength(hitsPerGroup)
    expect(checks[0]?.total).toBe(11)
    expect(checks.map((check) => check.position)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ])
  })

  it("takes LIKE's wildcards literally", async () => {
    await fixture.db.exec(`
      UPDATE places SET name = '100% Deckung' WHERE place_id = '${zurichberg}';
    `)
    // % is not a wildcard: only a label containing "100%" matches
    expect(labels(await run('100%'), 'places')).toEqual(['100% Deckung'])
    expect(labels(await run('deck_ng'), 'places')).toEqual([])
    expect(labels(await run('deckung'), 'places')).toEqual(['100% Deckung'])
    await fixture.db.exec(`
      UPDATE places SET name = 'Zürichberg' WHERE place_id = '${zurichberg}';
    `)
  })

  it('ranks an exact match first, then a prefix, then the rest', async () => {
    const hits = await run('aesch')
    expect(labels(hits, 'places')).toEqual(['Aesch', 'Aesch Süd'])
    expect(
      hits
        .filter((candidate) => candidate.entity === 'places')
        .map((place) => place.rank),
    ).toEqual([0, 1])
    // a word that starts a word ranks before one found inside a word
    expect(
      (await run('süd'))
        .filter((candidate) => candidate.entity === 'places')
        .map((place) => place.rank),
    ).toEqual([2])
    expect(
      (await run('esch'))
        .filter((candidate) => candidate.entity === 'places')
        .map((place) => place.rank),
    ).toEqual([3, 3])
  })

  it('lists the groups in a fixed order', async () => {
    const hits = await run('aesch')
    expect([...new Set(hits.map((hit) => hit.entity))]).toEqual([
      'projects',
      'places',
      'checks',
      'actions',
      'goals',
      'reports',
    ])
  })

  it('names what lies above a hit, to tell same-labelled rows apart', async () => {
    const hits = await run('aesch 2015')
    // a place's own text has no year, so the place itself is a hit of the
    // name alone
    expect(hit(await run('aesch'), 'places', aeschSued)?.path).toBe(
      'Test Subproject / Aesch',
    )
    expect(hit(hits, 'checks', checkOnSued)?.path).toBe(
      'Test Subproject / Aesch / Aesch Süd',
    )
    expect(hit(hits, 'checks', check2015)?.path).toBe('Test Subproject / Aesch')
    expect(hit(hits, 'goals', goal)?.path).toBe(
      'Aesch-Projekt / Test Subproject',
    )
    // a subproject is named by what lies above it, its project
    expect(
      hit(await run('subproject'), 'subprojects', fixture.ids.subproject)?.path,
    ).toBe('Aesch-Projekt')
    expect(
      hit(await run('aesch-projekt'), 'projects', fixture.ids.project)?.path,
    ).toBe(null)
  })
})

describe('searchTarget', () => {
  const project = '10000000-0000-7000-8000-000000000001'
  const subproject = '20000000-0000-7000-8000-000000000001'
  const place = '30000000-0000-7000-8000-000000000001'
  const child = '30000000-0000-7000-8000-000000000002'
  const row = '40000000-0000-7000-8000-000000000001'
  const goal = '50000000-0000-7000-8000-000000000001'

  const hit = (fields: Partial<SearchHit>): SearchHit => ({
    entity: 'checks',
    id: row,
    label: null,
    rank: 3,
    position: 1,
    total: 1,
    path: null,
    projectId: project,
    subprojectId: subproject,
    placeId: place,
    parentPlaceId: null,
    taxonomyId: null,
    goalId: null,
    listId: null,
    checkId: null,
    actionId: null,
    kind: null,
    ...fields,
  })

  it.each([
    [
      'a project',
      hit({ entity: 'projects', id: project }),
      '/data/projects/$projectId/project',
      { projectId: project },
    ],
    [
      'a subproject',
      hit({ entity: 'subprojects', id: subproject }),
      '/data/projects/$projectId/subprojects/$subprojectId/subproject',
      { projectId: project, subprojectId: subproject },
    ],
    [
      'a place',
      hit({ entity: 'places', id: place }),
      '/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/place',
      { projectId: project, subprojectId: subproject, placeId: place },
    ],
    [
      'a check',
      hit({}),
      '/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/checks/$checkId/check',
      {
        projectId: project,
        subprojectId: subproject,
        placeId: place,
        checkId: row,
      },
    ],
    [
      'an action',
      hit({ entity: 'actions' }),
      '/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/actions/$actionId/action',
      {
        projectId: project,
        subprojectId: subproject,
        placeId: place,
        actionId: row,
      },
    ],
    [
      'a goal',
      hit({ entity: 'goals' }),
      '/data/projects/$projectId/subprojects/$subprojectId/goals/$goalId/goal',
      { projectId: project, subprojectId: subproject, goalId: row },
    ],
    [
      'a goal report',
      hit({ entity: 'reports', kind: 'goal', goalId: goal }),
      '/data/projects/$projectId/subprojects/$subprojectId/goals/$goalId/reports/$goalReportId',
      {
        projectId: project,
        subprojectId: subproject,
        goalId: goal,
        goalReportId: row,
      },
    ],
    [
      'a subproject report',
      hit({ entity: 'reports', kind: 'subproject' }),
      '/data/projects/$projectId/subprojects/$subprojectId/reports/$subprojectReportId',
      { projectId: project, subprojectId: subproject, subprojectReportId: row },
    ],
    [
      'a project report',
      hit({ entity: 'reports', kind: 'project' }),
      '/data/projects/$projectId/reports/$projectReportId',
      { projectId: project, projectReportId: row },
    ],
    [
      'a check report',
      hit({ entity: 'reports', kind: 'check' }),
      '/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/check-reports/$checkReportId/report',
      {
        projectId: project,
        subprojectId: subproject,
        placeId: place,
        checkReportId: row,
      },
    ],
    [
      'a check report of a level-2 place',
      hit({
        entity: 'reports',
        kind: 'check',
        placeId: child,
        parentPlaceId: place,
      }),
      '/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/places/$placeId2/check-reports/$checkReportId/report',
      {
        projectId: project,
        subprojectId: subproject,
        placeId: place,
        placeId2: child,
        checkReportId: row,
      },
    ],
    [
      'a file on a place',
      hit({ entity: 'files' }),
      '/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/files/$fileId',
      {
        projectId: project,
        subprojectId: subproject,
        placeId: place,
        fileId: row,
      },
    ],
    [
      'a file on an action',
      hit({ entity: 'files', actionId: row }),
      '/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/actions/$actionId/files/$fileId',
      {
        projectId: project,
        subprojectId: subproject,
        placeId: place,
        actionId: row,
        fileId: row,
      },
    ],
    [
      'a file on a check',
      hit({ entity: 'files', checkId: row }),
      '/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/checks/$checkId/files/$fileId',
      {
        projectId: project,
        subprojectId: subproject,
        placeId: place,
        checkId: row,
        fileId: row,
      },
    ],
    [
      'a file on a check of a level-2 place',
      hit({
        entity: 'files',
        checkId: row,
        placeId: child,
        parentPlaceId: place,
      }),
      '/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/places/$placeId2/checks/$checkId/files/$fileId',
      {
        projectId: project,
        subprojectId: subproject,
        placeId: place,
        placeId2: child,
        checkId: row,
        fileId: row,
      },
    ],
    [
      'a file on a subproject',
      hit({ entity: 'files', placeId: null }),
      '/data/projects/$projectId/subprojects/$subprojectId/files/$fileId',
      { projectId: project, subprojectId: subproject, fileId: row },
    ],
    [
      'a file on a project',
      hit({ entity: 'files', placeId: null, subprojectId: null }),
      '/data/projects/$projectId/files/$fileId',
      { projectId: project, fileId: row },
    ],
    [
      "a subproject's chart",
      hit({ entity: 'charts' }),
      '/data/projects/$projectId/subprojects/$subprojectId/charts/$chartId/settings',
      { projectId: project, subprojectId: subproject, chartId: row },
    ],
    [
      "a project's chart",
      hit({ entity: 'charts', subprojectId: null }),
      '/data/projects/$projectId/charts/$chartId/settings',
      { projectId: project, chartId: row },
    ],
    [
      'a chart template',
      hit({ entity: 'charts', subprojectId: null, kind: 'template' }),
      '/data/projects/$projectId/subproject-charts/$chartId/settings',
      { projectId: project, chartId: row },
    ],
    [
      'a taxon',
      hit({ entity: 'taxa', taxonomyId: subproject }),
      '/data/projects/$projectId/taxonomies/$taxonomyId/taxa/$taxonId',
      { projectId: project, taxonomyId: subproject, taxonId: row },
    ],
    [
      'a list',
      hit({ entity: 'lists' }),
      '/data/projects/$projectId/lists/$listId/list',
      { projectId: project, listId: row },
    ],
    [
      'a list value',
      hit({ entity: 'list_values', listId: subproject }),
      '/data/projects/$projectId/lists/$listId/values/$listValueId',
      { projectId: project, listId: subproject, listValueId: row },
    ],
    [
      'a user',
      hit({
        entity: 'users',
        projectId: null,
        subprojectId: null,
        placeId: null,
      }),
      '/data/users/$userId',
      { userId: row },
    ],
  ] as const)('builds the form route of %s', (_name, searchHit, to, params) => {
    expect(searchTarget(searchHit)).toEqual({ to, params })
  })

  it('is null when the browser lacks a row the route needs', () => {
    expect(searchTarget(hit({ placeId: null }))).toBe(null)
    expect(searchTarget(hit({ entity: 'taxa', taxonomyId: null }))).toBe(null)
    expect(
      searchTarget(hit({ entity: 'files', checkId: row, placeId: null })),
    ).toBe(null)
    expect(
      searchTarget(hit({ entity: 'reports', kind: 'goal', goalId: null })),
    ).toBe(null)
    expect(
      searchTarget(
        hit({ entity: 'charts', projectId: null, subprojectId: null }),
      ),
    ).toBe(null)
  })
})

describe('highlightLabel', () => {
  const term = (input: string) => normalizeSearchTerm(input) ?? []

  it('marks the words, whatever their case', () => {
    expect(highlightLabel('Aesch Süd', term('aesch'))).toEqual([
      { text: 'Aesch', match: true },
      { text: ' Süd', match: false },
    ])
  })

  it('marks a word typed without the accents the label has', () => {
    expect(highlightLabel('Zürichberg', term('zurich'))).toEqual([
      { text: 'Zürich', match: true },
      { text: 'berg', match: false },
    ])
  })

  it('marks every occurrence', () => {
    expect(highlightLabel('Aesch: Aeschberg', term('aesch'))).toEqual([
      { text: 'Aesch', match: true },
      { text: ': ', match: false },
      { text: 'Aesch', match: true },
      { text: 'berg', match: false },
    ])
  })

  it('marks a date typed in another notation', () => {
    expect(highlightLabel('2015.03.19', term('19.3.2015'))).toEqual([
      { text: '2015.03.19', match: true },
    ])
  })

  it('leaves a label without a match whole', () => {
    expect(highlightLabel('Biel', term('aesch'))).toEqual([
      { text: 'Biel', match: false },
    ])
  })
})
