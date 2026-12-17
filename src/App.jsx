import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './App.css';
import TrueCostCalculator, { CalculatorIcon } from './TrueCostCalculator';
import ApartmentMap from './ApartmentMap';

const MONTHLY_ESTIMATES_KEY = 'apartment-hunter.monthly-estimates.v1';
const DEFAULT_MONTHLY_ESTIMATES = Object.freeze({
  electricity: 120,
  water: 45,
  internet: 60,
  insurance: 20,
});
const MONTHLY_ESTIMATE_LABELS = {
  electricity: 'Electricity',
  water: 'Water',
  internet: 'Internet',
  insurance: 'Renters insurance',
};
const GEOCODE_CACHE_TTL_MS = 60 * 60 * 1000;
const GEOCODE_MIN_INTERVAL_MS = 1000;
const GEOCODE_TIMEOUT_MS = 8000;
const geocodeCache = new Map();
let lastGeocodeRequestAt = 0;

const loadMonthlyEstimates = () => {
  if (typeof window === 'undefined') return { ...DEFAULT_MONTHLY_ESTIMATES };
  try {
    const saved = JSON.parse(window.localStorage.getItem(MONTHLY_ESTIMATES_KEY) || '{}');
    return Object.fromEntries(
      Object.entries(DEFAULT_MONTHLY_ESTIMATES).map(([key, fallback]) => {
        const value = Number(saved[key]);
        return [key, Number.isFinite(value) && value >= 0 && value <= 1000 ? value : fallback];
      }),
    );
  } catch (error) {
    console.error('Could not load monthly expense estimates.', error);
    return { ...DEFAULT_MONTHLY_ESTIMATES };
  }
};

const PREFERENCE_OPTIONS = [
  'Assigned parking',
  'Garage parking',
  'In-unit washer and dryer',
  'Pet friendly',
  'Balcony or patio',
  'Gym or fitness center',
  'Dishwasher',
  'Air conditioning',
  'Near public transportation',
  'Two or more bedrooms',
  'No application fee',
  'Elevator',
  'Utilities included',
  'Hardwood flooring',
  'Outdoor space',
  'Secure building entry',
  'Extra storage',
];

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const getAssistantReply = (question, context) => {
  const query = question.toLowerCase();
  const currencyBudget = `$${context.budget.toLocaleString()}`;
  const matches = context.shortlist.filter((item) => item.price <= context.budget);

  if (/afford|true cost|overall cost|move[- ]?in|before moving|prepare.*money|how much.*moving|expenses? might|overlook|cost higher|monthly cost/.test(query)) {
    const financial = context.financialSummary;
    if (!financial) {
      return 'I can use the calculator’s current estimates for that. Open True Cost, enter the expenses you know, then ask me again for an analysis.';
    }
    if (/lowest|which apartment|compare apartments|overall cost/.test(query)) {
      if (financial.comparisonCosts.length < 2) {
        return 'Select at least two listings with Compare costs to compare the listing-reported costs side by side. Unknown fees will remain marked as incomplete.';
      }
      const lowest = [...financial.comparisonCosts].sort((first, second) => first.total - second.total)[0];
      return `Among the selected listings, ${lowest.title} has the lowest currently reported monthly subtotal at ${formatFinancialMoney(lowest.total)}. This includes only known listing costs; incomplete fees may change the overall comparison.`;
    }
    if (/move[- ]?in|before moving|prepare.*money|how much.*moving/.test(query)) {
      return `The current move-in estimate is ${formatFinancialMoney(financial.moveInTotal)}: ${formatFinancialMoney(financial.refundableMoveIn)} marked refundable and ${formatFinancialMoney(financial.nonRefundableMoveIn)} in other listed costs. Confirm charges and deposit terms before signing.`;
    }
    if (/afford/.test(query)) {
      const ratio = financial.housingToGrossRatio == null
        ? 'Add gross household income in the calculator to see the housing-to-income ratio.'
        : `Housing is about ${financial.housingToGrossRatio.toFixed(1)}% of the gross income entered.`;
      const remaining = financial.takeHomeRemaining == null
        ? 'Add take-home income and monthly obligations for a remaining-income estimate.'
        : `${formatFinancialMoney(financial.takeHomeRemaining)} remains after the housing estimate and expenses entered.`;
      return `${ratio} ${remaining} The 30% target is a general starting guideline, not an approval or affordability guarantee.`;
    }
    if (/overlook/.test(query)) {
      return `The calculator currently totals ${formatFinancialMoney(financial.monthlyTotal)}/month, with ${formatFinancialMoney(financial.additionalMonthly)} beyond advertised rent. Check whether utilities, parking, pet rent, amenity fees, renters insurance, setup fees, deposits, or moving costs apply. ${financial.hasUnknownListingFees ? 'Some listing fees are not reported and still need verification.' : ''}`;
    }
    return `The current estimate is ${formatFinancialMoney(financial.monthlyTotal)}/month, or ${formatFinancialMoney(financial.annualTotal)} per year. The additional ${formatFinancialMoney(financial.additionalMonthly)}/month comes from entered expenses and reported fees, not the advertised rent alone.`;
  }

  if (/live|real|actual|available|book|apply|contact|landlord/.test(query)) {
    return 'The app can display rental records from its configured provider. A provider-reported active status is not a guarantee of current availability, so confirm price, fees, and status with the property contact.';
  }
  if (/budget|afford|rent|price|cost|expensive/.test(query)) {
    if (context.shortlist.length === 0) {
      return `Your monthly budget is ${currencyBudget}. Run a search to find rental records from the configured provider and compare reported rents.`;
    }
    return `Your monthly budget is ${currencyBudget}, and ${matches.length} of ${context.shortlist.length} returned ${context.shortlist.length === 1 ? 'listing is' : 'listings are'} at or below it${context.withinBudgetOnly ? '. Your budget filter is on' : ''}. Confirm rent with the property contact.`;
  }
  if (/commute|travel|drive|transit|minutes|time/.test(query)) {
    const estimates = context.shortlist.filter((item) => item.commuteTimeMin != null);
    if (!estimates.length) {
      return `You’ve set a preferred maximum driving commute of ${context.commuteMax} minutes, but no route estimates are available for the current listings. Walking and transit directions can be opened in Google Maps when coordinates are available.`;
    }
    const meetingPreference = estimates.filter((item) => item.commuteTimeMin <= context.commuteMax).length;
    return `${meetingPreference} of ${estimates.length} listings with OSRM driving estimates meet your ${context.commuteMax}-minute preference. These estimates do not account for live traffic; use the walking or transit links for other modes.`;
  }
  if (/pet|dog|cat|animal/.test(query)) {
    return context.pets
      ? 'Pet-friendly is selected as a preference, but the current listings provider may not report pet policies. Confirm rules with each property.'
      : 'You don’t currently require a pet-friendly home. I can turn that on if you’d like—or you can enable the preference under More filters.';
  }
  if (/preference|parking|laundry|washer|dryer|bedroom|bedrooms|amenit/.test(query)) {
    return context.preferences.length
      ? `Your nice-to-have amenities are ${context.preferences.join(', ')}. Amenities missing from provider data are treated as unknown, not as confirmed mismatches. Want to add another?`
      : 'You haven’t picked any extra amenities yet. I can add one for you—try “I’d like garage parking,” or choose from More filters.';
  }
  if (/shortlist|result|match|recommend|best|which apartment/.test(query)) {
    if (context.shortlist.length === 0) {
      return 'Your shortlist is still empty. I can take you to your search, or you can ask me to run it when you’re ready.';
    }
    const shown = context.withinBudgetOnly ? matches : context.shortlist;
    if (shown.length === 0) {
      return `No returned listings fit your ${currencyBudget} limit. You can raise your budget or turn off the budget filter to see any over-budget results.`;
    }
    const topMatch = shown[0];
    if (/compare|all|difference/.test(query) && shown.length > 1) {
      const comparisons = shown
        .map((item) => `${item.title}: $${item.price.toLocaleString()}/mo, ${item.commuteTimeMin == null ? 'commute unavailable' : `${item.commuteTimeMin} min commute`}, ${item.finalScore}/100 match`)
        .join('; ');
      return `Here’s a quick side-by-side: ${comparisons}. Scores are only applied to listings returned by the app; availability and commute estimates must be verified.`;
    }
    return `Your top-ranked returned listing is “${topMatch.title}” at $${topMatch.price.toLocaleString()}/month. Commute: ${topMatch.commuteTimeMin == null ? 'not available' : `${topMatch.commuteTimeMin} minutes`}. Match score: ${topMatch.finalScore}/100. Verify availability with the property contact.`;
  }
  if (/improve|next step|what should|suggest|recommendation|missing/.test(query)) {
    const tips = [];
    if (context.preferences.length === 0) tips.push('add a must-have amenity');
    if (!context.withinBudgetOnly) tips.push('turn on the within-budget filter');
    if (context.commuteMax >= 45) tips.push('tighten the commute limit if travel time is important');
    if (context.pets) tips.push('confirm pet policies when considering real homes');
    if (tips.length === 0) tips.push('compare the returned listings and verify any missing details with the property contact');
    return `A couple of useful next steps: ${tips.join('; ')}. You can change your filters here at any time.`;
  }
  if (/criteria|my search|what have i|what did i/.test(query)) {
    const mustHaves = context.preferences.length ? context.preferences.join(', ') : 'none added yet';
    return `Here’s your current search: near ${context.location || 'no location entered'}, up to ${currencyBudget}/month, at least ${context.minimumBeds || 1} bedroom(s), commute up to ${context.commuteMax} minutes, ${context.pets ? 'pet friendly preferred' : 'no pet requirement'}, and nice-to-have amenities: ${mustHaves}. The budget filter is ${context.withinBudgetOnly ? 'on' : 'off'}.`;
  }
  if (/how|work|agent|reason|trace|search/.test(query)) {
    return 'The agent resolves your location, queries the configured rental listings provider, and ranks returned records by rent and reported property details. It does not invent commute estimates or guarantee availability. The Reasoning Trace shows each step.';
  }
  if (/help|what can|do you/.test(query)) {
    return 'I can help with your budget, commute preference, pets, amenities, and returned listings. Try “Set my budget to $2,200” or “Compare my matches.”';
  }
  return 'I’m here to help compare your filters and returned rental records. Try “Set my budget to $2,200” or “Compare my matches.” Check listing details with the property contact.';
};

