
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlencode, quote_plus
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
import json
import os
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from threading import Lock
from time import time


OSRM_TABLE_URL = "https://router.project-osrm.org/table/v1/driving/"
MAPILLARY_IMAGES_URL = "https://graph.mapillary.com/images"
OSRM_TIMEOUT_SECONDS = 5
MAPILLARY_TIMEOUT_SECONDS = 4
OSRM_MAX_LISTINGS = 25
MAPILLARY_MAX_LOOKUPS = 8
CACHE_TTL_SECONDS = 6 * 60 * 60
IMAGE_CACHE_TTL_SECONDS = 24 * 60 * 60
METERS_PER_MILE = 1609.344
RESPONSE_CACHE_MAX_ENTRIES = 512
_response_cache = {}
_response_cache_lock = Lock()


def _cached_response(cache_key, ttl, fetch):
    now = time()
    with _response_cache_lock:
        cached = _response_cache.get(cache_key)
        if cached and cached[0] > now:
            return cached[1]

    value = fetch()
    with _response_cache_lock:
        _response_cache[cache_key] = (now + ttl, value)
        expired = [
            key for key, entry in _response_cache.items()
            if entry[0] <= now
        ]
        for key in expired:
            del _response_cache[key]
        while len(_response_cache) > RESPONSE_CACHE_MAX_ENTRIES:
            oldest = min(
                _response_cache,
                key=lambda key: _response_cache[key][0],
            )
            del _response_cache[oldest]
    return value


def _coordinate_is_valid(latitude, longitude):
    try:
        latitude = float(latitude)
        longitude = float(longitude)
    except (TypeError, ValueError):
        return False
    return (
        -90 <= latitude <= 90
        and -180 <= longitude <= 180
    )


def _google_directions_url(listing, target_latitude, target_longitude, mode):
    if not (
        _coordinate_is_valid(listing.get("lat"), listing.get("lon"))
        and _coordinate_is_valid(target_latitude, target_longitude)
    ):
        return None

    query = urlencode({
        "api": "1",
        "origin": f'{listing["lat"]},{listing["lon"]}',
        "destination": f"{target_latitude},{target_longitude}",
        "travelmode": mode,
    })
    return f"https://www.google.com/maps/dir/?{query}"


def _fetch_osrm_table(listings, target_latitude, target_longitude):
    coordinates = [
        f'{float(item["lon"]):.6f},{float(item["lat"]):.6f}'
        for item in listings
    ]
    coordinates.append(
        f"{float(target_longitude):.6f},{float(target_latitude):.6f}"
    )
    destination_index = len(listings)
    params = urlencode({
        "sources": ";".join(str(index) for index in range(destination_index)),
        "destinations": str(destination_index),
        "annotations": "duration,distance",
        "generate_hints": "false",
        "skip_waypoints": "true",
    })
    url = f"{OSRM_TABLE_URL}{';'.join(coordinates)}?{params}"
    cache_key = ("osrm-table", tuple(coordinates))

    def fetch():
        request = Request(url, headers={"Accept": "application/json"})
        with urlopen(request, timeout=OSRM_TIMEOUT_SECONDS) as response:
            result = json.loads(response.read().decode("utf-8"))
        if result.get("code") != "Ok":
            raise RuntimeError(
                f"OSRM returned {result.get('code', 'an unknown error')}."
            )
        return result

    return _cached_response(cache_key, CACHE_TTL_SECONDS, fetch)


def add_commute_estimates(listings, target_latitude, target_longitude, maximum_minutes):
    for listing in listings:
        listing.update({
            "commuteTimeMin": None,
            "drivingDistanceMiles": None,
            "meetsMaxCommute": None,
            "commuteStatus": "unavailable",
            "commuteDisclaimer": (
                "Driving estimate; does not account for live traffic."
            ),
            "googleTransitUrl": _google_directions_url(
                listing, target_latitude, target_longitude, "transit"
            ),
            "googleWalkingUrl": _google_directions_url(
                listing, target_latitude, target_longitude, "walking"
            ),
        })

    if not _coordinate_is_valid(target_latitude, target_longitude):
        return "destination_unavailable"

    located = [
        item for item in listings
        if _coordinate_is_valid(item.get("lat"), item.get("lon"))
    ]
    requested = located[:OSRM_MAX_LISTINGS]
    for listing in located[OSRM_MAX_LISTINGS:]:
        listing["commuteStatus"] = "request_limit"

    if not requested:
        return "listing_coordinates_unavailable"

    try:
        result = _fetch_osrm_table(
            requested, float(target_latitude), float(target_longitude)
        )
        durations = result.get("durations", [])
        distances = result.get("distances", [])
        for index, listing in enumerate(requested):
            duration_row = durations[index] if index < len(durations) else []
            distance_row = distances[index] if index < len(distances) else []
            seconds = duration_row[0] if duration_row else None
            meters = distance_row[0] if distance_row else None
            if (
                isinstance(seconds, (int, float))
                and isinstance(meters, (int, float))
                and seconds >= 0
                and meters >= 0
            ):
                minutes = round(seconds / 60, 1)
                listing.update({
                    "commuteTimeMin": minutes,
                    "drivingDistanceMiles": round(
                        meters / METERS_PER_MILE, 1
                    ),
                    "meetsMaxCommute": minutes <= maximum_minutes,
                    "commuteStatus": "calculated",
                })
        return "partial" if len(located) > len(requested) else "success"
    except Exception as error:
        print("OSRM commute lookup failed:", repr(error), flush=True)
        return "provider_unavailable"


