# Tempest Wind — Live Microclimate & Open-Terrain Dashboard

**Launch Live Web App:**
https://tempest-wind-public-web.vercel.app/

No installation or account is required. Open the link above, enter your WeatherFlow Personal Access Token in Settings, and your dashboard connects automatically.

## What This App Does

* **Live Raw Hardware Telemetry:** Streams 1-second and 3-second wind and weather data directly from WeatherFlow's official servers using raw sensor readings (`mph`, `°F`, `in`, `inHg`, `ft`) with zero NearCast smoothing.
* **Automatic GPS & Map Calibration:** Uses your station's GPS coordinates, elevation, and mounting height to scan surrounding terrain (ridges, hills, plains, and valley basins) and nearby trees or buildings—with an interactive 8-direction site compass and True North offset (`-180°` to `+180°`) for manual fine-tuning.
* **Microclimate vs. Pure NWS Feels Like Toggle:** Switch with one tap between ground-level Valley Cold Pool chill and standard National Weather Service wind chill.
* **Directional Heat Map & Wedges Wind Roses:** Live and historical polar wind roses defaulting to a thermal density Heat Map with a toggle for Wedges.
* **Storm Center & Boundary Layer Tracking:** Monitors barometric pressure trends, cold front wind shifts, LCL cloud ceiling, wet-bulb temperature, cooling delta-T, and wintry mix or frost/fog risk.
* **History, 10m Overlay & CSV Export:** Touch-scrubbing historical charts plotting raw backyard wind alongside a toggleable 10m Open-Terrain Overlay, custom date ranges, and one-click CSV data download.
* **Graduated Wind & Storm Alerts:** Presets for Breezy (`10 mph`), Wind Advisory (`15 mph`), High Wind Warning (`30 mph`), and Severe Gust (`45 mph`), plus lightning proximity and surface frost alerts.

## How to Get Started

1. Sign in at https://tempestwx.com and go to **Settings > Data Authorizations > Create Token** to generate a free Personal Access Token.
2. Open https://tempest-wind-public-web.vercel.app/ and go to the **Settings** tab.
3. Paste your token and tap **Discover & Connect**.
4. **Optional Phone App Shortcut:** On Android Chrome, tap the menu (`⋮`) > **Add to Home screen**. On iPhone Safari, tap **Share** > **Add to Home Screen**.

## Privacy

This app runs completely in your browser. Your Personal Access Token and custom site settings stay saved privately on your own device and are never shared with third-party servers.