const formatFinancialMoney = (value) => `$${Math.round(Number.isFinite(value) ? value : 0).toLocaleString()}`;

function ListingArtwork({ item, index }) {
  const [imageAvailable, setImageAvailable] = useState(Boolean(item.streetImageUrl));

  useEffect(() => {
    setImageAvailable(Boolean(item.streetImageUrl));
  }, [item.streetImageUrl]);

  return (
    <div className={`listing-art listing-art-${(index % 3) + 1}`}>
      {imageAvailable ? (
        <img
          className="listing-street-image"
          src={item.streetImageUrl}
          alt={`Mapillary street-level imagery near ${item.address}; not a verified listing photograph`}
          loading="lazy"
          onError={() => setImageAvailable(false)}
        />
      ) : (
        <div className="listing-art-placeholder" aria-label="Property photo unavailable">
          <span className="building-illustration" aria-hidden="true">⌂</span>
          <span>
            {item.streetImageStatus === 'not_found'
              ? 'No nearby street imagery'
              : 'Street imagery unavailable'}
          </span>
        </div>
      )}
      <span className="listing-rank">#{index + 1} match</span>
      <span className="listing-score">{item.finalScore}<small>/100</small></span>
      {imageAvailable && (
        <div className="listing-image-credit">
          <span>Street-level imagery · not a listing photo</span>
          <a href={item.streetImageLink} target="_blank" rel="noreferrer">
            {item.streetImageAttribution || '© Mapillary'}
          </a>
        </div>
      )}
    </div>
  );
}

