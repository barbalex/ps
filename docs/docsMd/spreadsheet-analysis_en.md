# Analyse your data in your tool of choice

How many checks did we record this year, and which sites did we visit most often? The example below shows how to answer these questions in Microsoft Excel or LibreOffice Calc without changing anything in the app. You need read access to the data, but no GIS or SQL knowledge. If you prefer R, Python or Power BI, you’ll find those options further down.

## Who is it for?

- **Field coordinators** can compare visits by site and year to see where survey effort went before planning the next season.
- **Species and project managers** can reuse a chart for their annual report rather than rebuilding it from a new file each year.
- **Colleagues who already use pivot tables** can try a different grouping or filter without asking a designer to change a shared chart.

For a **one-off question**, a [spreadsheet export](/docs/exports) is simplest: open the `.xlsx` or `.ods` file and start exploring. For a **recurring report**, connect your workbook to the [PS GIS companion](/docs/desktop-gis). Keep the query, pivot table and chart; refresh the data next time.

## Example: chart checks by year

1. Start the companion on the same computer, sign in and wait for **Up to date**. Under **Connections** you’ll find the host, port, database, user and password. Use those details, not your app password.
2. Connect from your spreadsheet:
   - **Excel for Windows:** In **Data → Get Data → From Database**, choose **PostgreSQL** if your edition offers it. Enter `host:port`, database and credentials. Select a checks layer in the `gis` schema. Choose **Transform Data** to keep just `check_id`, `date` and `place`, then **Close & Load**. See [Microsoft’s connector guide](https://learn.microsoft.com/en-us/power-query/connectors/postgresql) for driver requirements.
   - **LibreOffice Calc:** In **Base**, create a database document connected to an existing **PostgreSQL** database. Enter the connection details, register the database with LibreOffice and save the `.odb` file. Create a query on a checks layer in `gis` selecting `check_id`, `date` and `place`. In Calc, open **View → Data Sources** and drag the saved query onto the sheet. See [LibreOffice’s connection guide](https://help.libreoffice.org/latest/en-US/text/sdatabase/dabawiz02pgsql.html).
3. Make a pivot table. Put `date` in the rows, group by year and **count** `check_id` in the values. Keep undated checks separate. Use `place` as a filter to look at one site. Make a column chart from the counts.
4. Next season, let the companion sync. Refresh the query in Excel or the imported data range in Calc, then refresh the pivot table. There is no need to re-enter the data.

**What does the chart count?** One layer covers one subproject, place level and geometry type. A points layer misses checks without a point, including checks with no geometry at all. For a total that includes those checks, use an export based on the checks table instead. More checks mean more recorded visits, not necessarily more individuals of a species.

**What stays in the workbook?** Imported rows are copies. Editing cells does not update the app, and removing access later cannot recall a saved workbook. If someone only needs the chart, share the chart rather than the workbook with its underlying records and connection details.

These are desktop PostgreSQL workflows. Neither spreadsheet client has yet been tested end to end with the companion.

## When another tool is a better fit

- **R / RStudio Desktop** suits ecologists who want to repeat a statistical analysis and regenerate the figures for a report. [RPostgres](https://rpostgres.r-dbi.org/) connects R to PostgreSQL; an R script can record exactly which checks you included.
- **Python / Jupyter** suits analysts who want to combine their records with another dataset, such as a local weather file. A notebook can [read a query into pandas](https://pandas.pydata.org/docs/reference/api/pandas.read_sql_query.html) through a PostgreSQL SQLAlchemy connection and keep the chart alongside the calculation.
- **Power BI Desktop** suits coordinators who want a report with interactive filters for sites and years rather than a static chart. Its [PostgreSQL connector](https://learn.microsoft.com/en-us/power-query/connectors/postgresql) can import selected columns.

These are candidates to try, not clients tested with the companion. Run the program (or notebook kernel) **on the computer running the companion**: a hosted notebook or online dashboard cannot reach your computer’s `localhost`. Publishing a report may also publish the data it contains.

## Ask an AI agent a question about your data

If you know the field question but not the SQL, an AI agent can draft a query and turn the result into a chart. It does not get access automatically: give it a local PostgreSQL tool configured with the companion’s **Connections** details, not a password pasted into chat. Choose a tool that enforces read-only queries and review the query before it runs.

For example: *“In this checks layer, how many checks were recorded each year? Show me the query first. Return only years and counts, list undated checks separately, and make a bar chart.”* Check one year against your own count before using the chart in a report.

A tool can run locally while its AI model runs in the cloud. Query results may be sent to that provider. For confidential records, including sensitive species locations, use a fully local setup or ask the agent to write the query using only example column names and run it yourself.
