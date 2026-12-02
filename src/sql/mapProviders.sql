-- Map providers every project starts with: the WMS and WFS services a new
-- project gets without anyone adding them (dev-documentation.md §21).
-- Background maps need no rows: they are the built-in ones of
-- src/components/Map/layers/backgroundLayers.ts.
--
-- Only the service's url is seeded. Its capabilities (version, formats,
-- layers) are fetched by the first client that opens the project
-- (AutoFetchCapabilities), so a changed layer list never has to be migrated.
-- The offline fields keep their defaults: whether a provider may be
-- downloaded is the project's answer to give.
--
-- What qualifies for this list, and was verified for every entry (on
-- 2026-12-01 and 02; from the 2nd on the way a browser fetches: an Origin
-- header, no redirect followed — one without CORS is what the browser blocks):
-- GetCapabilities answers 200 with a real OGC document and
-- Access-Control-Allow-Origin, a WMS is 1.3.0 and renders in EPSG:4326, a WFS
-- answers GetFeature in GeoJSON. The terms:
-- - read: Bund (the general terms of the federal spatial data infrastructure,
--   geo.admin.ch/en/general-terms-of-use-fsdi: free, no registration, fair
--   use — the WMS is rated at 20 requests a minute for a 360'000-pixel image;
--   there is no federal WFS any more), Kanton Zürich (opendata.swiss "Freie
--   Nutzung", commercial use allowed; every service declares Fees and
--   AccessConstraints none), Bern, Aargau, Basel-Stadt, Solothurn (free for
--   private and commercial use), Graubünden (free of charge).
-- - not read one by one: the other cantons. The owner decided on 2026-12-01
--   to seed them too, on the ground that the cantons are obliged by law to
--   keep their geodata open (the owner's reading).
-- Left out, see §21: what no browser can use — St. Gallen (403 as soon as an
-- Origin header is sent), Jura (EPSG:4326 on one layer of 540) —; Obwalden
-- and Nidwalden, whose operator (GIS Daten AG) allows commercial use with a
-- permit only; WFS that answer GML only; the cadastre (Amtliche Vermessung:
-- commercial use needs a licence). A WMS that answers 1.1.1 when asked
-- without a version is asked once more for 1.3.0 (getWmsCapabilitiesData).
--
-- A provider moves now and then (the day after it was seeded, Schwyz's WMS
-- answered with a redirect no browser may follow): its new url goes in the
-- list, the old one in the moved ones of the function, which re-points the
-- rows a backfill finds under it.

CREATE OR REPLACE FUNCTION provision_project_map_providers(p_project_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  seed record;
  move record;
  service_id uuid;
BEGIN
  -- A provider that moved: a project provisioned before the move has its row
  -- under the old url, which no browser reaches any more. Re-point that row —
  -- it is the same service, so the layers built on it stay valid — unless the
  -- project has the new url already (then the old row is its own to keep or
  -- remove). Before the loop below, which would otherwise add a second row.
  FOR move IN
    SELECT * FROM (VALUES
      -- Schwyz: since 2026-12-02 wms.geo.sz.ch answers every request with a
      -- redirect to map.geo.sz.ch that carries no CORS header
      ('wms', 'https://wms.geo.sz.ch', 'https://map.geo.sz.ch/mapserv_proxy')
    ) AS moves(kind, old_url, url)
  LOOP
    IF move.kind = 'wms' THEN
      UPDATE wms_services SET url = move.url
      WHERE wms_service_id IN (
        SELECT wms_service_id FROM wms_services
        WHERE project_id = p_project_id AND rtrim(url, '/') = rtrim(move.old_url, '/')
        LIMIT 1)
        AND NOT EXISTS (
          SELECT FROM wms_services
          WHERE project_id = p_project_id AND rtrim(url, '/') = rtrim(move.url, '/'));
    ELSE
      UPDATE wfs_services SET url = move.url
      WHERE wfs_service_id IN (
        SELECT wfs_service_id FROM wfs_services
        WHERE project_id = p_project_id AND rtrim(url, '/') = rtrim(move.old_url, '/')
        LIMIT 1)
        AND NOT EXISTS (
          SELECT FROM wfs_services
          WHERE project_id = p_project_id AND rtrim(url, '/') = rtrim(move.url, '/'));
    END IF;
  END LOOP;

  FOR seed IN
    SELECT * FROM (VALUES
      -- Bund
      ('wms', 'https://wms.geo.admin.ch/'),
      -- Kanton Zürich
      ('wfs', 'https://maps.zh.ch/wfs/OGDZHWFS'),
      ('wms', 'https://wms.zh.ch/BundInvZH'),
      ('wms', 'https://wms.zh.ch/FnsInvZHWMS'),
      ('wms', 'https://wms.zh.ch/FnsSchutzanordnungenZHWMS'),
      ('wms', 'https://wms.zh.ch/FnsLRKZHWMS'),
      ('wms', 'https://wms.zh.ch/FNSAmphZH'),
      ('wms', 'https://wms.zh.ch/WaldWNBZHWMS'),
      ('wms', 'https://wms.zh.ch/WaldVKWMS'),
      ('wms', 'https://wms.zh.ch/OrthoZHWMS'),
      -- Appenzell Ausserrhoden
      ('wms', 'https://www.geoportal.ch/services/wms/ktar'),
      -- Appenzell Innerrhoden
      ('wms', 'https://www.geoportal.ch/services/wms/ktai'),
      -- Aargau
      ('wms', 'https://wms.geo.ag.ch/public/'),
      -- Basel-Landschaft (speaks 1.3.0 when asked for it; the app asks again)
      ('wms', 'https://geowms.bl.ch'),
      -- Basel-Stadt
      ('wms', 'https://wms.geo.bs.ch/'),
      -- Bern
      ('wms', 'https://www.geoservice.apps.be.ch/geoservice3/services/a42geo/of_biota01_de_ms_wms/MapServer/WMSServer'),
      -- Freiburg
      ('wms', 'https://geo.fr.ch/arcgis/services/PortailCarto/Theme_nature_paysage/MapServer/WMSServer'),
      ('wms', 'https://geo.fr.ch/arcgis/services/PortailCarto/Theme_faune_chasse_peche/MapServer/WMSServer'),
      ('wms', 'https://geo.fr.ch/arcgis/services/PortailCarto/Theme_foret/MapServer/WMSServer'),
      -- Genf
      ('wms', 'https://vector.sitg.ge.ch/arcgis/services/DPS_INVENTAIRE/MapServer/WMSServer'),
      ('wms', 'https://vector.sitg.ge.ch/arcgis/services/FFP_CORRIDORS_GRANDE_FAUNE/MapServer/WMSServer'),
      ('wms', 'https://vector.sitg.ge.ch/arcgis/services/FFP_SITES_PRIORITAIRES_FAUNE/MapServer/WMSServer'),
      -- Glarus
      ('wfs', 'https://wfs.geo.gl.ch'),
      ('wms', 'https://wms.geo.gl.ch'),
      -- Graubünden
      ('wms', 'https://wms.geo.gr.ch/naturschutz'),
      -- Neuenburg
      ('wms', 'https://sitn.ne.ch/services/wms'),
      -- Schaffhausen
      ('wfs', 'https://wfs.geo.sh.ch/wfs'),
      ('wms', 'https://wms.geo.sh.ch/wms'),
      -- Schwyz (moved here on 2026-12-02, see the moved ones above)
      ('wms', 'https://map.geo.sz.ch/mapserv_proxy'),
      -- Solothurn
      ('wms', 'https://geo.so.ch/api/wms'),
      ('wfs', 'https://geo.so.ch/api/wfs'),
      -- Thurgau
      ('wfs', 'https://ows.geo.tg.ch/geofy_access_proxy/oereb_amphibienlaichgebiete'),
      ('wms', 'https://ows.geo.tg.ch/geofy_access_proxy/oereb_amphibienlaichgebiete'),
      ('wms', 'https://ows.geo.tg.ch/geofy_access_proxy/oereb_waldreservate'),
      ('wms', 'https://ows.geo.tg.ch/geofy_access_proxy/fischereiverbote'),
      ('wms', 'https://ows.geo.tg.ch/geofy_access_proxy/jagdreviere'),
      ('wms', 'https://ows.geo.tg.ch/geofy_access_proxy/waldentwicklungsplan'),
      -- Tessin
      ('wms', 'https://wms.geo.ti.ch/service'),
      -- Uri
      ('wfs', 'https://geo.ur.ch/wfs'),
      ('wms', 'https://geo.ur.ch/wms'),
      -- Waadt
      ('wms', 'https://www.ogc.vd.ch/public/services/OGC/wmsVD/Mapserver/Wmsserver'),
      -- Zug
      ('wfs', 'https://services.geo.zg.ch/ows/naturschutz'),
      ('wms', 'https://services.geo.zg.ch/ows/naturschutz'),
      ('wms', 'https://services.geo.zg.ch/ows/naturobjekte'),
      -- Wallis
      ('wms', 'https://sit.vs.ch/arcgis/services/Nature/MapServer/WMSServer'),
      ('wms', 'https://sit.vs.ch/arcgis/services/ENVIRONNEMENT/MapServer/WMSServer'),
      -- interkantonal (geodienste.ch, MGDM): Switzerland-wide data sets
      ('wfs', 'https://geodienste.ch/db/wildruhezonen_v2_1_1/deu'),
      ('wms', 'https://geodienste.ch/db/wildruhezonen_v2_1_1/deu'),
      ('wfs', 'https://geodienste.ch/db/waldreservate_v2_0_0/deu'),
      ('wms', 'https://geodienste.ch/db/waldreservate_v2_0_0/deu'),
      ('wfs', 'https://geodienste.ch/db/lwb_biodiversitaetsfoerderflaechen_v2_0_0/deu'),
      ('wms', 'https://geodienste.ch/db/lwb_biodiversitaetsfoerderflaechen_v2_0_0/deu'),
      ('wfs', 'https://geodienste.ch/db/revitalisierung_fliessgewaesser_v1_2_0/deu'),
      ('wms', 'https://geodienste.ch/db/revitalisierung_fliessgewaesser_v1_2_0/deu')
    ) AS seeds(kind, url)
  LOOP
    -- The offline creator and the server independently run the project
    -- trigger. Derive the same UUID (custom/version 8) from the service, the
    -- kind and the project, so Electric delivery and retries reconcile by
    -- primary key, not by insertion order.
    service_id := overlay(overlay(md5('map_provider/' || seed.kind || '/' || seed.url || '/' || p_project_id::text)
      placing '8' from 13 for 1) placing '8' from 17 for 1)::uuid;

    IF seed.kind = 'wms' THEN
      -- not over a service the project already has with this url, with or
      -- without its trailing slash
      INSERT INTO wms_services(wms_service_id, project_id, url)
      SELECT service_id, p_project_id, seed.url
      WHERE NOT EXISTS (
        SELECT FROM wms_services
        WHERE project_id = p_project_id AND rtrim(url, '/') = rtrim(seed.url, '/'))
      ON CONFLICT DO NOTHING;
    ELSE
      INSERT INTO wfs_services(wfs_service_id, project_id, url)
      SELECT service_id, p_project_id, seed.url
      WHERE NOT EXISTS (
        SELECT FROM wfs_services
        WHERE project_id = p_project_id AND rtrim(url, '/') = rtrim(seed.url, '/'))
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION provision_project_map_providers(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION projects_create_map_providers_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM provision_project_map_providers(NEW.project_id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION projects_create_map_providers_trigger() FROM PUBLIC;

-- silent while Electric applies a batch: a project that syncs in gets its
-- providers as rows too. Runs after projects_insert_owner_trigger (name
-- order), as the area layer does.
CREATE OR REPLACE TRIGGER projects_provision_map_providers_trigger
AFTER INSERT ON projects
FOR EACH ROW WHEN (NOT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean)
EXECUTE FUNCTION projects_create_map_providers_trigger();