def _fetch_mapillary_image(latitude, longitude, access_token):
    params = urlencode({
        "fields": (
            "id,thumb_1024_url,computed_geometry,captured_at,creator"
        ),
        "lat": f"{float(latitude):.6f}",
        "lng": f"{float(longitude):.6f}",
        "radius": 50,
        "limit": 1,
    })
    url = f"{MAPILLARY_IMAGES_URL}?{params}"
    cache_key = (
        "mapillary-image",
        round(float(latitude), 5),
        round(float(longitude), 5),
    )

    def fetch():
        request = Request(
            url,
            headers={
                "Accept": "application/json",
                "Authorization": f"OAuth {access_token}",
            },
        )
        with urlopen(request, timeout=MAPILLARY_TIMEOUT_SECONDS) as response:
            payload = json.loads(response.read().decode("utf-8"))
        images = payload.get("data")
        if not isinstance(images, list):
            raise ValueError("Mapillary returned an unexpected response.")
        return images[0] if images else None

    return _cached_response(cache_key, IMAGE_CACHE_TTL_SECONDS, fetch)


def add_street_imagery(listings, access_token):
    for listing in listings:
        listing.update({
            "streetImageUrl": None,
            "streetImageAttribution": None,
            "streetImageLink": None,
            "streetImageCapturedAt": None,
            "streetImageStatus": "not_configured",
        })

    if not access_token:
        return "not_configured"

    located = [
        item for item in listings
        if _coordinate_is_valid(item.get("lat"), item.get("lon"))
    ]
    requested = located[:MAPILLARY_MAX_LOOKUPS]
    for listing in located[MAPILLARY_MAX_LOOKUPS:]:
        listing["streetImageStatus"] = "request_limit"

    errors = 0
    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = {
            executor.submit(
                _fetch_mapillary_image,
                item["lat"],
                item["lon"],
                access_token,
            ): item
            for item in requested
        }
        for future in as_completed(futures):
            listing = futures[future]
            try:
                image = future.result()
            except Exception as error:
                errors += 1
                listing["streetImageStatus"] = "provider_unavailable"
                print("Mapillary image lookup failed:", repr(error), flush=True)
                continue

            if not image:
                listing["streetImageStatus"] = "not_found"
                continue

            image_id = image.get("id")
            image_url = image.get("thumb_1024_url")
            if not image_id or not image_url:
                listing["streetImageStatus"] = "not_found"
                continue
            creator = image.get("creator")
            creator_name = (
                creator.get("username")
                if isinstance(creator, dict)
                else None
            )
            listing.update({
                "streetImageUrl": image_url,
                "streetImageAttribution": (
                    f"© {creator_name} / Mapillary"
                    if creator_name
                    else "© Mapillary"
                ),
                "streetImageLink": (
                    f"https://www.mapillary.com/app/?pKey={image_id}"
                ),
                "streetImageCapturedAt": image.get("captured_at"),
                "streetImageStatus": "available",
            })

    if errors:
        return "partial"
    return "partial" if len(located) > len(requested) else "success"


def enrich_listings(listings, target_latitude, target_longitude, maximum_minutes):
    commute_status = add_commute_estimates(
        listings, target_latitude, target_longitude, maximum_minutes
    )
    imagery_status = add_street_imagery(
        listings, os.environ.get("MAPILLARY_ACCESS_TOKEN", "").strip()
    )
    return commute_status, imagery_status


