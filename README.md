# Tempest Wind — Raw Hardware Telemetry & Microclimate Dashboard

**Launch Live Web App:**
https://tempest-wind-public-web.vercel.app/

**Complete Technical User Manual (Online / Printable):**
https://vercel.app

A real-time, zero-backend web dashboard built for **WeatherFlow Tempest** weather stations. It streams raw 3-second (`rapid_wind`) and 1-minute (`obs_st`) hardware telemetry directly in your browser and automatically calibrates your local microclimate using official station elevation, multi-radius GPS topography, and nearby OpenStreetMap obstructions.

---

## Key Features

* **100% Raw Tempest Hardware Telemetry (Zero NearCast):**
  * Connects directly to WeatherFlow's official WebSocket (`wss://ws.weatherflow.com/swd/data`) and REST observation endpoints (`https://weatherflow.com`).
  * Reads raw haptic rain accumulation (`obs_st[12]` interval & `obs_st[18]` local day) and native wind registers (`m/s` converted to US Imperial `mph`, `°F`, `in`, `inHg`, `ft`) while strictly ignoring NearCast modeled rain (`obs_st[19]` & `obs_st[20]` / `nc_rain`).
  * Multi-station and multi-device support via an automatic **Select Station / Device** dropdown for accounts with multiple Tempest units (e.g., rooftop vs. yard sensors).
* **Automatic GPS Topographic & Map Microclimate Calibration:**
  * Uses your official WeatherFlow station elevation and sensor mounting height (`agl`, up to `30 m / 100 ft`) to compute WMO / Wieringa log-law 10 m open-terrain wind transfers.
  * Runs a **17-point Open-Meteo elevation scan** (station coordinates plus 8 compass bearings at `1 km` and `3 km` radii) alongside a **200 m OpenStreetMap (Overpass API) scan** for nearby buildings and tree lines.
  * Includes an interactive **8-Direction Site Compass**, **True North Offset (`-180°` to `+180°`)**, **Rain Gauge Calibration (`0.80×` to `1.30×`)**, and **Valley Cold Pool** controls for full manual fine-tuning.
* **Microclimate vs. Pure NWS Feels Like Toggle:**
  * Switch with one tap between **Microclimate** (combining 10 m open-terrain wind chill with relief-scaled nocturnal Valley Cold Pool drainage) and **Pure NWS** wind chill.
* **Directional Heat Map & Wedges Wind Roses:**
  * Polar wind roses on both the Dashboard (`1h | 3h`) and History tabs, defaulting to a smooth thermal density **Heat Map** with a one-tap toggle for **Wedges**.
* **Storm Center & Boundary-Layer Diagnostics:**
  * Multi-window (`1h`, `3h`, `6h`, `12h`, `24h`) barometric pressure tendencies, strict cold-front detection (requiring a dew-point drop, wind shift, and barometric trough inflection), Espy LCL Cloud Base (`Est. X,XXX ft`), Stull Wet-Bulb, Cooling `ΔT`, wintry mix/freeze phase risk, Two-Stage Valley Cold Pool triggers, and an expandable Lightning Strike Radar.
* **History, 10m Open Overlay & CSV Export:**
  * Touch-scrubbing historical charts plotting raw backyard wind alongside a toggleable **10m Open Overlay**, preset (`24h`, `7d`, `30d`) or **Custom** date ranges (up to 365 days), and 14-column **Export CSV** downloads.
* **Graduated Wind & Storm Alerts:**
  * Configurable gust presets (**Breezy 10 mph**, **Wind Advisory 15 mph**, **High Wind Warning 30 mph**, **Severe Gust 45 mph**) with a graduated scale, 1-mph steppers, lightning radius guard, and surface frost / black-ice hazard alerts.

---

## Quick Start Guide

1. **Create a Dedicated Personal Access Token:**
   * Sign in at https://tempestwx.com and go to **Settings > Data Authorizations > Create Token**. *(Tip: Create a dedicated token just for this app so you can revoke it anytime without affecting other integrations).*
2. **Connect Your Station:**
   * Open https://tempest-wind-public-web.vercel.app/ and select the **Settings** tab.
   * Paste your token into **WeatherFlow Personal Access Token** and click **Discover & Connect**.
3. **Install as a Mobile Home-Screen Shortcut (Optional):**
   * **Android (Chrome):** Tap **`⋮` > Add to Home screen** (or **Install app**).
   * **iPhone / iPad (Safari):** Tap **Share > Add to Home Screen**.

---

## Privacy & Local Storage

Tempest Wind runs 100% client-side in your browser (`window.localStorage`). Your Personal Access Token, station identifiers, and site calibration settings stay saved privately on your own device and are never transmitted to any developer backend or third-party analytics server.
