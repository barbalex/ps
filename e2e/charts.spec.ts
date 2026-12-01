import { execFileSync } from 'node:child_process'
import { test, expect } from '@playwright/test'
import { ensureUser, login, psql } from './helpers.ts'

/**
 * Charts end-to-end against the apflora demo data in apflora_migrated
 * (Aldrovanda vesiculosa and Pulsatilla vulgaris):
 * 1. "(kontrollierte) Teil-Populationen" — count_rows on places/checks
 * 2. "Populationen nach Status" — count_rows_by_distinct_field_values
 * 3. "'Triebe total' nach Populationen" — sum_values_of_field on check_taxa
 *
 * apflora_migrated is the private project the owner tests with: it keeps
 * apf2's ids and is seeded with the three report charts. A from-scratch init
 * does not create it, so the spec skips when it is missing (seed it with
 * `npm run apflora:import:migrated`). The e2e user's roles are (re-)created
 * idempotently in the dev database before the browser runs.
 */

const E2E_EMAIL = process.env.E2E_EMAIL ?? 'zcode-charts@test.ch'
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'

const PROJECT_ID = '0195a101-0000-7000-8000-000000000101' // apflora_migrated
// apf2's own ids, which apflora_migrated keeps (verify with:
// SELECT subproject_id, name FROM subprojects WHERE name ILIKE '%vesiculosa%')
const SUBPROJECT_ID = '017d3472-d75d-7095-82f2-34b3a41b09f2' // Aldrovanda
const OTHER_SUBPROJECT_ID = '017d3472-d75d-7a4f-8040-dfdd5df00bdb' // Pulsatilla

// the three report charts the project is seeded with: 11c's charts with the
// ids of apflora_migrated (backend/db/generate_apflora_example_sql.mjs)
const CHART_TPOPS = '8b2b0f0c-38ad-72cf-88cc-c42afb418888'
const CHART_STATUS = '98dd1a8c-01f2-71ad-83d5-0b8b9c5d5b61'
const CHART_TRIEBE = 'e179ba2b-8923-7808-8f2f-315adffe5a09'

async function ensureE2eData() {
  const userId = await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E Charts Test',
  })

  execFileSync(
    'docker',
    [
      'exec',
      '-i',
      'ps_db',
      'psql',
      '-U',
      'postgres',
      '-d',
      'ps',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    {
      encoding: 'utf8',
      input: `
BEGIN;
SET LOCAL electric.syncing TO 'true';

INSERT INTO project_users (project_id, email, auth_user_id)
VALUES ('${PROJECT_ID}', '${E2E_EMAIL}', '${userId}')
ON CONFLICT (project_id, email) DO NOTHING;

INSERT INTO project_roles (project_id, project_user_id, role)
SELECT '${PROJECT_ID}', project_user_id, 'read-all'
FROM project_users
WHERE project_id = '${PROJECT_ID}' AND email = '${E2E_EMAIL}'
ON CONFLICT DO NOTHING;

INSERT INTO subproject_roles (subproject_id, project_user_id, role)
SELECT '${SUBPROJECT_ID}', project_user_id, 'write-all'
FROM project_users
WHERE project_id = '${PROJECT_ID}' AND email = '${E2E_EMAIL}'
ON CONFLICT DO NOTHING;
UPDATE subproject_roles SET role = 'write-all'
WHERE subproject_id = '${SUBPROJECT_ID}'
  AND project_user_id IN (SELECT project_user_id FROM project_users WHERE email = '${E2E_EMAIL}');

-- the places shape only streams places the user has a place_roles row for
INSERT INTO place_roles (place_id, project_user_id, role)
SELECT p.place_id, pu.project_user_id, 'read-all'
FROM project_users pu
JOIN places p ON p.subproject_id IN ('${SUBPROJECT_ID}', '${OTHER_SUBPROJECT_ID}')
WHERE pu.project_id = '${PROJECT_ID}' AND pu.email = '${E2E_EMAIL}'
ON CONFLICT DO NOTHING;
COMMIT;
`,
    },
  )
}