def search_rentcast(
    latitude, longitude, minimum_price, budget, minimum_beds,
    minimum_baths, apartment_type, api_key,
):
    params = {
        "latitude": latitude,
        "longitude": longitude,
        "radius": 10,
        "status": "Active",
        "price": f"{minimum_price}:{budget}",
        "bedrooms": f"{minimum_beds}:*",
        "limit": 50,
    }

    if minimum_baths:
        params["bathrooms"] = f"{minimum_baths}:*"

    if apartment_type:
        params["propertyType"] = apartment_type

    request = Request(
        f"https://api.rentcast.io/v1/listings/rental/long-term?{urlencode(params)}",
        headers={
            "Accept": "application/json",
            "X-Api-Key": api_key,
        },
    )

    print("\n========== RENTCAST SEARCH ==========", flush=True)
    print("API key loaded:", bool(api_key), flush=True)
    print("Search parameters:", params, flush=True)
    print("Request URL:", request.full_url, flush=True)

    try:
        with urlopen(request, timeout=15) as response:
            results = json.loads(response.read().decode("utf-8"))

            print("RentCast status:", response.status, flush=True)

            if not isinstance(results, list):
                raise ValueError("Unexpected RentCast response format.")

            print("Listings received:", len(results), flush=True)
            print("=====================================\n", flush=True)

            return results

    except HTTPError as error:
        details = error.read().decode("utf-8", errors="replace")

        print("\n========== RENTCAST ERROR ==========", flush=True)
        print("HTTP status:", error.code, flush=True)
        print("Reason:", error.reason, flush=True)
        print("Error details:", details, flush=True)
        print("====================================\n", flush=True)

        raise RuntimeError(
            f"RentCast HTTP {error.code}: {details}"
        ) from error

    except URLError as error:
        print("RentCast connection error:", error.reason, flush=True)
        raise

    except Exception as error:
        print("Unexpected RentCast error:", repr(error), flush=True)
        raise


def map_rentcast_listing(item):
    address = (
        item.get("formattedAddress")
        or item.get("addressLine1")
        or "Address not reported"
    )

    last_seen = (
        item.get("lastSeenDate")
        or item.get("listedDate")
        or "Not reported"
    )

    status = item.get("status") or "Unknown"

    return {
        "id": item.get("id") or address,
        "title": f'{item.get("propertyType") or "Rental"} · {address}',
        "address": address,
        "lat": item.get("latitude"),
        "lon": item.get("longitude"),
        "price": item.get("price"),
        "propertyType": item.get("propertyType"),
        "beds": item.get("bedrooms"),
        "baths": item.get("bathrooms"),
        "sqft": item.get("squareFootage"),
        "commuteTimeMin": None,
        "utilitiesMonthly": None,
        "sourceLabel": "RentCast API",
        "sourceUrl": None,
        "lastUpdated": last_seen,
        "verificationStatus": status,
        "listedDate": item.get("listedDate"),
        "daysOnMarket": item.get("daysOnMarket"),
        "mlsName": item.get("mlsName"),
        "mlsNumber": item.get("mlsNumber"),
        "agentName": (item.get("listingAgent") or {}).get("name"),
        "agentPhone": (item.get("listingAgent") or {}).get("phone"),
        "petPolicy": "Not reported by listing source",
        "description": (
            f"{status} rental listing reported by RentCast. "
            "Confirm current availability, price, and fees "
            "before contacting the property."
        ),
        "amenities": [],
        "score": 70,
        "matchReason": (
            "Matched the active rental search filters from RentCast."
        ),
    }