export default function ApartmentHunterApp() {
  const [budget, setBudget] = useState(2500);
  const [totalHousingBudgetContext, setTotalHousingBudgetContext] = useState(null);
  const [minimumPrice, setMinimumPrice] = useState(0);
  const [location, setLocation] = useState('1000 Morris Avenue, Union, NJ');
  const [commuteMax, setCommuteMax] = useState(30);
  const [minimumBeds, setMinimumBeds] = useState(1);
  const [minimumBaths, setMinimumBaths] = useState(0);
  const [apartmentType, setApartmentType] = useState('Any');
  const [withinBudgetOnly, setWithinBudgetOnly] = useState(false);
  const [pets, setPets] = useState(true);
  const [preferences, setPreferences] = useState([]);
  const [preferenceToAdd, setPreferenceToAdd] = useState('');
  const [openFilter, setOpenFilter] = useState('');
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [comparisonIds, setComparisonIds] = useState([]);
  const [agentState, setAgentState] = useState('IDLE');
  const [logs, setLogs] = useState([]);
  const [shortlist, setShortlist] = useState([]);
  const [listingSources, setListingSources] = useState([]);
  const [listingProvider, setListingProvider] = useState('');
  const [listingDisclaimer, setListingDisclaimer] = useState('');
  const [commuteStatus, setCommuteStatus] = useState('');
  const [imageryStatus, setImageryStatus] = useState('');
  const [destination, setDestination] = useState(null);
  const [monthlyEstimates, setMonthlyEstimates] = useState(loadMonthlyEstimates);
  const [listingErrorMessage, setListingErrorMessage] = useState('');
  const [activeTab, setActiveTab] = useState('dashboard');
  const [errorMessage, setErrorMessage] = useState('');
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [selectedCostListingId, setSelectedCostListingId] = useState(null);
  const [costComparisonIds, setCostComparisonIds] = useState([]);
  const [calculatorSummary, setCalculatorSummary] = useState(null);
  const closeCalculator = useCallback(() => setCalculatorOpen(false), []);
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Hi! I’m your Apartment Hunter guide 👋 I can explain your search, compare matches, or update your filters. What would be helpful?',
      suggestions: ['Review my filters', 'Compare my matches', 'What should I do next?'],
    },
  ]);

  const addLog = (step, title, details) => {
    setLogs((previous) => [
      ...previous,
      {
        id: `${Date.now()}-${Math.random()}`,
        step,
        title,
        details,
        time: new Date().toLocaleTimeString(),
      },
    ]);
  };

  const updateSearchBudget = (value) => {
    setBudget(value);
    setTotalHousingBudgetContext(null);
  };

  const openCalculatorForListing = (item) => {
    setSelectedCostListingId(item.id);
    setCalculatorOpen(true);
  };

  const toggleCostComparison = (itemId) => {
    setCostComparisonIds((current) => {
      if (current.includes(itemId)) return current.filter((id) => id !== itemId);
      return current.length < 3 ? [...current, itemId] : current;
    });
  };

  const applyHousingBudgetToSearch = (maximumBaseRent, totalBudget, estimatedAdditional) => {
    setBudget(maximumBaseRent);
    setMinimumPrice((current) => Math.min(current, maximumBaseRent));
    setWithinBudgetOnly(true);
    setTotalHousingBudgetContext({ totalBudget, estimatedAdditional });
    setActiveTab('dashboard');
    setCalculatorOpen(false);
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(MONTHLY_ESTIMATES_KEY, JSON.stringify(monthlyEstimates));
    } catch (error) {
      console.error('Could not save monthly expense estimates.', error);
    }
  }, [monthlyEstimates]);

  const updateMonthlyEstimate = (key, value) => {
    const amount = Number(value);
    setMonthlyEstimates((current) => ({
      ...current,
      [key]: Number.isFinite(amount) ? Math.min(1000, Math.max(0, amount)) : 0,
    }));
  };

  const listingsWithEstimates = useMemo(() => {
    const estimatedAdditionalExpenses = Object.values(monthlyEstimates)
      .reduce((total, amount) => total + amount, 0);
    return shortlist.map((item) => {
      const reportedUtilities = item.utilitiesIncluded
        ? 0
        : Number(item.utilitiesMonthly) || 0;
      const verifiedFees = Array.isArray(item.recurringFees)
        ? item.recurringFees
          .filter((fee) => fee?.verified === true && !fee.includedInRent)
          .reduce((total, fee) => total + (Number(fee.amount) || 0), 0)
        : 0;
      const knownPropertyCosts = reportedUtilities + verifiedFees;
      const estimatedMonthlyCost = item.price
        + estimatedAdditionalExpenses
        + knownPropertyCosts;
      return {
        ...item,
        estimatedExpenses: monthlyEstimates,
        estimatedAdditionalExpenses,
        knownPropertyCosts,
        estimatedMonthlyCost,
        remainingBudget: budget - estimatedMonthlyCost,
      };
    });
  }, [shortlist, monthlyEstimates, budget]);

  const selectedCostListing = listingsWithEstimates.find(
    (item) => item.id === selectedCostListingId,
  ) || null;
  const costComparisonListings = useMemo(
    () => listingsWithEstimates.filter((item) => costComparisonIds.includes(item.id)),
    [listingsWithEstimates, costComparisonIds],
  );
  const handleCalculatorSummaryChange = useCallback((summary) => {
    setCalculatorSummary(summary);
  }, []);

  const geocodeAddress = async (addressQuery) => {
    const cacheKey = addressQuery.trim().toLowerCase();
    const cached = geocodeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    const waitForRateLimit = Math.max(
      0,
      GEOCODE_MIN_INTERVAL_MS - (Date.now() - lastGeocodeRequestAt),
    );
    if (waitForRateLimit > 0) await wait(waitForRateLimit);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      GEOCODE_TIMEOUT_MS,
    );
    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&q=${encodeURIComponent(addressQuery)}`,
        { signal: controller.signal },
      );
      if (!response.ok) {
        throw new Error(`Geocoding request failed with status ${response.status}`);
      }

      const data = await response.json();
      if (data.length > 0) {
        const address = data[0].address || {};
        const geocoded = {
          displayName: data[0].display_name,
          lat: Number.parseFloat(data[0].lat),
          lon: Number.parseFloat(data[0].lon),
          road: address.road || address.street || 'Main St',
          suburb:
            address.suburb ||
            address.neighbourhood ||
            address.city_district ||
            address.town ||
            address.city ||
            'Local Area',
          city: address.city || address.town || address.village || address.county || 'Region',
          geocodeUnavailable: false,
        };
        if (
          Number.isFinite(geocoded.lat)
          && Number.isFinite(geocoded.lon)
          && geocoded.lat >= -90
          && geocoded.lat <= 90
          && geocoded.lon >= -180
          && geocoded.lon <= 180
        ) {
          geocodeCache.set(cacheKey, {
            value: geocoded,
            expiresAt: Date.now() + GEOCODE_CACHE_TTL_MS,
          });
          lastGeocodeRequestAt = Date.now();
          return geocoded;
        }
      }
    } catch (error) {
      console.warn('Geocoding request failed; no destination coordinates will be used.', error);
    } finally {
      window.clearTimeout(timeoutId);
    }

    const unavailable = {
      displayName: addressQuery,
      lat: null,
      lon: null,
      road: '',
      suburb: '',
      city: '',
      geocodeUnavailable: true,
    };
    geocodeCache.set(cacheKey, {
      value: unavailable,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    lastGeocodeRequestAt = Date.now();
    return unavailable;
  };

  const runAgent = async () => {
    const targetLocation = location.trim();
    if (!targetLocation) {
      setErrorMessage('Enter a target address or landmark to run the demo.');
      return;
    }

    setErrorMessage('');
    setAgentState('RUNNING');
    setLogs([]);
    setShortlist([]);
    setListingSources([]);
    setListingProvider('');
    setListingDisclaimer('');
    setCommuteStatus('');
    setImageryStatus('');
    setDestination(null);
    setListingErrorMessage('');
    setComparisonIds([]);
    setActiveTab('console');

    try {
      addLog(1, 'Calling Tool: geocode_and_parse_address', { inputQuery: targetLocation });
      const geoData = await geocodeAddress(targetLocation);
      addLog(1, 'Tool Output: geocode_and_parse_address', {
        resolvedAddress: geoData.displayName,
        extractedRoad: geoData.road,
        extractedSuburb: geoData.suburb,
        latitude: geoData.lat,
        longitude: geoData.lon,
        status: geoData.geocodeUnavailable ? 'NOT_RESOLVED' : 'SUCCESS',
      });
      if (!geoData.geocodeUnavailable) {
        setDestination({
          label: geoData.displayName,
          lat: geoData.lat,
          lon: geoData.lon,
        });
      }

      addLog(2, 'Calling Tool: search_listings_radius', {
        center: geoData.displayName,
        radiusMiles: 4,
        minPrice: minimumPrice,
        maxPrice: budget,
        minimumBeds,
        minimumBaths,
        apartmentType,
      });
      await wait(600);

      let dynamicListings = [];
      let listingSourceStatus = 'SOURCE_ERROR';
      let commuteResultStatus = 'unavailable';
      let imageryResultStatus = 'not_configured';
      try {
        const listingResponse = await fetch('/api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            location: targetLocation,
            budget,
            latitude: geoData.lat,
            longitude: geoData.lon,
            commuteMax,
            city: geoData.city,
            suburb: geoData.suburb,
            minimumPrice,
            minimumBeds,
            minimumBaths,
            apartmentType: apartmentType === 'Any' ? '' : apartmentType,
          }),
        });
        const listingData = await listingResponse.json();
        if (!listingResponse.ok) {
         throw new Error(
  listingData.detail ||
  listingData.message ||
  'The listing source returned an error.'
);
        }
        dynamicListings = Array.isArray(listingData.listings)
  ? listingData.listings
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        ...item,
        price: item.price == null || item.price === ''
          ? null
          : Number(item.price),
        lat: item.lat != null && Number.isFinite(Number(item.lat))
          ? Number(item.lat)
          : null,
        lon: item.lon != null && Number.isFinite(Number(item.lon))
          ? Number(item.lon)
          : null,
        commuteTimeMin: item.commuteTimeMin != null && Number.isFinite(Number(item.commuteTimeMin))
          ? Number(item.commuteTimeMin)
          : null,
        drivingDistanceMiles: item.drivingDistanceMiles != null && Number.isFinite(Number(item.drivingDistanceMiles))
          ? Number(item.drivingDistanceMiles)
          : null,
        amenities: Array.isArray(item.amenities)
          ? item.amenities
          : [],
        matchReason: item.matchReason || 'Rental listing from RentCast.',
      }))
      .filter((item) => Number.isFinite(item.price))
  : [];

console.log('RentCast response:', listingData);
console.log('Processed listings:', dynamicListings);
console.log('Total displayable listings:', dynamicListings.length);
        setListingSources(listingData.search_sources || []);
        setListingProvider(listingData.provider || '');
        setListingDisclaimer(listingData.sourceDisclaimer || '');
        setCommuteStatus(listingData.commuteStatus || 'unavailable');
        setImageryStatus(listingData.imageryStatus || 'not_configured');
        commuteResultStatus = listingData.commuteStatus || 'unavailable';
        imageryResultStatus = listingData.imageryStatus || 'not_configured';
        if (listingData.destination) setDestination(listingData.destination);
        listingSourceStatus = listingData.status === 'success' ? 'SUCCESS' : 'SOURCE_ERROR';
      } catch (listingError) {
        console.error('The rental listing search failed.', listingError);
        setListingErrorMessage(
          listingError instanceof Error
            ? listingError.message
            : 'Could not load rental listings. Check the API configuration and try again.',
        );
      }

      addLog(
        2,
        'Tool Output: search_listings_radius',
        listingSourceStatus === 'SUCCESS'
          ? `Returned ${dynamicListings.length} public source entries near ${geoData.displayName}. Listings remain unverified until opened on the source.`
          : 'The public listing feed was unavailable. No invented or demo listings are being shown.',
      );

      addLog(3, 'Calling Tool: calculate_driving_commutes', {
        destination: geoData.displayName,
        mode: 'driving',
        provider: 'OSRM Table API',
        maximumMinutes: commuteMax,
      });
      addLog(3, 'Tool Output: calculate_driving_commutes', {
        status: commuteResultStatus,
        availableEstimates: dynamicListings.filter((item) => item.commuteTimeMin != null).length,
        imageryStatus: imageryResultStatus,
        note: 'OSRM driving estimates exclude live traffic; transit and walking open in Google Maps.',
      });

      addLog(4, 'Calling Tool: score_and_rank_apartments', {
        budget,
        minimumBeds,
        commuteMax,
        pets,
        preferences,
      });
      await wait(400);

      const scored = dynamicListings
        .map((item) => {
          let scoreAdjustment = 0;
          const notes = [item.matchReason];

          const estimatedMonthlyCost = item.price
            + Object.values(monthlyEstimates).reduce((total, amount) => total + amount, 0);
          if (item.price <= budget) {
            const budgetHeadroomPoints = Math.round(15 * (budget - item.price) / budget);
            scoreAdjustment += budgetHeadroomPoints;
            notes.push(`Rent is within budget, with ${budgetHeadroomPoints} ranking points for budget headroom.`);
          } else {
            scoreAdjustment -= 10;
            notes.push(`Rent is $${item.price - budget} above your monthly budget.`);
          }

          if (item.beds != null && item.beds < minimumBeds) {
            scoreAdjustment -= 20;
            notes.push(`Missing mandatory bedroom count: ${item.beds} vs. ${minimumBeds}+ required.`);
          } else if (item.beds != null) {
            scoreAdjustment += 10;
            notes.push(`Meets the ${minimumBeds}+ bedroom requirement.`);
          } else {
            notes.push('Bedroom count is not reported; open the source to verify.');
          }

          if (item.commuteTimeMin != null && item.commuteTimeMin > commuteMax) {
            scoreAdjustment -= 15;
            notes.push(`Commute (${item.commuteTimeMin} min) exceeds your target.`);
          } else if (item.commuteTimeMin != null) {
            const commutePoints = Math.round(
              10 * Math.max(0, 1 - item.commuteTimeMin / commuteMax),
            );
            scoreAdjustment += commutePoints;
            notes.push(
              `The ${item.commuteTimeMin}-minute driving estimate adds ${commutePoints} commute points toward your ${commuteMax}-minute preference.`,
            );
          } else if (item.commuteTimeMin == null) {
            notes.push('Commute time is unavailable; no commute ranking adjustment was applied.');
          }
          if (pets && item.amenities.length > 0 && !item.amenities.includes('Pet friendly')) {
            scoreAdjustment -= 12;
            notes.push('Pet-friendly status is not reported by the listing source.');
          }

          const matchedPreferences = preferences.filter((preference) =>
            item.amenities.includes(preference),
          );
          const missingPreferences = item.amenities.length
            ? preferences.filter((preference) => !item.amenities.includes(preference))
            : [];
          scoreAdjustment += matchedPreferences.length * 3;
          scoreAdjustment -= missingPreferences.length * 4;
          if (preferences.length > 0) {
            notes.push(
              `Matches ${matchedPreferences.length} of ${preferences.length} selected preferences.`,
            );
          } else if (preferences.length > 0) {
            notes.push('Amenity details are not reported; no preference penalty was applied.');
          }

          return {
            ...item,
            estimatedMonthlyCost,
            estimatedAdditionalExpenses: Object.values(monthlyEstimates)
              .reduce((total, amount) => total + amount, 0),
            estimatedExpenses: monthlyEstimates,
            missingPreferences,
            finalScore: Math.max(40, Math.min(100, (item.score ?? 70) + scoreAdjustment)),
            matchedPreferences,
            dynamicNotes: notes.join(' '),
          };
        })
        .sort((first, second) => second.finalScore - first.finalScore);

      setShortlist(scored);
      setAgentState('COMPLETED');
      addLog(4, 'Search Finished', `${scored.length} provider listing(s) returned for "${targetLocation}".`);
      setActiveTab('shortlist');
    } catch (error) {
      console.error('The apartment search demo could not complete.', error);
      setAgentState('ERROR');
      setErrorMessage('The demo could not complete. Please try running the agent again.');
      addLog(0, 'Agent Error', error instanceof Error ? error.message : String(error));
    }
  };

  const addPreference = () => {
    if (!preferenceToAdd || preferences.includes(preferenceToAdd)) {
      return;
    }
    setPreferences((previous) => [...previous, preferenceToAdd]);
    setPreferenceToAdd('');
  };

  const removePreference = (preferenceToRemove) => {
    setPreferences((previous) => previous.filter((item) => item !== preferenceToRemove));
  };

  const togglePreference = (preference) => {
    setPreferences((previous) => (
      previous.includes(preference)
        ? previous.filter((item) => item !== preference)
        : [...previous, preference]
    ));
  };

  const sendChatMessage = (message = chatInput) => {
    const question = message.trim();
    if (!question) {
      return;
    }

    const query = question.toLowerCase();
    const asksFinancialAnalysis = /afford|true cost|overall cost|move[- ]?in|before moving|prepare.*money|how much.*moving|expenses? might|overlook|cost higher|monthly cost/.test(query);
    const context = {
      budget,
      commuteMax,
      minimumBeds,
      pets,
      preferences,
      shortlist,
      withinBudgetOnly,
      location,
      ...(asksFinancialAnalysis && calculatorSummary ? { financialSummary: calculatorSummary } : {}),
    };
    let reply;
    let action;
    const requestedBudget = query.match(
      /\b(?:budget|monthly rent|spend|pay)\b.{0,24}?\$?\s*(\d[\d,]*)/i,
    );
    const requestedCommute = query.match(
      /\b(?:commute|travel)(?:\s+time|\s+limit)?\s*(?:to|of|at|under|up to|around)?\s*(\d{1,2})\s*(?:minutes?|mins?)?\b/i,
    );
    const requestedPreference = PREFERENCE_OPTIONS.find((preference) =>
      query.includes(preference.toLowerCase()),
    );
    const asksToAddPreference =
      /\b(add|want|need|include|prefer|must have|looking for)\b/.test(query);
    const asksToSetBudget =
      /\b(set|change|update|make|increase|decrease|lower|raise)\b/.test(query) &&
      /\b(budget|monthly|rent|spend|pay)\b/.test(query);
    const asksToSetCommute =
      /\b(set|change|update|make|increase|decrease|lower|raise)\b/.test(query) &&
      /\b(commute|travel)\b/.test(query);
    const asksForShortlist = /\b(show|open|go to|take me to|view)\b.*\b(shortlist|results|matches)\b/.test(query);
    const asksToRunSearch = /\b(run|start|begin)\b.*\b(search|agent)\b/.test(query);
    const turnsOffPets = /\b(no|not|without|don't|do not|turn off|disable)\b.{0,25}\b(pet|pets|dog|cat|animal)\b/.test(query);
    const turnsOnPets = /\b(pet|pets|dog|cat|animal)\b.{0,25}\b(yes|friendly|allow|required|need|include|on)\b/.test(query);

    if (requestedBudget && asksToSetBudget) {
      const newBudget = Number(requestedBudget[1].replaceAll(',', ''));
      if (newBudget >= 1000 && newBudget <= 5000) {
        updateSearchBudget(newBudget);
        reply = `Done! I’ve set your monthly budget to $${newBudget.toLocaleString()}. Want me to rerun the sample search with that limit?`;
      } else {
        reply = 'The budget slider currently supports $1,000–$5,000 per month. Choose a value in that range and I’ll update it for you.';
      }
    } else if (requestedCommute && asksToSetCommute) {
      const newCommute = Number(requestedCommute[1]);
      if (newCommute >= 5 && newCommute <= 60) {
        setCommuteMax(newCommute);
        reply = `Got it—your maximum commute is now ${newCommute} minutes. Run the sample search again to rerank the options using this limit.`;
      } else {
        reply = 'The commute setting can be between 5 and 60 minutes. Tell me a number in that range and I’ll update it.';
      }
    } else if (turnsOffPets) {
      setPets(false);
      reply = 'Done—I’ve removed the pet-friendly requirement. You can turn it back on whenever you like.';
    } else if (turnsOnPets) {
      setPets(true);
      reply = 'Absolutely—I’ve turned on the pet-friendly preference. Remember to verify real properties’ pet rules directly.';
    } else if (requestedPreference && asksToAddPreference) {
      if (preferences.includes(requestedPreference)) {
        reply = `${requestedPreference} is already on your must-have list. Want to add or change anything else?`;
      } else {
        setPreferences((previous) => [...previous, requestedPreference]);
        reply = `Added ${requestedPreference} as a preference. I’ll use it when ranking listings the next time you search.`;
      }
    } else if (asksToSetBudget && !requestedBudget) {
      reply = 'Sure—what monthly budget would you like? For example, “Set my budget to $2,200.”';
    } else if (asksToSetCommute && !requestedCommute) {
      reply = 'What commute limit would you prefer? The setting can be 5–60 minutes.';
    } else if (/\b(what|which|show|tell me).*\b(criteria|search|looking for)\b/.test(query)) {
      reply = getAssistantReply('my criteria', context);
      action = { label: 'Go to search', type: 'criteria' };
    } else if (asksForShortlist) {
      setActiveTab('shortlist');
      reply = context.shortlist.length
        ? 'Here’s your sample shortlist. I can also compare the options or explain why one ranked higher.'
        : 'Your shortlist is empty so far. Run the sample search first and I’ll help you compare the results.';
      action = { label: context.shortlist.length ? 'View shortlist' : 'Go to search', type: context.shortlist.length ? 'shortlist' : 'criteria' };
    } else if (asksToRunSearch) {
      reply = 'On it—I’m preparing live external rental source links for your search. Availability and listing details still need to be verified on each source.';
      action = { label: 'Run sample search', type: 'run-search' };
    } else {
      reply = getAssistantReply(question, context);
    }

    setChatMessages((previous) => [
      ...previous,
      { id: `${Date.now()}-user`, role: 'user', text: question },
      {
        id: `${Date.now()}-assistant`,
        role: 'assistant',
        text: reply,
        action,
        suggestions: ['Review my filters', 'Compare my matches', 'What should I do next?'],
      },
    ]);
    setChatInput('');
  };

  const runChatAction = (action) => {
    if (action === 'criteria') {
      setActiveTab('dashboard');
    } else if (action === 'shortlist') {
      setActiveTab('shortlist');
    } else if (action === 'run-search') {
      void runAgent();
    }
  };

  const availablePreferences = PREFERENCE_OPTIONS.filter(
    (preference) => !preferences.includes(preference),
  );
  const visibleShortlist = withinBudgetOnly
    ? listingsWithEstimates.filter((item) => item.price <= budget)
    : listingsWithEstimates;
  const latestAssistantMessage = [...chatMessages]
    .reverse()
    .find((message) => message.role === 'assistant');
  const activeMoreFilterCount = preferences.length + (pets ? 1 : 0) + (withinBudgetOnly ? 1 : 0);

  const renderFilterPanel = (filter, prefix) => {
    if (filter === 'price') {
      return (
        <div className="price-range-fields">
          <label htmlFor={`${prefix}-minimum-price`}>
            Minimum
            <span className="currency-input">
              <span aria-hidden="true">$</span>
              <input
                id={`${prefix}-minimum-price`}
                type="number"
                min="0"
                max={budget}
                step="50"
                value={minimumPrice}
                onChange={(event) => {
                  setMinimumPrice(Math.min(budget, Math.max(0, Number(event.target.value) || 0)));
                  setTotalHousingBudgetContext(null);
                }}
              />
            </span>
          </label>
          <label htmlFor={`${prefix}-maximum-price`}>
            Maximum
            <span className="currency-input">
              <span aria-hidden="true">$</span>
              <input
                id={`${prefix}-maximum-price`}
                type="number"
                min={minimumPrice}
                step="50"
                value={budget}
                onChange={(event) => updateSearchBudget(Math.max(minimumPrice, Number(event.target.value) || 0))}
              />
            </span>
          </label>
        </div>
      );
    }

    if (filter === 'beds') {
      return (
        <div className="bed-bath-fields">
          <fieldset className="choice-group">
            <legend>Bedrooms</legend>
            <div className="choice-buttons">
              {[0, 1, 2, 3].map((beds) => (
                <button
                  className={minimumBeds === beds ? 'is-selected' : ''}
                  key={beds}
                  onClick={() => setMinimumBeds(beds)}
                  type="button"
                  aria-pressed={minimumBeds === beds}
                >
                  {beds === 0 ? 'Any' : `${beds}+`}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="choice-group">
            <legend>Bathrooms</legend>
            <div className="choice-buttons">
              {[0, 1, 2, 3].map((baths) => (
                <button
                  className={minimumBaths === baths ? 'is-selected' : ''}
                  key={baths}
                  onClick={() => setMinimumBaths(baths)}
                  type="button"
                  aria-pressed={minimumBaths === baths}
                >
                  {baths === 0 ? 'Any' : `${baths}+`}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
      );
    }

    if (filter === 'commute') {
      return (
        <div className="commute-filter">
          <label htmlFor={`${prefix}-commute`}>
            Maximum commute <strong>{commuteMax} minutes</strong>
          </label>
          <input
            id={`${prefix}-commute`}
            className="range-input"
            type="range"
            min="5"
            max="60"
            step="5"
            value={commuteMax}
            onChange={(event) => setCommuteMax(Number(event.target.value))}
          />
          <div className="range-limits"><span>5 min</span><span>60 min</span></div>
          <p>Commute time is a preference; the listing source may not report estimates.</p>
        </div>
      );
    }

    return (
      <label className="type-filter" htmlFor={`${prefix}-apartment-type`}>
        Apartment type
        <select
          id={`${prefix}-apartment-type`}
          value={apartmentType}
          onChange={(event) => setApartmentType(event.target.value)}
        >
          <option>Any</option>
          <option>Apartment</option>
          <option>Condo</option>
          <option>Townhouse</option>
          <option>House</option>
        </select>
      </label>
    );
  };

  const selectedFilters = [
    ...(location.trim() ? [{
      label: location.trim(),
      remove: () => setLocation(''),
      key: 'location',
    }] : []),
    ...(minimumPrice > 0 || budget < 5000 ? [{
      label: totalHousingBudgetContext
        ? `Total ${formatFinancialMoney(totalHousingBudgetContext.totalBudget)} · rent ≤ ${formatFinancialMoney(budget)}`
        : `$${minimumPrice.toLocaleString()}–$${budget.toLocaleString()}`,
      remove: () => {
        setMinimumPrice(0);
        updateSearchBudget(5000);
      },
      key: 'price',
    }] : []),
    ...(minimumBeds > 0 ? [{
      label: `${minimumBeds}+ ${minimumBeds === 1 ? 'bed' : 'beds'}`,
      remove: () => setMinimumBeds(0),
      key: 'beds',
    }] : []),
    ...(minimumBaths > 0 ? [{
      label: `${minimumBaths}+ ${minimumBaths === 1 ? 'bath' : 'baths'}`,
      remove: () => setMinimumBaths(0),
      key: 'baths',
    }] : []),
    ...(commuteMax < 60 ? [{
      label: `Up to ${commuteMax} min commute`,
      remove: () => setCommuteMax(60),
      key: 'commute',
    }] : []),
    ...(apartmentType !== 'Any' ? [{
      label: apartmentType,
      remove: () => setApartmentType('Any'),
      key: 'type',
    }] : []),
    ...(pets ? [{
      label: 'Pet friendly',
      remove: () => setPets(false),
      key: 'pets',
    }] : []),
    ...preferences.map((preference) => ({
      label: preference,
      remove: () => removePreference(preference),
      key: preference,
    })),
    ...(withinBudgetOnly ? [{
      label: 'Within budget only',
      remove: () => setWithinBudgetOnly(false),
      key: 'within-budget',
    }] : []),
  ];

  return (
    <main className="app-shell">
      <div className="app-container">
        <header className="topbar">
          <a className="brand" href="#criteria" onClick={() => setActiveTab('dashboard')}>
            <span className="brand-mark" aria-hidden="true">⌂</span>
            <span className="brand-copy">
              <span className="brand-name">Apartment Hunter</span>
              <span className="brand-caption">Your apartment search, thoughtfully organized</span>
            </span>
          </a>
          <nav className="tab-nav" aria-label="Main navigation">
            <button
              className={`tab-button ${activeTab === 'dashboard' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('dashboard')}
              type="button"
            >
              Search
            </button>
            <button
              className={`tab-button ${activeTab === 'console' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('console')}
              type="button"
            >
              Reasoning Trace <span className="tab-count">{logs.length}</span>
            </button>
            <button
              className={`tab-button ${activeTab === 'shortlist' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('shortlist')}
              type="button"
            >
              Shortlist <span className="tab-count">{visibleShortlist.length}</span>
            </button>
          </nav>
        </header>

        <section className="search-toolbar" id="criteria" aria-label="Apartment search">
          <form
            className="location-search"
            onSubmit={(event) => {
              event.preventDefault();
              setMobileFiltersOpen(false);
              void runAgent();
            }}
          >
            <label className="sr-only" htmlFor="target-location">Location</label>
            <span className="location-search-icon" aria-hidden="true">⌕</span>
            <input
              id="target-location"
              type="text"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              placeholder="City, neighborhood, address, or ZIP"
            />
            <button type="submit" disabled={agentState === 'RUNNING'}>
              {agentState === 'RUNNING' ? 'Searching…' : 'Search'}
            </button>
          </form>

          <div className="filter-toolbar-row">
            {[
              { key: 'price', label: totalHousingBudgetContext
                ? `Total budget · max rent $${budget.toLocaleString()}`
                : `Price · $${minimumPrice.toLocaleString()}–$${budget.toLocaleString()}` },
              { key: 'beds', label: `Beds & baths · ${minimumBeds ? `${minimumBeds}+ bd` : 'Any beds'}${minimumBaths ? ` · ${minimumBaths}+ ba` : ''}` },
              { key: 'commute', label: `Commute · ${commuteMax} min` },
              { key: 'type', label: apartmentType === 'Any' ? 'Apartment type' : apartmentType },
            ].map((filter) => (
              <button
                className={`filter-trigger ${openFilter === filter.key ? 'is-open' : ''}`}
                key={filter.key}
                type="button"
                aria-expanded={openFilter === filter.key}
                onClick={() => setOpenFilter((current) => current === filter.key ? '' : filter.key)}
              >
                {filter.label}<span aria-hidden="true">⌄</span>
              </button>
            ))}
            <button
              className="filter-trigger more-filter-trigger"
              type="button"
              onClick={() => {
                setOpenFilter('');
                setMoreFiltersOpen(true);
              }}
            >
              More filters{activeMoreFilterCount > 0 && <span className="filter-count">{activeMoreFilterCount}</span>}
              <span aria-hidden="true">⌄</span>
            </button>
            <button className="mobile-filter-trigger" type="button" onClick={() => setMobileFiltersOpen(true)}>
              Filters{activeMoreFilterCount > 0 && <span className="filter-count">{activeMoreFilterCount}</span>} <span aria-hidden="true">☷</span>
            </button>
          </div>

          {selectedFilters.length > 0 && (
            <div className="selected-filter-chips" aria-label="Selected filters">
              {selectedFilters.map((filter) => (
                <button
                  className="filter-chip"
                  key={filter.key}
                  type="button"
                  onClick={filter.remove}
                  aria-label={`Remove ${filter.label} filter`}
                >
                  {filter.label}<span aria-hidden="true">×</span>
                </button>
              ))}
              <button
                className="clear-filters-button"
                type="button"
                onClick={() => {
                  setLocation('');
                  setMinimumPrice(0);
                  updateSearchBudget(5000);
                  setMinimumBeds(0);
                  setMinimumBaths(0);
                  setCommuteMax(60);
                  setApartmentType('Any');
                  setPets(false);
                  setPreferences([]);
                  setWithinBudgetOnly(false);
                }}
              >
                Clear all
              </button>
            </div>
          )}

          {totalHousingBudgetContext && (
            <p className="tc-search-budget-note">
              Max advertised rent reflects a {formatFinancialMoney(totalHousingBudgetContext.totalBudget)} total monthly target and {formatFinancialMoney(totalHousingBudgetContext.estimatedAdditional)} in entered non-rent costs.
            </p>
          )}

          {openFilter && (
            <div className={`filter-popover filter-popover-${openFilter}`} role="dialog" aria-label={`${openFilter} filters`}>
              {renderFilterPanel(openFilter, `popover-${openFilter}`)}
              <button className="popover-done-button" type="button" onClick={() => setOpenFilter('')}>Done</button>
            </div>
          )}
        </section>

        {activeTab === 'dashboard' && (
          <section className="search-welcome">
            <div>
              <p className="eyebrow">Apartment Hunter</p>
              <h1>Find a place to call home.</h1>
              <p>Search available rentals, compare your priorities, and see why each match ranks.</p>
            </div>
            <span className="demo-label"><span className="demo-dot" /> Rental data · verify availability</span>
          </section>
        )}

        {false && activeTab === 'dashboard' && (
          <section className="dashboard-grid" id="criteria">
            <div className="card criteria-card">
              <div className="section-heading">
                <span className="section-icon blue-icon" aria-hidden="true">⌕</span>
                <div>
                  <h2>Search criteria</h2>
                  <p>Tell us what matters in your next home.</p>
                </div>
              </div>

              <div className="form-field location-field">
                <label htmlFor="target-location">Target address or location</label>
                <div className="input-with-icon">
                  <span aria-hidden="true">⌖</span>
                  <input
                    id="target-location"
                    type="text"
                    value={location}
                    onChange={(event) => setLocation(event.target.value)}
                    placeholder="e.g. 1000 Morris Avenue, Union, NJ"
                  />
                </div>
                <span className="field-hint">A landmark, street address, or neighborhood works.</span>
              </div>

              <div className="slider-field">
                <div className="slider-label-row">
                  <label htmlFor="monthly-budget">Monthly budget <span className="criterion-kind">Must-have limit</span></label>
                  <output htmlFor="monthly-budget" className="range-value">
                    ${budget.toLocaleString()} <span>/ month</span>
                  </output>
                </div>
                <input
                  id="monthly-budget"
                  className="range-input"
                  type="range"
                  min="1000"
                  max="5000"
                  step="100"
                  value={budget}
                  onChange={(event) => updateSearchBudget(Number(event.target.value))}
                />
                <div className="range-limits"><span>$1,000</span><span>$5,000+</span></div>
              </div>

              <div className="slider-field">
                <div className="slider-label-row">
                  <label htmlFor="minimum-beds">Minimum bedrooms <span className="criterion-kind">Must-have</span></label>
                  <output htmlFor="minimum-beds" className="range-value">
                    {minimumBeds}+ <span>bedrooms</span>
                  </output>
                </div>
                <input
                  id="minimum-beds"
                  className="range-input"
                  type="range"
                  min="1"
                  max="3"
                  step="1"
                  value={minimumBeds}
                  onChange={(event) => setMinimumBeds(Number(event.target.value))}
                />
                <div className="range-limits"><span>1 bed</span><span>3+ beds</span></div>
              </div>

              <label className="budget-filter" htmlFor="within-budget-only">
                <input
                  id="within-budget-only"
                  type="checkbox"
                  checked={withinBudgetOnly}
                  onChange={(event) => setWithinBudgetOnly(event.target.checked)}
                />
                <span className="budget-checkmark" aria-hidden="true">✓</span>
                <span className="budget-filter-copy">
                  <strong>Only show advertised rent within my rent limit</strong>
                  <small>Hide rents above ${budget.toLocaleString()} per month; see estimates for remaining budget</small>
                </span>
              </label>

              <div className="slider-field">
                <div className="slider-label-row">
                  <label htmlFor="commute-time">Maximum commute <span className="criterion-kind preference-kind">Preference</span></label>
                  <output htmlFor="commute-time" className="range-value">
                    {commuteMax} <span>minutes</span>
                  </output>
                </div>
                <input
                  id="commute-time"
                  className="range-input"
                  type="range"
                  min="5"
                  max="60"
                  step="5"
                  value={commuteMax}
                  onChange={(event) => setCommuteMax(Number(event.target.value))}
                />
                <div className="range-limits"><span>5 min</span><span>60 min</span></div>
              </div>

              <label className="pet-toggle" htmlFor="pet-friendly">
                <span className="pet-toggle-copy">
                  <span className="pet-icon" aria-hidden="true">♡</span>
                  <span>
                    <strong>Pet-friendly home</strong>
                    <small>Preferred amenity · not treated as a hard requirement</small>
                  </span>
                </span>
                <input
                  id="pet-friendly"
                  type="checkbox"
                  checked={pets}
                  onChange={(event) => setPets(event.target.checked)}
                />
                <span className="toggle-track" aria-hidden="true" />
              </label>

              <div className="form-field preference-field">
                <label htmlFor="preference-select">Nice-to-have amenities</label>
                <p className="field-description">Add preferences to improve a match, not eliminate it.</p>
                <div className="preference-controls">
                  <select
                    id="preference-select"
                    value={preferenceToAdd}
                    onChange={(event) => setPreferenceToAdd(event.target.value)}
                  >
                    <option value="">Choose a preference...</option>
                    {availablePreferences.map((preference) => (
                      <option key={preference} value={preference}>{preference}</option>
                    ))}
                  </select>
                  <button
                    className="button button-secondary add-button"
                    type="button"
                    onClick={addPreference}
                    disabled={!preferenceToAdd}
                  >
                    <span aria-hidden="true">＋</span> Add preference
                  </button>
                </div>
                {preferences.length > 0 ? (
                  <ul className="preference-list">
                    {preferences.map((preference) => (
                      <li key={preference}>
                        <span className="checkmark" aria-hidden="true">✓</span>
                        <span>{preference}</span>
                        <button
                          className="remove-preference"
                          type="button"
                          onClick={() => removePreference(preference)}
                          aria-label={`Remove ${preference}`}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="empty-preferences">No extra preferences added yet.</p>
                )}
              </div>

              {errorMessage && <p className="error-message" role="alert">{errorMessage}</p>}

              <button
                className="button button-primary run-button"
                onClick={runAgent}
                disabled={agentState === 'RUNNING'}
                type="button"
              >
                {agentState === 'RUNNING' ? (
                  <><span className="button-spinner" /> Finding your matches...</>
                ) : (
                  <>Run search <span aria-hidden="true">→</span></>
                )}
              </button>
              <p className="button-footnote">Results come from public feeds and must be verified on the source.</p>
            </div>

            <aside className="dashboard-aside">
              <div className="card summary-card">
                <div className="section-heading compact-heading">
                  <span className="section-icon teal-icon" aria-hidden="true">✓</span>
                  <div>
                    <h2>Your search at a glance</h2>
                    <p>Criteria are updated as you make changes.</p>
                  </div>
                </div>
                <dl className="criteria-summary">
                  <div>
                    <dt>Looking near</dt>
                    <dd>{location.trim() || 'Add a location'}</dd>
                  </div>
                  <div className="summary-pair">
                    <div><dt>Monthly budget</dt><dd>${budget.toLocaleString()}</dd></div>
                    <div><dt>Commute</dt><dd>Up to {commuteMax} min</dd></div>
                  </div>
                  <div>
                    <dt>Bedrooms</dt>
                    <dd>Minimum {minimumBeds} {minimumBeds === 1 ? 'bedroom' : 'bedrooms'}</dd>
                  </div>
                  <div>
                    <dt>Budget matching</dt>
                    <dd>{withinBudgetOnly ? 'Showing within-budget options only' : 'Over-budget options are still shown'}</dd>
                  </div>
                  <div>
                    <dt>Pets</dt>
                    <dd>{pets ? 'Pet-friendly preferred' : 'No pet preference'}</dd>
                  </div>
                  <div>
                    <dt>Preferences</dt>
                    {preferences.length ? (
                      <ul className="summary-preferences">
                        {preferences.map((preference) => <li key={preference}>{preference}</li>)}
                      </ul>
                    ) : <dd>No additional preferences</dd>}
                  </div>
                </dl>
              </div>

              <div className="card how-card">
                <p className="eyebrow">Behind the scenes</p>
                <h2>How the agent works</h2>
                <ol className="workflow-list">
                  <li><span>01</span><div><strong>Understand your area</strong><small>Resolve the location and its context.</small></div></li>
                  <li><span>02</span><div><strong>Open real listing sources</strong><small>Create source-specific rental searches.</small></div></li>
                  <li><span>03</span><div><strong>Estimate driving commutes</strong><small>Route available coordinates with OSRM; no live traffic.</small></div></li>
                  <li><span>04</span><div><strong>Rank your matches</strong><small>Weigh rent, commute, and reported preferences.</small></div></li>
                </ol>
              </div>
              <div className="demo-note">
                <span aria-hidden="true">ⓘ</span>
                <p><strong>Source links, not verified listings.</strong> Open the external sites to confirm availability, rent, fees, and details.</p>
              </div>
            </aside>
          </section>
        )}

        {mobileFiltersOpen && (
          <div
            className="mobile-filter-backdrop"
            onClick={(event) => {
              if (event.target === event.currentTarget) setMobileFiltersOpen(false);
            }}
          >
            <aside className="mobile-filter-drawer" role="dialog" aria-modal="true" aria-labelledby="mobile-filters-title">
              <div className="filter-dialog-header">
                <div>
                  <p className="eyebrow">Refine your search</p>
                  <h2 id="mobile-filters-title">Filters</h2>
                </div>
                <button className="dialog-close-button" type="button" onClick={() => setMobileFiltersOpen(false)} aria-label="Close filters">×</button>
              </div>
              <div className="drawer-filter-section">
                <h3>Price range</h3>
                {renderFilterPanel('price', 'drawer')}
              </div>
              <div className="drawer-filter-section">
                <h3>Beds & baths</h3>
                {renderFilterPanel('beds', 'drawer')}
              </div>
              <div className="drawer-filter-section">
                <h3>Maximum commute</h3>
                {renderFilterPanel('commute', 'drawer')}
              </div>
              <div className="drawer-filter-section">
                <h3>Apartment type</h3>
                {renderFilterPanel('type', 'drawer')}
              </div>
              <button
                className="drawer-more-filters"
                type="button"
                onClick={() => {
                  setMobileFiltersOpen(false);
                  setMoreFiltersOpen(true);
                }}
              >
                More filters <span aria-hidden="true">→</span>
              </button>
              <div className="filter-dialog-footer">
                <button
                  type="button"
                  className="clear-filters-button"
                  onClick={() => {
                    setMinimumPrice(0);
                    updateSearchBudget(5000);
                    setMinimumBeds(0);
                    setMinimumBaths(0);
                    setCommuteMax(60);
                    setApartmentType('Any');
                    setPets(false);
                    setPreferences([]);
                    setWithinBudgetOnly(false);
                  }}
                >
                  Reset filters
                </button>
                <button className="button button-primary" type="button" onClick={() => {
                  setMobileFiltersOpen(false);
                  void runAgent();
                }}>
                  Show matches
                </button>
              </div>
            </aside>
          </div>
        )}

        {moreFiltersOpen && (
          <div
            className="filter-modal-backdrop"
            onClick={(event) => {
              if (event.target === event.currentTarget) setMoreFiltersOpen(false);
            }}
          >
            <section className="more-filters-modal" role="dialog" aria-modal="true" aria-labelledby="more-filters-title">
              <div className="filter-dialog-header">
                <div>
                  <p className="eyebrow">Make it yours</p>
                  <h2 id="more-filters-title">More filters</h2>
                </div>
                <button className="dialog-close-button" type="button" onClick={() => setMoreFiltersOpen(false)} aria-label="Close more filters">×</button>
              </div>
              <div className="more-filters-body">
                <fieldset className="extra-filter-group">
                  <legend>Pet preferences</legend>
                  <label className="filter-checkbox-row">
                    <input type="checkbox" checked={pets} onChange={(event) => setPets(event.target.checked)} />
                    <span><strong>Pet-friendly homes</strong><small>Preferred, not a hard requirement</small></span>
                  </label>
                </fieldset>
                <fieldset className="extra-filter-group">
                  <legend>Parking, laundry & amenities</legend>
                  <div className="amenity-option-grid">
                    {PREFERENCE_OPTIONS.map((preference) => (
                      <label className="filter-checkbox-row amenity-option" key={preference}>
                        <input
                          type="checkbox"
                          checked={preferences.includes(preference)}
                          onChange={() => togglePreference(preference)}
                        />
                        <span>{preference}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <fieldset className="extra-filter-group dealbreaker-group">
                  <legend>Dealbreakers</legend>
                  <label className="filter-checkbox-row">
                    <input type="checkbox" checked={withinBudgetOnly} onChange={(event) => setWithinBudgetOnly(event.target.checked)} />
                    <span><strong>Only show homes at or below my maximum rent</strong><small>Hide listings over ${budget.toLocaleString()} per month</small></span>
                  </label>
                </fieldset>
              </div>
              <div className="filter-dialog-footer">
                <button className="clear-filters-button" type="button" onClick={() => {
                  setPets(false);
                  setPreferences([]);
                  setWithinBudgetOnly(false);
                }}>
                  Clear more filters
                </button>
                <button className="button button-primary" type="button" onClick={() => {
                  setMoreFiltersOpen(false);
                  void runAgent();
                }}>Show matches</button>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'console' && (
          <section className="card content-card">
            <div className="content-heading">
              <div>
                <p className="eyebrow">Agent activity</p>
                <h2>Reasoning trace</h2>
                <p className="section-subtitle">Follow each step of the educational agent workflow.</p>
              </div>
              <span className={`status-pill status-${agentState.toLowerCase()}`}>
                <span className="status-dot" /> {agentState}
              </span>
            </div>
            {logs.length ? (
              <div className="trace-list">
                {logs.map((log) => (
                  <article className="trace-item" key={log.id}>
                    <div className="trace-step">{log.step || '!'}</div>
                    <div className="trace-content">
                      <div className="trace-title-row">
                        <h3>{log.title}</h3>
                        <time>{log.time}</time>
                      </div>
                      <pre>{typeof log.details === 'object' ? JSON.stringify(log.details, null, 2) : log.details}</pre>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <span className="empty-state-icon" aria-hidden="true">⌁</span>
                <h3>Your agent trace will appear here</h3>
                <p>Run a search to see how the demo processes your criteria step by step.</p>
                <button className="button button-primary" type="button" onClick={() => setActiveTab('dashboard')}>
                  Edit search
                </button>
              </div>
            )}
          </section>
        )}

        {activeTab === 'shortlist' && (
          <section className="card content-card">
            <div className="content-heading shortlist-heading">
              <div>
                <p className="eyebrow">Live provider search</p>
                <h2>Rental listings</h2>
                <p className="section-subtitle">
                  Listings near <strong>{location.trim() || 'your target area'}</strong>
                </p>
              </div>
              <button
                className="button button-secondary"
                type="button"
                onClick={() => setActiveTab('dashboard')}
              >
                Edit search
              </button>
            </div>
            <div className="shortlist-disclaimer">
              <strong>{listingProvider === 'RentCast' ? 'RentCast data.' : 'External listing searches.'}</strong>{' '}
              {listingDisclaimer || 'Searches from listing providers can be stale. Confirm availability, rent, fees, and details with the property contact.'}
            </div>
            {listingProvider === 'RentCast' && (
              <p className="ranking-note">
                Ranking: starts at 70, adds up to 15 points for rent headroom, 10 for meeting the bedroom minimum, and up to 10 for shorter drives; exceeding your commute limit subtracts 15. Unknown commute details do not change the score.
              </p>
            )}
            {listingProvider === 'RentCast' && (
              <p className="routing-note">
                OSRM driving estimates are approximate and do not account for live traffic.
                {commuteStatus === 'provider_unavailable' && ' The routing service is temporarily unavailable; no commute values were estimated.'}
                {imageryStatus === 'not_configured' && ' Add an optional free Mapillary developer token to enable nearby street-level imagery.'}
              </p>
            )}
            {listingErrorMessage && <p className="error-message" role="alert">{listingErrorMessage}</p>}
            {visibleShortlist.length > 1 &&
              visibleShortlist.some((item) => item.commuteTimeMin != null && item.commuteTimeMin <= commuteMax) &&
              visibleShortlist.some((item) => item.commuteTimeMin != null && item.commuteTimeMin > commuteMax) && (
              <div className="tradeoff-panel">
                <div className="tradeoff-copy">
                  <span className="tradeoff-icon" aria-hidden="true">↔</span>
                  <div>
                    <strong>Tradeoff detected</strong>
                    <p>Some returned listings meet your commute preference and others exceed it. Choose how you want to balance rent and travel time.</p>
                  </div>
                </div>
                <div className="tradeoff-actions">
                  <button type="button" onClick={() => setWithinBudgetOnly(true)}>Keep budget as a must-have</button>
                  <button type="button" onClick={() => updateSearchBudget((current) => Math.min(5000, current + 500))}>Relax budget by $500</button>
                  <button type="button" onClick={() => setCommuteMax((current) => Math.max(5, current - 5))}>Prioritize shorter commute</button>
                </div>
              </div>
            )}
            <label className="budget-filter shortlist-budget-filter" htmlFor="within-budget-only-shortlist">
              <input
                id="within-budget-only-shortlist"
                type="checkbox"
                checked={withinBudgetOnly}
                onChange={(event) => setWithinBudgetOnly(event.target.checked)}
              />
              <span className="budget-checkmark" aria-hidden="true">✓</span>
              <span className="budget-filter-copy">
                <strong>Only show advertised rent within my rent limit</strong>
                <small>Monthly rent limit: ${budget.toLocaleString()}</small>
              </span>
              <span className="budget-result-count">
                {visibleShortlist.length} of {shortlist.length} shown
              </span>
            </label>
            {listingSources.length > 0 && visibleShortlist.length === 0 && (
              <div className="real-source-panel">
                <div>
                  <p className="eyebrow">Real listings</p>
                  <h3>Connect a listing API to show matches here</h3>
                  <p>No API key is configured. Add a server-side <code>RENTCAST_API_KEY</code> to display actual rental records here; the free plan includes 50 API requests per month. See README for setup.</p>
                </div>
                <div className="real-source-links">
                  {listingSources.map((source) => (
                    <a key={source.label} href={source.url} target="_blank" rel="noreferrer">
                      {source.label} <span aria-hidden="true">↗</span>
                    </a>
                  ))}
                </div>
              </div>
            )}
            {visibleShortlist.length ? (
              <>
              <section className="monthly-estimate-panel" aria-labelledby="monthly-estimates-title">
                <div>
                  <p className="eyebrow">Editable defaults</p>
                  <h3 id="monthly-estimates-title">Estimated monthly expenses</h3>
                  <p>These are planning estimates, not verified property fees. Adjust them for your expected bills; changes are saved in this browser and copied into True Cost.</p>
                </div>
                <div className="monthly-estimate-inputs">
                  {Object.entries(MONTHLY_ESTIMATE_LABELS).map(([key, label]) => (
                    <label key={key} htmlFor={`monthly-estimate-${key}`}>
                      <span>{label}</span>
                      <span className="monthly-estimate-field">
                        <span aria-hidden="true">$</span>
                        <input
                          id={`monthly-estimate-${key}`}
                          type="number"
                          min="0"
                          max="1000"
                          step="5"
                          value={monthlyEstimates[key]}
                          onChange={(event) => updateMonthlyEstimate(key, event.target.value)}
                        />
                        <span>/mo</span>
                      </span>
                    </label>
                  ))}
                </div>
              </section>
              <ApartmentMap listings={visibleShortlist} destination={destination} />
              <div className="listing-grid">
                {visibleShortlist.map((item, index) => (
                  <article className="listing-card" key={item.id}>
                    <ListingArtwork item={item} index={index} />
                    <div className="listing-body">
                      <label className="compare-toggle">
                        <input
                          type="checkbox"
                          checked={comparisonIds.includes(item.id)}
                          onChange={(event) => {
                            setComparisonIds((previous) => {
                              if (event.target.checked) {
                                return previous.length < 3 ? [...previous, item.id] : previous;
                              }
                              return previous.filter((id) => id !== item.id);
                            });
                          }}
                        />
                        Compare
                      </label>
                      <div className="listing-title-row">
                        <h3>{item.title}</h3>
                        <span className="listing-price">${item.price.toLocaleString()}<small>/mo</small></span>
                      </div>
                      <p className="listing-address"><span aria-hidden="true">⌖</span> {item.address}</p>
                      <p className="listing-description">{item.description}</p>
                      <div className="listing-stats">
                        <span>{item.beds == null ? 'Beds not reported' : `${item.beds} ${item.beds === 1 ? 'bed' : 'beds'}`}</span>
                        <span>{item.baths == null ? 'Baths not reported' : `${item.baths} ${item.baths === 1 ? 'bath' : 'baths'}`}</span>
                        <span>{item.sqft == null ? 'Sqft not reported' : `${item.sqft.toLocaleString()} sqft`}</span>
                        <span>{item.commuteTimeMin == null ? 'Drive time unavailable' : `${item.commuteTimeMin} min · ${item.drivingDistanceMiles} mi drive`}</span>
                      </div>
                      <div className="cost-breakdown">
                        <span>Estimated monthly housing total</span>
                        <strong>${item.estimatedMonthlyCost.toLocaleString()} / mo</strong>
                        <small>
                          Rent ${item.price.toLocaleString()} + editable estimates ${item.estimatedAdditionalExpenses.toLocaleString()}
                          {item.knownPropertyCosts > 0 ? ` + listing-reported costs ${item.knownPropertyCosts.toLocaleString()}` : ''}
                          {' · verify all costs'}
                        </small>
                        <span className={`estimated-budget-remaining ${item.remainingBudget >= 0 ? 'is-positive' : 'is-negative'}`}>
                          {item.remainingBudget >= 0
                            ? `$${item.remainingBudget.toLocaleString()} remaining from your monthly budget`
                            : `$${Math.abs(item.remainingBudget).toLocaleString()} over your monthly budget`}
                        </span>
                      </div>
                      <div className="listing-directions">
                        <span>Other travel modes</span>
                        {item.googleTransitUrl && <a href={item.googleTransitUrl} target="_blank" rel="noreferrer">Transit directions ↗</a>}
                        {item.googleWalkingUrl && <a href={item.googleWalkingUrl} target="_blank" rel="noreferrer">Walking directions ↗</a>}
                      </div>
                      <div className="listing-cost-actions">
                        <button className="listing-cost-primary" type="button" onClick={() => openCalculatorForListing(item)}>
                          Calculate True Cost
                        </button>
                        <button
                          className={`listing-cost-compare ${costComparisonIds.includes(item.id) ? 'is-selected' : ''}`}
                          type="button"
                          disabled={!costComparisonIds.includes(item.id) && costComparisonIds.length >= 3}
                          onClick={() => toggleCostComparison(item.id)}
                        >
                          {costComparisonIds.includes(item.id) ? 'Added to cost compare' : 'Compare costs'}
                        </button>
                      </div>
                      <div className="listing-reliability">
                        <span className="verification-badge">{item.sourceLabel} · {item.verificationStatus || 'unverified'}</span>
                        <span>Last seen: {item.lastUpdated}</span>
                        {item.daysOnMarket != null && <span>{item.daysOnMarket} days on market</span>}
                        {item.mlsName && <span>{item.mlsName}{item.mlsNumber ? ` #${item.mlsNumber}` : ''}</span>}
                        {item.agentName && <span>Agent: {item.agentName}</span>}
                        {item.agentPhone && <a href={`tel:${item.agentPhone}`}>{item.agentPhone}</a>}
                        {item.sourceUrl && (
                          <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                            Open original listing →
                          </a>
                        )}
                      </div>
                      <p className={`budget-status ${item.price <= budget ? 'is-within-budget' : 'is-over-budget'}`}>
                        <span aria-hidden="true">{item.price <= budget ? '✓' : '!'}</span>
                        {item.price <= budget
                          ? 'Advertised rent is within your rent limit'
                          : `Advertised rent is $${(item.price - budget).toLocaleString()}/mo over your rent limit`}
                      </p>
                      <div className="amenity-list">
                        {item.amenities.slice(0, 4).map((amenity) => (
                          <span className="amenity-chip" key={amenity}>{amenity}</span>
                        ))}
                      </div>
                      {item.matchedPreferences.length > 0 && (
                        <p className="matched-preferences">
                          <span aria-hidden="true">✓</span> Matches: {item.matchedPreferences.join(', ')}
                        </p>
                      )}
                      {item.missingPreferences.length > 0 && (
                        <p className="missing-preferences">
                          <span aria-hidden="true">—</span> Not matched: {item.missingPreferences.join(', ')}
                        </p>
                      )}
                      <div className="criterion-status">
                        <div><span>Budget</span><strong className={item.price <= budget ? 'passes' : 'fails'}>{item.price <= budget ? 'Satisfied' : 'Not met'}</strong></div>
                        <div><span>Bedrooms</span><strong className={item.beds != null && item.beds >= minimumBeds ? 'passes' : item.beds == null ? 'unknown' : 'fails'}>{item.beds == null ? 'Not reported' : item.beds >= minimumBeds ? 'Satisfied' : 'Not met'}</strong></div>
                        <div><span>Max driving commute</span><strong className={item.meetsMaxCommute === true ? 'passes' : item.meetsMaxCommute === false ? 'fails' : 'unknown'}>{item.meetsMaxCommute === true ? 'Satisfied' : item.meetsMaxCommute === false ? 'Not met' : 'Not calculated'}</strong></div>
                      </div>
                      <div className="match-reason">
                        <strong>Why it matched</strong>
                        <p>{item.dynamicNotes}</p>
                      </div>
                      {item.lat != null && item.lon != null && (
                        <p className="sample-location">Coordinates: {item.lat.toFixed(3)}, {item.lon.toFixed(3)}</p>
                      )}
                    </div>
                  </article>
                ))}
              </div>
              {comparisonIds.length >= 2 && (
                <div className="comparison-table-wrap">
                  <div className="comparison-heading">
                    <div><p className="eyebrow">Side-by-side</p><h3>Compare {comparisonIds.length} listings</h3></div>
                    <button type="button" onClick={() => setComparisonIds([])}>Clear</button>
                  </div>
                  <div className="comparison-table-scroll">
                    <table className="comparison-table">
                      <thead><tr><th>Criterion</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <th key={item.id}>{item.title}</th>)}</tr></thead>
                      <tbody>
                        <tr><th>Estimated monthly total</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <td key={item.id}>${item.estimatedMonthlyCost.toLocaleString()}</td>)}</tr>
                        <tr><th>Estimated budget remaining</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <td key={item.id}>{item.remainingBudget >= 0 ? `$${item.remainingBudget.toLocaleString()}` : `-$${Math.abs(item.remainingBudget).toLocaleString()}`}</td>)}</tr>
                        <tr><th>Rent</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <td key={item.id}>${item.price.toLocaleString()}</td>)}</tr>
                        <tr><th>Driving commute</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <td key={item.id}>{item.commuteTimeMin == null ? 'Not calculated' : `${item.commuteTimeMin} min · ${item.drivingDistanceMiles} mi`}</td>)}</tr>
                        <tr><th>Bedrooms</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <td key={item.id}>{item.beds == null ? 'Not reported' : item.beds}</td>)}</tr>
                        <tr><th>Within budget</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <td key={item.id}>{item.price <= budget ? 'Yes' : 'No'}</td>)}</tr>
                        <tr><th>Matched preferences</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <td key={item.id}>{item.matchedPreferences.length} of {preferences.length}</td>)}</tr>
                        <tr><th>Ranking</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <td key={item.id}><strong>{item.finalScore}/100</strong></td>)}</tr>
                        <tr><th>Listing status</th>{visibleShortlist.filter((item) => comparisonIds.includes(item.id)).map((item) => <td key={item.id}>{item.verificationStatus || 'Unverified'}</td>)}</tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              </>
            ) : (
              <div className="empty-state">
                <span className="empty-state-icon" aria-hidden="true">{shortlist.length ? '$' : '⌂'}</span>
                <h3>{shortlist.length ? 'No options within this budget' : listingSources.length ? 'No listings imported yet' : listingProvider === 'RentCast' ? 'No matching rental listings' : 'No listings imported yet'}</h3>
                <p>
                  {shortlist.length
                    ? `None of the imported listings are at or below $${budget.toLocaleString()} per month.`
                    : listingSources.length
                      ? 'Open a live source above to search real rental listings, or configure a provider API to display results in this app.'
                      : listingProvider === 'RentCast'
                        ? 'No provider records matched the current filters. Try a larger budget, a smaller bedroom minimum, or a wider search location.'
                        : 'Configure a rental listings API to display results here, or connect to a source above.'}
                </p>
                <button
                  className="button button-primary"
                  type="button"
                  onClick={() => {
                    if (shortlist.length) {
                      setWithinBudgetOnly(false);
                    } else {
                      setActiveTab('dashboard');
                    }
                  }}
                >
                  {shortlist.length ? 'Show all listings' : 'Edit search'}
                </button>
              </div>
            )}
          </section>
        )}

        <footer className="page-footer">
          <span>Apartment Hunter Agent</span>
          <span>Real listing availability is unverified</span>
        </footer>
      </div>
      <TrueCostCalculator
        open={calculatorOpen}
        onClose={closeCalculator}
        listing={selectedCostListing}
        onClearListing={() => setSelectedCostListingId(null)}
        comparisonListings={costComparisonListings}
        onToggleComparison={toggleCostComparison}
        onApplyBudget={applyHousingBudgetToSearch}
        onSummaryChange={handleCalculatorSummaryChange}
      />
      <div className="tc-floating-dock" role="group" aria-label="Apartment Hunter tools">
        <button
          className="tc-launcher"
          type="button"
          onClick={() => setCalculatorOpen(true)}
          aria-expanded={calculatorOpen}
          aria-label={calculatorOpen ? 'True Cost calculator is open' : 'Open True Cost calculator'}
        >
          <CalculatorIcon />
          <span>True Cost</span>
        </button>
        <aside className="chat-assistant" aria-label="Apartment Hunter assistant">
        {assistantOpen && (
          <section className="chat-panel" aria-label="Chat with Apartment Hunter">
            <header className="chat-header">
              <span className="chat-avatar" aria-hidden="true">✦</span>
              <div className="chat-header-copy">
                <strong>Apartment Hunter Guide</strong>
                <span><i /> Demo assistant</span>
              </div>
              <button
                className="chat-close"
                type="button"
                onClick={() => setAssistantOpen(false)}
                aria-label="Close chat"
              >
                ×
              </button>
            </header>
            <div className="chat-messages" aria-live="polite">
              {chatMessages.map((message) => (
                <div className={`chat-message ${message.role}`} key={message.id}>
                  {message.role === 'assistant' && <span className="message-avatar" aria-hidden="true">✦</span>}
                  <div className="chat-message-content">
                    <p>{message.text}</p>
                    {message.action && (
                      <button
                        className="chat-action"
                        type="button"
                        onClick={() => runChatAction(message.action.type)}
                      >
                        {message.action.label} <span aria-hidden="true">→</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {latestAssistantMessage?.suggestions && (
                <div className="chat-suggestions" aria-label="Suggested questions">
                  {latestAssistantMessage.suggestions.map((suggestion) => (
                    <button
                      type="button"
                      key={suggestion}
                      onClick={() => sendChatMessage(suggestion)}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <form
              className="chat-composer"
              onSubmit={(event) => {
                event.preventDefault();
                sendChatMessage();
              }}
            >
              <input
                aria-label="Your message"
                placeholder="Ask about your apartment search..."
                value={chatInput}
                onChange={(event) => setChatInput(event.target.value)}
              />
              <button type="submit" disabled={!chatInput.trim()} aria-label="Send message">
                ↑
              </button>
            </form>
            <p className="chat-disclaimer">Demo guide · Replies use your current search and sample data.</p>
          </section>
        )}
        <button
          className={`chat-launcher ${assistantOpen ? 'is-open' : ''}`}
          type="button"
          onClick={() => setAssistantOpen((previous) => !previous)}
          aria-expanded={assistantOpen}
          aria-label={assistantOpen ? 'Close Apartment Hunter assistant' : 'Chat with Apartment Hunter assistant'}
        >
          <span aria-hidden="true">{assistantOpen ? '×' : '✦'}</span>
          {!assistantOpen && <span className="launcher-label">Ask Apartment Hunter</span>}
        </button>
        </aside>
      </div>
    </main>
  );
}
