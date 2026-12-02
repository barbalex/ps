# Using maps offline

_Last updated: 2 Dec 2026_

---

## What it is

Offline, the map lacks everything it loads from the network tile by tile: the background map, your own tile layers, your WMS and WFS layers. Your own layers and uploaded vector layers work without a connection – they are already on your device. With offline maps you download a map area together with the layers you need.

## Downloading an area

1. Open the map and pan and zoom it until it shows the area you need offline. The area is always what you currently see.
2. In the layers menu, open the **Offline maps** section and choose **Download map area**. The menu switches to the **Offline maps** view with the tabs **Download** and **Downloaded**. The map stays visible: panning and zooming changes the area, and the numbers in the menu recount as you go.
3. In the **Download** tab:
   - **Name**: today's date by default. Change it if you need several areas.
   - **Layers**: every layer that may be downloaded, with a checkbox and a level of its own. The layers active on the map are ticked already, the background map among them. WMS layers are among them when their service allows downloading; their size and time are measured on five tiles of the area. WFS layers too: their features are counted for the area, and size and time estimated from the count.
   - **Level**: how far in the layer is loaded. Next to it stands what the area costs at that level: tiles, size and estimated time. **Show levels** lists every level with metres per pixel, tiles and the running total.
   - Below: the budget of the providers that have one, the free storage of the device and the total.
4. Choose **Download**. The progress appears as a notification, and the view switches to **Downloaded**.

## Choosing the levels

The level decides how much detail you see offline – and how large the download becomes. Every level shows four times as many tiles as the one before.

| Level | Metres per pixel | What you can make out |
| ----- | ---------------- | --------------------- |
| 14    | 6.5              | villages, main roads, fields |
| 16    | 1.6              | individual buildings, paths |
| 17    | 0.8              | single trees |
| 18    | 0.4              | building details |

For an area of 10 km × 10 km, one layer has about 880 tiles to level 16 (around 22 MB), about 3,300 to level 17 (82 MB) and about 12,700 to level 18 (317 MB). That is why a layer starts at level 17 and aerial imagery at 18. Beyond the downloaded level you can still zoom in: the map then scales up the tiles of the last downloaded level, for up to three levels.

## Background maps in and outside Switzerland

The eight backgrounds pair a Swiss map with a map for neighbouring countries. In Switzerland you can choose the national map in colour, grey, dark or winter style, the TLM map in colour or grey, relief, or aerial imagery. At the border the Swiss map stops at the national outline, even where a tile straddles the border. Outside it you see OpenStreetMap, CARTO or, for aerial imagery, Esri. Without an Esri key you can still choose aerial imagery: Switzerland shows swisstopo and the rest shows OpenStreetMap.

The TLM and relief maps appear from zoom level 9. They are transparent, so the outside provider’s map also supplies the background underneath them. Below level 9 you see only that provider’s map. The other Swiss maps are opaque: only border tiles need both sources. A download counts each provider’s tiles separately; only the CARTO or Esri tiles count towards their budgets.

Even for an area well inside Switzerland, a low-zoom tile may reach beyond the border and need both sources. Each source keeps its own maximum level: CARTO outside Switzerland goes to level 20 even when the Swiss map stops at 19.

## Budgets

Some providers count every tile as a request, and the app's quota belongs to all users together. That is why a download limits these providers (today CARTO and Esri) to 20,000 tiles per area. The line under the layers shows how much of it the area uses, and **Why?** explains it. When the budget is exceeded, **Download** stays disabled until you lower a level or make the area smaller. Free providers such as swisstopo have no budget: there only the free storage of the device is the limit.

## In the field

- Downloaded tiles always come from the device, online or not. They are there at once and cost no data.
- A WMS layer is asked from the server first while online – its pictures change (parcels, protection zones). Offline, on an unstable connection, or when the server does not answer, the map shows it from the device.
- A WFS layer shows its downloaded features offline, with their info: a click opens the properties as it does online. Outside the downloaded areas a WFS layer shows nothing offline.
- Without a connection, a note at the top of the map says **Offline** and names the area you are in. The outlines of the downloaded areas are shown. Outside them the map stays empty.
- On an unstable connection the same happens by itself: the map shows **Unstable connection**, takes what it can from the device and does not load the line with tiles.
- The switch **Load maps from this device only** (at the top of the Offline maps view) keeps the map off the network entirely, whatever the connection is. In the field that saves data and battery.

## Managing

The **Downloaded** tab lists every area with its size, its age and the layers with their levels.

- **Show** zooms the map to the area. If the current background map has no downloaded tiles there but the area has another, you are asked whether to switch it on.
- **Refresh** fetches the tiles that changed at the provider. This needs a connection.
- **Remove** deletes the area from the device and frees the storage.
- An interrupted download can be continued with **Continue**.
- **Layer changed – refresh** says that a layer's configuration changed since the download (for instance the transparency of a WMS layer). **Refresh** downloads the layer anew, as it is configured today.

## Own providers

When you add a tile layer, the **+** (Add tile layer) offers ready-made entries under **Providers**: swisstopo’s colour, grey and winter national maps, colour and grey TLM maps, relief and aerial imagery, as well as CARTO, Esri aerial imagery and MapTiler. They fill in the URL template, the attribution and the offline settings. For the paid ones, put your own API key in place of `{key}`. With your own key you pay yourself and decide on the budget. The key is part of the URL and visible to every member of the project: restrict it to promote-species.app in the provider's dashboard. If a layer contains one of the app's keys, the app's budget applies in any case.

What is allowed offline is set in the Config tab of a tile layer and in the form of a WMS or WFS service, under **Offline maps**:

- **Downloading allowed**: may the layer be downloaded? Default: no.
- **Cache duration (days)**: how long the tiles may stay on a device. Empty: unlimited.
- **Max. zoom for offline downloads**: only set this if the provider limits the level.
- **Budget (tiles per area)**: does the provider charge per tile? Then limit it here.

Make sure your provider allows downloads. OpenStreetMap’s tile server forbids offline use. If a background uses OpenStreetMap outside Switzerland or as an underlay, those tiles cannot be downloaded, but you can still download the Swiss map from swisstopo.

If a provider does not let the app read its tiles, its layer cannot be downloaded – it stays visible on the map, and the view says so.

WMS layers download like tile layers: with **Downloading allowed** set in the WMS service's form they appear in the **Download** tab. A WMS renders every tile on request, so a download takes only two tiles at a time from a service – a large area takes its time, the estimated time is shown next to it. WFS layers appear in the **Download** tab as soon as **Downloading allowed** is switched on in the WFS service's form. The app asks the service how many features the area holds and estimates size and time from that; it fetches the features in several requests, so that even a large area is never one huge answer. More than 50,000 features in an area are not downloaded – make the area smaller or leave the layer out.

## Good to know

- **Some maps expire.** CARTO allows tiles on the device for 30 days only. The app refreshes such areas by itself when they are due and you are online. Otherwise they are removed after 30 days; download them again with **Refresh**.
- **Install the app** on your home screen. Without installation the browser may delete the data after a week without use.
- **Signing out deletes** all downloaded maps together with the other local data.
- **Keep the app open while downloading.** An interrupted download can be continued later.
- The info you get by clicking a WMS layer always needs a connection.
- **WFS layers are counted per area.** The number next to the layer is what the service reports for the area; when the area changes, it is counted anew.