class handler(BaseHTTPRequestHandler):

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")

        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        try:
            content_length = int(self.headers.get("Content-Length", 0))
        except (TypeError, ValueError):
            self.send_json(400, {
                "status": "error",
                "message": "Content-Length must be a valid integer.",
            })
            return
        if content_length <= 0 or content_length > 1024 * 1024:
            self.send_json(413, {
                "status": "error",
                "message": "Search request must be between 1 byte and 1 MB.",
            })
            return

        try:
            data = json.loads(
                self.rfile.read(content_length).decode("utf-8")
            )

            budget = int(data.get("budget", 2500))
            minimum_price = int(data.get("minimumPrice", 0))

            location = str(
                data.get("location", "")
            ).strip()

            latitude = data.get("latitude")
            longitude = data.get("longitude")

            latitude = (
                float(latitude)
                if latitude is not None
                else None
            )

            longitude = (
                float(longitude)
                if longitude is not None
                else None
            )
            maximum_commute_minutes = int(
                data.get("commuteMax", 30)
            )

            if not location:
                self.send_json(400, {
                    "status": "error",
                    "message": "A location is required."
                })
                return
            if not 1 <= maximum_commute_minutes <= 240:
                self.send_json(400, {
                    "status": "error",
                    "message": "Maximum commute must be between 1 and 240 minutes.",
                })
                return

            api_key = os.environ.get(
                "RENTCAST_API_KEY", ""
            ).strip()

            print("\nNew apartment search:", location, flush=True)
            print("RentCast key available:", bool(api_key), flush=True)

            if api_key:

                if not _coordinate_is_valid(latitude, longitude):
                    self.send_json(400, {
                        "status": "error",
                        "message": (
                            "A valid resolved location is required "
                            "to search listings."
                        ),
                    })
                    return

                try:
                    listings = search_rentcast(
                        latitude,
                        longitude,
                        minimum_price,
                        budget,
                        int(data.get("minimumBeds", 1)),
                        int(data.get("minimumBaths", 0)),
                        str(data.get("apartmentType", "")).strip(),
                        api_key,
                    )

                    mapped_listings = [
                        map_rentcast_listing(item)
                        for item in listings
                    ]
                    commute_status, imagery_status = enrich_listings(
                        mapped_listings,
                        latitude,
                        longitude,
                        maximum_commute_minutes,
                    )

                except Exception as error:
                    print(
                        "Apartment search failed:",
                        str(error),
                        flush=True
                    )

                    self.send_json(502, {
                        "status": "provider_error",
                        "message": (
                            "RentCast could not complete the listings "
                            "search. Check the backend terminal "
                            "for the actual error."
                        ),
                        "detail": str(error),
                        "listings": [],
                    })
                    return

                self.send_json(200, {
                    "status": "success",
                    "provider": "RentCast",
                    "search_query": location,
                    "destination": {
                        "label": location,
                        "lat": latitude,
                        "lon": longitude,
                    },
                    "commuteStatus": commute_status,
                    "imageryStatus": imagery_status,
                    "sourceDisclaimer": (
                        "Listings are reported active by RentCast. "
                        "Verify current availability, price, and fees "
                        "with the property contact. OSRM driving times "
                        "do not account for live traffic."
                    ),
                    "listings": mapped_listings,
                    "search_sources": [],
                })
                return

            # External search links when no API key is configured

            city_input = str(
                data.get("city")
                or data.get("suburb")
                or ""
            )

            location_parts = [
                part.strip()
                for part in location.split(",")
                if part.strip()
            ]

            if not city_input:
                city_input = (
                    location_parts[1]
                    if len(location_parts) > 1
                    else location_parts[0]
                )

            city = re.sub(
                r"[^a-z0-9]+",
                "-",
                city_input.lower()
            ).strip("-")

            state_match = re.search(
                r"\b([A-Z]{2})\b",
                location,
                re.I
            )

            state = (
                state_match.group(1).lower()
                if state_match
                else "nj"
            )

            query = quote_plus(location)

            search_sources = [
                {
                    "label": "Zillow rentals",
                    "url": (
                        f"https://www.zillow.com/"
                        f"{city}-{state}/rentals/"
                    ),
                },
                {
                    "label": "Apartments.com",
                    "url": (
                        f"https://www.apartments.com/"
                        f"{city}-{state}/"
                    ),
                },
                {
                    "label": "Realtor.com rentals",
                    "url": (
                        f"https://www.realtor.com/"
                        f"apartments/{city}_{state}"
                    ),
                },
                {
                    "label": "Craigslist rentals",
                    "url": (
                        f"https://{state}.craigslist.org/search/apa"
                        f"?max_price={budget}&query={query}&sort=rel"
                    ),
                },
            ]

            self.send_json(200, {
                "status": "success",
                "search_query": location,
                "provider": "external_search_links",
                "sourceDisclaimer": (
                    "Add a RentCast API key on the server "
                    "to display actual rental records here. "
                    "These links open external searches "
                    "and do not import listing data."
                ),
                "listings": [],
                "search_sources": search_sources,
            })

        except Exception as error:
            print("Backend error:", repr(error), flush=True)

            self.send_json(400, {
                "status": "error",
                "message": str(error),
                "listings": [],
            })

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header(
            "Access-Control-Allow-Origin", "*"
        )
        self.send_header(
            "Access-Control-Allow-Methods", "POST, OPTIONS"
        )
        self.send_header(
            "Access-Control-Allow-Headers", "Content-Type"
        )
        self.end_headers()


if __name__ == "__main__":

    api_key = os.environ.get(
        "RENTCAST_API_KEY", ""
    ).strip()

    print("\n=====================================")
    print("APARTMENT HUNTER AGENT - BACKEND")
    print("=====================================")
    print("RentCast API key loaded:", bool(api_key))

    if api_key:
        print("RentCast API mode enabled.")
    else:
        print("WARNING: RentCast API key is missing.")
        print("External search link mode enabled.")

    server = ThreadingHTTPServer(
        ("127.0.0.1", 3001),
        handler
    )

    print("Apartment listing API listening on http://127.0.0.1:3001")
    print("=====================================\n")

    server.serve_forever()
