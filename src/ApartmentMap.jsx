import React, { useEffect } from 'react';
import {
  CircleMarker,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './ApartmentMap.css';

const isCoordinate = (value) => (
  value !== null
  && value !== undefined
  && value !== ''
  && Number.isFinite(Number(value))
);

function FitMapBounds({ points }) {
  const map = useMap();

  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) {
      map.setView(points[0], 13);
      return;
    }
    map.fitBounds(L.latLngBounds(points).pad(0.18), { maxZoom: 14 });
  }, [map, points]);

  return null;
}

function priceIcon(price) {
  const label = `$${Math.round(Number(price)).toLocaleString()}`;
  return L.divIcon({
    className: 'apartment-map-price-icon',
    html: `<span>${label}</span>`,
    iconSize: [74, 34],
    iconAnchor: [37, 34],
  });
}

function ApartmentMap({ listings, destination }) {
  const locatedListings = listings.filter((listing) => (
    isCoordinate(listing.lat)
    && isCoordinate(listing.lon)
    && Number(listing.lat) >= -90
    && Number(listing.lat) <= 90
    && Number(listing.lon) >= -180
    && Number(listing.lon) <= 180
  ));
  const hasDestination = destination
    && isCoordinate(destination.lat)
    && isCoordinate(destination.lon);
  const points = [
    ...(hasDestination ? [[Number(destination.lat), Number(destination.lon)]] : []),
    ...locatedListings.map((listing) => [Number(listing.lat), Number(listing.lon)]),
  ];

  if (!points.length) {
    return (
      <section className="apartment-map-panel">
        <div className="apartment-map-heading">
          <div>
            <p className="eyebrow">Explore nearby</p>
            <h3>Map unavailable</h3>
          </div>
        </div>
        <p className="apartment-map-empty">
          The returned listings do not include map coordinates.
        </p>
      </section>
    );
  }

  return (
    <section className="apartment-map-panel">
      <div className="apartment-map-heading">
        <div>
          <p className="eyebrow">Explore nearby</p>
          <h3>Listing map</h3>
          <p>Select a price marker to view listing details.</p>
        </div>
        <span className="apartment-map-count">
          {locatedListings.length} mapped {locatedListings.length === 1 ? 'home' : 'homes'}
        </span>
      </div>
      <MapContainer
        className="apartment-map"
        center={points[0]}
        zoom={12}
        scrollWheelZoom={false}
        aria-label="Map of rental listings and target destination"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
        />
        <FitMapBounds points={points} />
        {hasDestination && (
          <CircleMarker
            center={[Number(destination.lat), Number(destination.lon)]}
            pathOptions={{ color: '#b45309', fillColor: '#f59e0b', fillOpacity: 0.9 }}
            radius={9}
          >
            <Tooltip permanent direction="top">Target</Tooltip>
            <Popup>
              <strong>Target destination</strong>
              <br />
              {destination.label}
            </Popup>
          </CircleMarker>
        )}
        {locatedListings.map((listing) => (
          <Marker
            key={listing.id}
            position={[Number(listing.lat), Number(listing.lon)]}
            icon={priceIcon(listing.price)}
          >
            <Popup>
              <div className="apartment-map-popup">
                <strong>{listing.title}</strong>
                <span>{listing.address}</span>
                <b>${Number(listing.price).toLocaleString()} / month</b>
                <span>
                  {listing.commuteTimeMin == null
                    ? 'Driving commute unavailable'
                    : `${listing.commuteTimeMin} min · ${listing.drivingDistanceMiles} mi driving`}
                </span>
                {listing.sourceUrl && (
                  <a href={listing.sourceUrl} target="_blank" rel="noreferrer">
                    Open listing source
                  </a>
                )}
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
      <p className="apartment-map-attribution-note">
        Map data © OpenStreetMap contributors · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">Report a map issue</a>
      </p>
    </section>
  );
}

export default ApartmentMap;
