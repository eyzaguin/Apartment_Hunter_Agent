import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

from api.search import (
    OSRM_MAX_LISTINGS,
    _fetch_osrm_table,
    add_commute_estimates,
    add_street_imagery,
)


class CommuteEstimateTests(unittest.TestCase):
    def test_table_values_are_converted_and_compared_with_limit(self):
        listings = [
            {"id": "near", "lat": 40.7, "lon": -74.0},
            {"id": "far", "lat": 40.8, "lon": -74.1},
        ]
        table = {
            "durations": [[600], [1800]],
            "distances": [[1609.344], [8046.72]],
        }

        with patch("api.search._fetch_osrm_table", return_value=table):
            status = add_commute_estimates(listings, 40.6, -74.2, 20)

        self.assertEqual(status, "success")
        self.assertEqual(listings[0]["commuteTimeMin"], 10)
        self.assertEqual(listings[0]["drivingDistanceMiles"], 1)
        self.assertTrue(listings[0]["meetsMaxCommute"])
        self.assertFalse(listings[1]["meetsMaxCommute"])
        self.assertIn("live traffic", listings[0]["commuteDisclaimer"])

    def test_missing_coordinates_never_generate_commute_values(self):
        listings = [{"id": "unknown", "lat": None, "lon": None}]

        with patch("api.search._fetch_osrm_table") as fetch_table:
            status = add_commute_estimates(listings, 40.6, -74.2, 30)

        fetch_table.assert_not_called()
        self.assertEqual(status, "listing_coordinates_unavailable")
        self.assertIsNone(listings[0]["commuteTimeMin"])
        self.assertIsNone(listings[0]["drivingDistanceMiles"])
        self.assertIsNone(listings[0]["meetsMaxCommute"])

    def test_unreachable_table_cells_remain_unknown(self):
        listings = [{"id": "unreachable", "lat": 40.7, "lon": -74.0}]

        with patch(
            "api.search._fetch_osrm_table",
            return_value={"durations": [[None]], "distances": [[None]]},
        ):
            add_commute_estimates(listings, 40.6, -74.2, 30)

        self.assertIsNone(listings[0]["commuteTimeMin"])
        self.assertIsNone(listings[0]["meetsMaxCommute"])

    def test_google_directions_links_are_keyless_and_use_requested_modes(self):
        listings = [{"id": "home", "lat": 40.7, "lon": -74.0}]

        with patch("api.search._fetch_osrm_table", return_value={
            "durations": [[600]],
            "distances": [[1609.344]],
        }):
            add_commute_estimates(listings, 40.6, -74.2, 30)

        transit = urlparse(listings[0]["googleTransitUrl"])
        walking = urlparse(listings[0]["googleWalkingUrl"])
        self.assertEqual(transit.netloc, "www.google.com")
        self.assertEqual(parse_qs(transit.query)["travelmode"], ["transit"])
        self.assertEqual(parse_qs(walking.query)["travelmode"], ["walking"])
        self.assertNotIn("key", parse_qs(transit.query))

    def test_table_request_is_cached_and_has_a_timeout(self):
        class FakeResponse:
            def __enter__(self):
                return self

            def __exit__(self, exception_type, exception, traceback):
                return False

            def read(self):
                return b'{"code":"Ok"}'

        listings = [{"lat": 51.50001, "lon": -0.12001}]
        with patch.dict("api.search._response_cache", {}, clear=True):
            with patch("api.search.urlopen", return_value=FakeResponse()) as request:
                _fetch_osrm_table(listings, 51.51, -0.13)
                _fetch_osrm_table(listings, 51.51, -0.13)

        request.assert_called_once()
        self.assertEqual(request.call_args.kwargs["timeout"], 5)
        self.assertIn("/table/v1/driving/", request.call_args.args[0].full_url)

    def test_table_lookup_caps_listing_count(self):
        listings = [
            {"id": str(index), "lat": 40.7, "lon": -74.0}
            for index in range(OSRM_MAX_LISTINGS + 1)
        ]
        table = {
            "durations": [[60] for _ in range(OSRM_MAX_LISTINGS)],
            "distances": [[100] for _ in range(OSRM_MAX_LISTINGS)],
        }

        with patch("api.search._fetch_osrm_table", return_value=table) as fetch_table:
            status = add_commute_estimates(listings, 40.6, -74.2, 30)

        self.assertEqual(status, "partial")
        self.assertEqual(len(fetch_table.call_args.args[0]), OSRM_MAX_LISTINGS)
        self.assertEqual(listings[-1]["commuteStatus"], "request_limit")
        self.assertIsNone(listings[-1]["commuteTimeMin"])


class StreetImageryTests(unittest.TestCase):
    def test_no_token_leaves_image_unavailable_without_a_request(self):
        listings = [{"id": "home", "lat": 40.7, "lon": -74.0}]

        with patch("api.search._fetch_mapillary_image") as fetch_image:
            status = add_street_imagery(listings, "")

        fetch_image.assert_not_called()
        self.assertEqual(status, "not_configured")
        self.assertIsNone(listings[0]["streetImageUrl"])

    def test_image_metadata_includes_attribution_and_original_link(self):
        listings = [{"id": "home", "lat": 40.7, "lon": -74.0}]
        image = {
            "id": "image-123",
            "thumb_1024_url": "https://images.mapillary.com/image-123/thumb-1024.jpg",
            "captured_at": 1700000000000,
            "creator": {"username": "street-photographer"},
        }

        with patch("api.search._fetch_mapillary_image", return_value=image):
            status = add_street_imagery(listings, "test-token")

        self.assertEqual(status, "success")
        self.assertEqual(listings[0]["streetImageStatus"], "available")
        self.assertEqual(
            listings[0]["streetImageAttribution"],
            "© street-photographer / Mapillary",
        )
        self.assertEqual(
            listings[0]["streetImageLink"],
            "https://www.mapillary.com/app/?pKey=image-123",
        )

    def test_missing_nearby_image_remains_a_placeholder(self):
        listings = [{"id": "home", "lat": 40.7, "lon": -74.0}]

        with patch("api.search._fetch_mapillary_image", return_value=None):
            add_street_imagery(listings, "test-token")

        self.assertEqual(listings[0]["streetImageStatus"], "not_found")
        self.assertIsNone(listings[0]["streetImageUrl"])


if __name__ == "__main__":
    unittest.main()