test.describe('charts from apflora demo data', () => {
  test('renders the three yearly-report charts', async ({ page }) => {
    // a from-scratch init does not create apflora_migrated
    const seeded = psql(
      `SELECT count(*) FROM subprojects WHERE project_id = '${PROJECT_ID}' AND subproject_id IN ('${SUBPROJECT_ID}', '${OTHER_SUBPROJECT_ID}')`,
    )
    test.skip(
      seeded !== '2',
      'apflora_migrated is not seeded — run npm run apflora:import:migrated',
    )
    test.setTimeout(780_000)
    await ensureE2eData()
    await login(page, E2E_EMAIL, E2E_PASSWORD)

    // wait until the tables the charts read from hold the demo data —
    // charts/chart_subjects sync in a later FK stage than places/checks,
    // so they need their own condition (and time) here
    await expect
      .poll(
        async () =>
          page.evaluate(
            async ({ subprojectId, chartIds }) => {
              const db = window.__pglite_db__
              if (!db) return false
              try {
                const places = await db.query(
                  `select count(*)::int as n from places where subproject_id = '${subprojectId}'`,
                )
                const taxa = await db.query(
                  `select count(*)::int as n from check_taxa cq
                   join checks c using (check_id)
                   join places p on c.place_id = p.place_id
                   where p.subproject_id = '${subprojectId}'`,
                )
                const charts = await db.query(
                  `select count(*)::int as n from charts where chart_id in ('${chartIds.join("','")}')`,
                )
                const subjects = await db.query(
                  `select count(*)::int as n from chart_subjects where chart_id in ('${chartIds.join("','")}')`,
                )
                return (
                  places.rows[0].n >= 135 &&
                  taxa.rows[0].n >= 150 &&
                  charts.rows[0].n >= 3 &&
                  subjects.rows[0].n >= 4
                )
              } catch {
                return false
              }
            },
            {
              subprojectId: SUBPROJECT_ID,
              chartIds: [CHART_TPOPS, CHART_STATUS, CHART_TRIEBE],
            },
          ),
        { timeout: 600_000, intervals: [2_000] },
      )
      .toBe(true)

    const base = `/data/projects/${PROJECT_ID}/subprojects/${SUBPROJECT_ID}/charts`

    // 1. two lines: existing and checked subpopulations per year
    await page.goto(`${base}/${CHART_TPOPS}`)
    await expect(page.locator('.recharts-wrapper svg').first()).toBeVisible({
      timeout: 60_000,
    })
    await expect(page.locator('.recharts-legend-item-text')).toHaveText(
      ['Teil-Populationen', 'kontrollierte Teil-Populationen'],
      // generous: in the worker setup reads queue behind ongoing sync applies
      { timeout: 180_000 },
    )

    // 2. one stacked series per status value
    await page.goto(`${base}/${CHART_STATUS}`)
    await expect(page.locator('.recharts-wrapper svg').first()).toBeVisible({
      timeout: 60_000,
    })
    await expect(
      page.locator('.recharts-legend-item-text', {
        hasText: 'angesiedelt (nach Beginn AP)',
      }),
    ).toBeVisible({ timeout: 180_000 })
    await expect(
      page.locator('.recharts-legend-item-text', {
        hasText: 'erloschen (nach 1950): zuvor autochthon',
      }),
    ).toBeVisible()

    // 3. one stacked series per population with counted shoots
    await page.goto(`${base}/${CHART_TRIEBE}`)
    await expect(page.locator('.recharts-wrapper svg').first()).toBeVisible({
      timeout: 60_000,
    })
    // the demo data gives this chart 19 population series — above the
    // legend's 8-series cap it is hidden by design, so the rendered data is
    // asserted via the y-axis unit label instead of legend items
    await expect(
      page.locator('.recharts-wrapper svg text', { hasText: 'Triebe total' }),
    ).toBeVisible({ timeout: 180_000 })

    // 4. the templates are project-level: another art offers them too
    const otherArtBase = `/data/projects/${PROJECT_ID}/subprojects/${OTHER_SUBPROJECT_ID}/charts`
    await page.goto(otherArtBase)
    // scoped to the list: the open nav tree shows the same chart names too
    const otherList = page.locator('.list-container')
    await expect(
      otherList.getByText('Populationen nach Status'),
      // generous: this is a full page load incl. local db boot
    ).toBeVisible({ timeout: 90_000 })
    await expect(
      otherList.getByText('"Triebe total" nach Populationen'),
    ).toBeVisible()

    // ...and compute against that art's data when opened there
    await page.goto(`${otherArtBase}/${CHART_STATUS}`)
    await expect(page.locator('.recharts-wrapper svg').first()).toBeVisible({
      timeout: 60_000,
    })
    await expect(
      page.locator('.recharts-legend-item-text', {
        hasText: 'angesiedelt (nach Beginn AP)',
      }),
    ).toBeVisible({ timeout: 180_000 })
  })
})
