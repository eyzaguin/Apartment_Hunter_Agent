# Apartment Hunter Agent

## Show live rental listings

The app supports **RentCast's long-term rental listings API**. RentCast currently offers a free Developer plan with 50 API requests per month. Requests beyond the plan allowance may incur overage fees, so monitor usage in the RentCast dashboard.

1. Create a RentCast account and select the free Developer API plan: <https://app.rentcast.io/app/api>
2. Create an API key in the dashboard.
3. Keep the key server-side. Never put it in `src/`, a `VITE_*` variable, or a committed file.
4. In PowerShell, set the key for the API server's terminal session and start both servers:

   ```powershell
   $env:RENTCAST_API_KEY = "your-key"
   npm run dev:api
   ```

   In a second terminal:

   ```powershell
   npm run dev
   ```

With the key configured, searches show RentCast rental records inside the app. Without a key, the app provides external rental-search links instead. RentCast listing status and last-seen dates are shown, but users should still confirm price and availability with the property contact. Amenities and property fees are never inferred from missing listing data. Commute estimates come from OSRM and do not account for live traffic; monthly expense values are editable planning estimates, not verified property fees.

The free plan includes 50 calls per month. RentCast currently lists overage at $0.20/request on the Developer plan and does not provide an automatic hard cap, so keep searches manual and monitor API usage in the dashboard.

For Vercel, add `RENTCAST_API_KEY` under the project's **Settings → Environment Variables**, then redeploy. The API key is read by the Python serverless function and is not exposed to the browser.

## Free commute, map, imagery, and cost features

The following features do not require a paid API key or credit card:

- **Driving estimates:** The Python backend sends one bounded OSRM Table API request for up to 25 geocoded apartment locations per search. It caches results in memory for six hours and uses request timeouts. Estimates include duration and routed distance, are never replaced with straight-line guesses, and do not account for live traffic. Listings without usable coordinates or routes remain marked unavailable.
- **Walking and transit:** Listings link to Google Maps directions pages. These are ordinary directions links; the app does not call a paid Google API.
- **Interactive map:** Leaflet displays listing and destination markers on OpenStreetMap tiles with visible attribution. Tile requests are left to the browser's normal cache. Use this public tile service for light demonstration traffic and follow the [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/).
- **Monthly estimates:** Default monthly estimates are $120 electricity, $45 water, $60 internet, and $20 renters insurance. Edit them above the listing cards; values are saved in this browser and prefilled in True Cost. They are estimates only and are not represented as property-reported fees.
- **Street-level imagery:** Mapillary is optional. Create a developer access token in the [Mapillary dashboard](https://www.mapillary.com/developer) and set `MAPILLARY_ACCESS_TOKEN` in the API server's environment. Keep it server-side. The backend checks up to eight listings per search within 50 meters, caches metadata for 24 hours, and displays the contributor attribution and a link to the original Mapillary image. If no token or nearby image is available, the app shows a placeholder. Images are street-level context, not verified apartment photos. Follow the [Mapillary API documentation and terms](https://www.mapillary.com/developer/api-documentation/).

For local development, start the API and frontend in separate PowerShell terminals:

```powershell
# Optional: set this only if you want Mapillary imagery
$env:MAPILLARY_ACCESS_TOKEN = "your-mapillary-token"
npm run dev:api
```

```powershell
npm run dev
```

OSRM routing, the OpenStreetMap-based map, Google Maps directions links, and local cost estimates work without a Mapillary token. RentCast remains the existing optional source for imported rental records; its separate plan limits and possible overage charges are described above. For Vercel, add the optional `MAPILLARY_ACCESS_TOKEN` as a server environment variable only when using imagery.

Run the backend unit tests and frontend production build with:

```powershell
npm run test:api
npm run build
```

### Official references

- [RentCast rental listings endpoint](https://developers.rentcast.io/reference/rental-listings-long-term)
- [RentCast API pricing](https://www.rentcast.io/api#api-pricing)
- [RentCast getting started](https://developers.rentcast.io/reference/getting-started-guide)
- [OSRM HTTP API](https://project-osrm.org/docs/v5.24.0/api/)
- [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
- [Mapillary API documentation](https://www.mapillary.com/developer/api-documentation/)

## Deploy

1. Push this folder to a GitHub repository.
2. Import the repository in Vercel.
3. Add `RENTCAST_API_KEY` as a server environment variable and deploy.
