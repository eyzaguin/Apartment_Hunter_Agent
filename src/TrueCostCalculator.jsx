import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './TrueCostCalculator.css';

const STORAGE_KEY = 'apartment-hunter.true-cost.scenarios.v1';
const MAX_INPUT_VALUE = 1000000000;

const MONTHLY_EXPENSE_TEMPLATE = [
  { id: 'electricity', name: 'Electricity', category: 'utilities' },
  { id: 'gas', name: 'Gas and heating', category: 'utilities' },
  { id: 'water', name: 'Water and sewer', category: 'utilities' },
  { id: 'internet', name: 'Internet', category: 'utilities' },
  { id: 'trash', name: 'Trash collection', category: 'utilities' },
  { id: 'parking', name: 'Parking fees', category: 'parking' },
  { id: 'pet-rent', name: 'Monthly pet rent', category: 'pets' },
  { id: 'insurance', name: 'Renters insurance', category: 'insurance' },
  { id: 'amenities', name: 'Building and amenity fees', category: 'other' },
  { id: 'other-monthly', name: 'Other recurring expenses', category: 'other' },
];

const MOVE_IN_TEMPLATE = [
  { id: 'first-rent', name: "First month's rent", refundable: false, enabled: true },
  { id: 'last-rent', name: "Last month's rent", refundable: false, enabled: false },
  { id: 'security-deposit', name: 'Security deposit', refundable: true, refundableEligible: true, enabled: true },
  { id: 'application-fees', name: 'Application fees', refundable: false, enabled: true },
  { id: 'broker-fees', name: 'Broker fees', refundable: false, enabled: true },
  { id: 'admin-fees', name: 'Administrative fees', refundable: false, enabled: true },
  { id: 'pet-deposit', name: 'Pet deposit', refundable: true, refundableEligible: true, enabled: true },
  { id: 'moving-expenses', name: 'Moving expenses', refundable: false, enabled: true },
  { id: 'utility-setup', name: 'Utility setup fees', refundable: false, enabled: true },
  { id: 'furniture', name: 'Furniture and household essentials', refundable: false, enabled: true },
];

const CATEGORIES = [
  { id: 'rent', label: 'Rent', color: '#2563eb' },
  { id: 'utilities', label: 'Utilities & services', color: '#0891b2' },
  { id: 'parking', label: 'Parking', color: '#7c3aed' },
  { id: 'pets', label: 'Pet expenses', color: '#d97706' },
  { id: 'insurance', label: 'Insurance', color: '#059669' },
  { id: 'other', label: 'Other fees', color: '#64748b' },
];

const safeMoney = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, MAX_INPUT_VALUE) : 0;
};

const cleanMoneyInput = (value) => {
  if (value === '') return '';
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0
    ? String(Math.min(parsed, MAX_INPUT_VALUE))
    : '0';
};

const formatMoney = (value, fractionDigits = 0) => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: fractionDigits,
  maximumFractionDigits: fractionDigits,
}).format(Number.isFinite(value) ? value : 0);

const freshMonthlyExpenses = () => MONTHLY_EXPENSE_TEMPLATE.map((expense) => ({
  ...expense,
  value: '',
  includedInRent: false,
  custom: false,
}));

const freshMoveInExpenses = () => MOVE_IN_TEMPLATE.map((expense) => ({
  ...expense,
  value: '',
  custom: false,
}));

const CalculatorIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
    <rect x="4.25" y="2.75" width="15.5" height="18.5" rx="3" stroke="currentColor" strokeWidth="1.7" />
    <rect x="7.5" y="6" width="9" height="3.3" rx="0.8" stroke="currentColor" strokeWidth="1.5" />
    <path d="M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

function useAnimatedNumber(target) {
  const [displayValue, setDisplayValue] = useState(target);
  const previousValue = useRef(target);

  useEffect(() => {
    const startValue = previousValue.current;
    previousValue.current = target;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplayValue(target);
      return undefined;
    }

    let frameId;
    const startTime = performance.now();
    const duration = 360;
    const animate = (now) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - ((1 - progress) ** 3);
      setDisplayValue(startValue + (target - startValue) * eased);
      if (progress < 1) frameId = requestAnimationFrame(animate);
    };
    frameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameId);
  }, [target]);

  return displayValue;
}

function AnimatedMoney({ value, className = '' }) {
  const animatedValue = useAnimatedNumber(value);
  return <span className={className}>{formatMoney(animatedValue)}</span>;
}

function CurrencyInput({ id, label, value, onChange, hint, compact = false }) {
  return (
    <label className={`tc-currency-field ${compact ? 'is-compact' : ''}`} htmlFor={id}>
      <span>{label}</span>
      <span className="tc-input-shell">
        <span aria-hidden="true">$</span>
        <input
          id={id}
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          value={value}
          onChange={(event) => onChange(cleanMoneyInput(event.target.value))}
        />
      </span>
      {hint && <small>{hint}</small>}
    </label>
  );
}

function ExpenseInput({ expense, onChange, onRemove, kind }) {
  const monthly = kind === 'monthly';
  return (
    <div className={`tc-expense-row ${monthly && expense.includedInRent ? 'is-included' : ''}`}>
      <div className="tc-expense-name">
        {expense.custom ? (
          <label className="sr-only" htmlFor={`${kind}-${expense.id}-name`}>Expense name</label>
        ) : null}
        {expense.custom ? (
          <input
            id={`${kind}-${expense.id}-name`}
            className="tc-expense-name-input"
            value={expense.name}
            onChange={(event) => onChange({ ...expense, name: event.target.value })}
            placeholder="Name this expense"
          />
        ) : (
          <span>{expense.name}</span>
        )}
        {monthly && <small>{expense.custom ? 'User-provided' : 'Your estimate'}</small>}
        {!monthly && expense.refundableEligible && <small className={expense.refundable ? 'tc-refund-label' : 'tc-nonrefund-label'}>{expense.refundable ? 'Refundable deposit' : 'Nonrefundable deposit'}</small>}
        {!monthly && !expense.refundableEligible && !expense.custom && <small className="tc-nonrefund-label">Nonrefundable</small>}
        {!monthly && expense.id === 'first-rent' && <small>Defaults to advertised rent while blank</small>}
      </div>
      <label className="sr-only" htmlFor={`${kind}-${expense.id}-amount`}>{expense.name} amount</label>
      <span className="tc-input-shell tc-expense-amount">
        <span aria-hidden="true">$</span>
        <input
          id={`${kind}-${expense.id}-amount`}
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          value={expense.value}
          onChange={(event) => onChange({ ...expense, value: cleanMoneyInput(event.target.value) })}
          placeholder="0"
        />
      </span>
      {monthly ? (
        <label className="tc-included-toggle">
          <input
            type="checkbox"
            checked={Boolean(expense.includedInRent)}
            onChange={(event) => onChange({ ...expense, includedInRent: event.target.checked })}
          />
          <span>Included in rent</span>
        </label>
      ) : expense.refundableEligible || expense.custom ? (
        <label className="tc-included-toggle tc-refund-toggle">
          <input
            type="checkbox"
            checked={Boolean(expense.refundable)}
            onChange={(event) => onChange({ ...expense, refundable: event.target.checked })}
          />
          <span>{expense.refundable ? 'Refundable' : 'Nonrefundable'}</span>
        </label>
      ) : (
        <span className="tc-nonrefund-label">Nonrefundable</span>
      )}
      {expense.custom && (
        <button className="tc-remove-expense" type="button" onClick={onRemove} aria-label={`Remove ${expense.name || 'custom expense'}`}>
          ×
        </button>
      )}
    </div>
  );
}

function AddExpenseControl({ kind, onAdd }) {
  const [name, setName] = useState('');
  const monthly = kind === 'monthly';
  const add = (event) => {
    event.preventDefault();
    const normalizedName = name.trim();
    if (!normalizedName) return;
    onAdd({
      id: `${kind}-custom-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: normalizedName,
      value: '',
      category: 'other',
      includedInRent: false,
      refundable: false,
      refundableEligible: true,
      enabled: true,
      custom: true,
    });
    setName('');
  };
  return (
    <form className="tc-add-expense" onSubmit={add}>
      <label className="sr-only" htmlFor={`new-${kind}-expense`}>Custom expense name</label>
      <input
        id={`new-${kind}-expense`}
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder={monthly ? 'Add a monthly expense' : 'Add a one-time expense'}
      />
      <button type="submit" disabled={!name.trim()}>Add expense</button>
    </form>
  );
}

function ExpenseDonutChart({ total, categories }) {
  let runningPercent = 0;
  const segments = categories
    .filter((category) => category.amount > 0)
    .map((category) => {
      const percent = total > 0 ? (category.amount / total) * 100 : 0;
      const start = runningPercent;
      runningPercent += percent;
      return `${category.color} ${start}% ${runningPercent}%`;
    });
  const chartStyle = {
    background: segments.length
      ? `conic-gradient(${segments.join(', ')})`
      : 'conic-gradient(#e2e8f0 0 100%)',
  };

  return (
    <section className="tc-breakdown-section" aria-labelledby="tc-breakdown-title">
      <div className="tc-section-heading">
        <div>
          <span className="tc-section-kicker">Monthly composition</span>
          <h3 id="tc-breakdown-title">Where it goes</h3>
        </div>
        <span className="tc-section-subtitle">Percent of total</span>
      </div>
      <div className="tc-chart-layout">
        <div className="tc-donut" style={chartStyle} role="img" aria-label="Monthly expense breakdown by category">
          <div className="tc-donut-hole">
            <span>Monthly</span>
            <strong>{formatMoney(total)}</strong>
          </div>
        </div>
        <ul className="tc-chart-legend">
          {categories.map((category) => {
            const percent = total > 0 ? (category.amount / total) * 100 : 0;
            return (
              <li key={category.id}>
                <span className="tc-legend-label">
                  <i style={{ backgroundColor: category.color }} />
                  <span>{category.label}</span>
                </span>
                <span className="tc-legend-value">
                  <strong>{formatMoney(category.amount)}</strong>
                  <small>{percent.toFixed(0)}%</small>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
      <p className="tc-chart-accessible-note">Category names, dollar amounts, and percentages are listed alongside the chart.</p>
    </section>
  );
}

function AffordabilityAnalysis({
  values,
  setValues,
  housingTotal,
  additionalMonthly,
  maximumBaseRent,
  onApplyBudget,
}) {
  const grossMonthly = values.incomeCadence === 'annual'
    ? safeMoney(values.grossIncome) / 12
    : safeMoney(values.grossIncome);
  const takeHome = safeMoney(values.takeHome);
  const monthlyObligations = [
    values.debt,
    values.transportation,
    values.groceries,
    values.savings,
    values.other,
  ].reduce((sum, value) => sum + safeMoney(value), 0);
  const remaining = takeHome - housingTotal - monthlyObligations;
  const housingRatio = grossMonthly > 0 ? (housingTotal / grossMonthly) * 100 : 0;
  const targetBudget = grossMonthly * (safeMoney(values.targetPercent) / 100);
  const progress = Math.max(0, Math.min(100, housingRatio));

  return (
    <div className="tc-affordability">
      <div className="tc-section-heading">
        <div>
          <span className="tc-section-kicker">Personal planning</span>
          <h3>Affordability overview</h3>
        </div>
      </div>
      <p className="tc-privacy-note">These inputs stay in this browser unless you choose to save a scenario on this device.</p>
      <div className="tc-affordability-grid">
        <div className="tc-affordability-inputs">
          <div className="tc-income-controls">
            <CurrencyInput
              id="tc-gross-income"
              label="Gross household income"
              value={values.grossIncome}
              onChange={(grossIncome) => setValues((current) => ({ ...current, grossIncome }))}
              hint={values.incomeCadence === 'annual' ? 'Before taxes, per year' : 'Before taxes, per month'}
            />
            <label className="tc-currency-field tc-cadence-field" htmlFor="tc-income-cadence">
              <span>Income cadence</span>
              <select
                id="tc-income-cadence"
                value={values.incomeCadence}
                onChange={(event) => setValues((current) => ({ ...current, incomeCadence: event.target.value }))}
              >
                <option value="monthly">Monthly</option>
                <option value="annual">Annual</option>
              </select>
            </label>
          </div>
          <CurrencyInput
            id="tc-take-home"
            label="Monthly take-home income"
            value={values.takeHome}
            onChange={(takeHomeValue) => setValues((current) => ({ ...current, takeHome: takeHomeValue }))}
          />
          <div className="tc-two-column-inputs">
            <CurrencyInput id="tc-debt" label="Debt payments" value={values.debt} onChange={(debt) => setValues((current) => ({ ...current, debt }))} compact />
            <CurrencyInput id="tc-transportation" label="Transportation" value={values.transportation} onChange={(transportation) => setValues((current) => ({ ...current, transportation }))} compact />
            <CurrencyInput id="tc-groceries" label="Groceries & living" value={values.groceries} onChange={(groceries) => setValues((current) => ({ ...current, groceries }))} compact />
            <CurrencyInput id="tc-savings" label="Savings goals" value={values.savings} onChange={(savings) => setValues((current) => ({ ...current, savings }))} compact />
            <CurrencyInput id="tc-other-obligations" label="Other obligations" value={values.other} onChange={(other) => setValues((current) => ({ ...current, other }))} compact />
          </div>
          <label className="tc-target-control" htmlFor="tc-target-percent">
            <span>Housing budget target <strong>{values.targetPercent}% of gross income</strong></span>
            <input
              id="tc-target-percent"
              type="range"
              min="15"
              max="50"
              step="1"
              value={values.targetPercent}
              onChange={(event) => setValues((current) => ({ ...current, targetPercent: Number(event.target.value) }))}
            />
            <span className="tc-range-labels"><small>15%</small><small>50%</small></span>
          </label>
        </div>

        <section className="tc-affordability-result" aria-live="polite">
          <span className="tc-section-kicker">Your numbers</span>
          <div className="tc-affordability-stat">
            <span>Housing / gross income</span>
            <strong>{grossMonthly > 0 ? `${housingRatio.toFixed(1)}%` : 'Add income'}</strong>
          </div>
          <div className="tc-progress-track" role="progressbar" aria-label="Housing cost as a share of gross income" aria-valuenow={Math.round(progress)} aria-valuemin="0" aria-valuemax="100">
            <span style={{ width: `${progress}%` }} />
          </div>
          <p className="tc-result-caption">Your selected target is {values.targetPercent}%. 30% is a general starting guideline, not a universal affordability rule.</p>
          <div className="tc-affordability-stat">
            <span>Target housing budget</span>
            <strong>{grossMonthly > 0 ? formatMoney(targetBudget) : '—'}</strong>
          </div>
          <div className="tc-affordability-stat">
            <span>Take-home after housing & listed expenses</span>
            <strong className={remaining < 0 ? 'is-caution' : 'is-positive'}>{takeHome > 0 ? formatMoney(remaining) : 'Add take-home income'}</strong>
          </div>
          <div className="tc-affordability-stat">
            <span>Maximum base rent at target</span>
            <strong>{grossMonthly > 0 ? formatMoney(maximumBaseRent) : '—'}</strong>
          </div>
          <p className="tc-result-caption">
            {takeHome > 0
              ? remaining >= 0
                ? `${formatMoney(remaining)} remains after the housing estimate and expenses you entered.`
                : `Your entered housing and expenses exceed take-home income by ${formatMoney(Math.abs(remaining))}. Adjust assumptions to explore other scenarios.`
              : 'Add take-home income and monthly obligations for a personalized remaining-income estimate.'}
          </p>
          <button
            className="tc-primary-action tc-apply-budget"
            type="button"
            disabled={grossMonthly <= 0}
            onClick={() => onApplyBudget(maximumBaseRent, targetBudget, additionalMonthly)}
          >
            Apply Budget to Search <span aria-hidden="true">→</span>
          </button>
          <small className="tc-result-disclaimer">Estimates are for planning only and do not guarantee landlord approval or financial affordability.</small>
        </section>
      </div>
    </div>
  );
}

function TrueCostCalculator({
  open,
  onClose,
  listing,
  onClearListing,
  comparisonListings,
  onToggleComparison,
  onApplyBudget,
  onSummaryChange,
}) {
  const [activeTab, setActiveTab] = useState('monthly');
  const [rent, setRent] = useState('');
  const [monthlyExpenses, setMonthlyExpenses] = useState(freshMonthlyExpenses);
  const [moveInExpenses, setMoveInExpenses] = useState(freshMoveInExpenses);
  const [listingUtilitiesIncluded, setListingUtilitiesIncluded] = useState(false);
  const [affordability, setAffordability] = useState({
    grossIncome: '',
    incomeCadence: 'monthly',
    takeHome: '',
    debt: '',
    transportation: '',
    groceries: '',
    savings: '',
    other: '',
    targetPercent: 30,
  });
  const [savedScenarios, setSavedScenarios] = useState([]);
  const [scenarioName, setScenarioName] = useState('');
  const [notice, setNotice] = useState('');
  const [storageError, setStorageError] = useState('');
  const panelRef = useRef(null);
  const closeButtonRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (!stored) return;
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.every((scenario) => (
        scenario && typeof scenario.id === 'string' && typeof scenario.name === 'string'
      ))) {
        setSavedScenarios(parsed);
      } else {
        throw new Error('Saved scenario data has an unexpected shape.');
      }
    } catch (error) {
      console.error('Could not read locally saved cost scenarios.', error);
      setStorageError('Saved scenarios could not be read from this browser.');
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    previousFocusRef.current = document.activeElement;
    closeButtonRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = [...panelRef.current.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocusRef.current instanceof HTMLElement) previousFocusRef.current.focus();
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!listing) {
      setListingUtilitiesIncluded(false);
      return;
    }
    const listingRent = safeMoney(listing.price);
    setRent(String(listingRent));
    setMoveInExpenses((current) => current.map((expense) => (
      expense.id === 'first-rent' ? { ...expense, value: String(listingRent) } : expense
    )));
    if (listing.estimatedExpenses) {
      setMonthlyExpenses((current) => current.map((expense) => {
        const estimate = listing.estimatedExpenses[expense.id];
        return estimate == null
          ? expense
          : { ...expense, value: String(estimate), estimatedDefault: true };
      }));
    }
    setListingUtilitiesIncluded(Boolean(listing.utilitiesIncluded));
  }, [listing?.id, listing?.estimatedExpenses]);

  const rentAmount = safeMoney(rent);
  const monthlyExpenseTotal = monthlyExpenses.reduce(
    (sum, expense) => sum + (expense.includedInRent ? 0 : safeMoney(expense.value)),
    0,
  );
  const providerUtilities = listing?.utilitiesMonthly == null ? 0 : safeMoney(listing.utilitiesMonthly);
  const verifiedListingFees = Array.isArray(listing?.recurringFees)
    ? listing.recurringFees.filter((fee) => fee?.verified === true && !fee.includedInRent)
    : [];
  const verifiedListingFeeTotal = verifiedListingFees.reduce((sum, fee) => sum + safeMoney(fee.amount), 0);
  const countedProviderUtilities = listingUtilitiesIncluded ? 0 : providerUtilities;
  const additionalMonthly = monthlyExpenseTotal + countedProviderUtilities + verifiedListingFeeTotal;
  const monthlyTotal = rentAmount + additionalMonthly;
  const annualTotal = monthlyTotal * 12;

  const moveInTotal = moveInExpenses.reduce((sum, expense) => {
    if (!expense.enabled) return sum;
    const value = expense.id === 'first-rent' && expense.value === ''
      ? rentAmount
      : safeMoney(expense.value);
    return sum + value;
  }, 0);
  const refundableMoveIn = moveInExpenses.reduce((sum, expense) => (
    expense.enabled && expense.refundable ? sum + safeMoney(expense.value) : sum
  ), 0);
  const nonRefundableMoveIn = Math.max(0, moveInTotal - refundableMoveIn);

  const grossMonthly = affordability.incomeCadence === 'annual'
    ? safeMoney(affordability.grossIncome) / 12
    : safeMoney(affordability.grossIncome);
  const targetHousingBudget = grossMonthly * (safeMoney(affordability.targetPercent) / 100);
  const maximumBaseRent = Math.floor(Math.max(0, targetHousingBudget - additionalMonthly));
  const monthlyObligations = [
    affordability.debt,
    affordability.transportation,
    affordability.groceries,
    affordability.savings,
    affordability.other,
  ].reduce((sum, value) => sum + safeMoney(value), 0);
  const takeHomeRemaining = safeMoney(affordability.takeHome) - monthlyTotal - monthlyObligations;
  const housingToGrossRatio = grossMonthly > 0 ? (monthlyTotal / grossMonthly) * 100 : null;

  const expenseCategories = useMemo(() => CATEGORIES.map((category) => {
    const amount = category.id === 'rent'
      ? rentAmount
      : monthlyExpenses.reduce((sum, expense) => (
        expense.category === category.id && !expense.includedInRent
          ? sum + safeMoney(expense.value)
          : sum
      ), 0) +
        (category.id === 'utilities' ? countedProviderUtilities : 0) +
        verifiedListingFees.reduce((sum, fee) => {
          const categoryId = CATEGORIES.some((candidate) => candidate.id === fee.category) ? fee.category : 'other';
          return categoryId === category.id ? sum + safeMoney(fee.amount) : sum;
        }, 0);
    return { ...category, amount };
  }), [rentAmount, monthlyExpenses, countedProviderUtilities, verifiedListingFees]);

  const comparisonCosts = useMemo(() => comparisonListings.map((candidate) => {
    const reported = candidate.utilitiesIncluded || candidate.utilitiesMonthly == null
      ? 0
      : safeMoney(candidate.utilitiesMonthly);
    const verified = Array.isArray(candidate.recurringFees)
      ? candidate.recurringFees.filter((fee) => fee?.verified === true && !fee.includedInRent)
        .reduce((sum, fee) => sum + safeMoney(fee.amount), 0)
      : 0;
    return {
      id: candidate.id,
      title: candidate.title,
      address: candidate.address,
      rent: safeMoney(candidate.price),
      reportedFees: reported + verified,
      total: safeMoney(candidate.price) + reported + verified,
      feesComplete: candidate.feesComplete === true,
    };
  }), [comparisonListings]);

  const summary = useMemo(() => ({
    listingName: listing?.title || '',
    listingAddress: listing?.address || '',
    advertisedRent: rentAmount,
    monthlyTotal,
    additionalMonthly,
    annualTotal,
    moveInTotal,
    refundableMoveIn,
    nonRefundableMoveIn,
    housingToGrossRatio,
    takeHomeRemaining: safeMoney(affordability.takeHome) > 0 ? takeHomeRemaining : null,
    targetHousingBudget,
    maximumBaseRent,
    hasUnknownListingFees: Boolean(listing && listing.feesComplete !== true),
    comparisonCosts,
  }), [
    listing,
    rentAmount,
    monthlyTotal,
    additionalMonthly,
    annualTotal,
    moveInTotal,
    refundableMoveIn,
    nonRefundableMoveIn,
    housingToGrossRatio,
    takeHomeRemaining,
    targetHousingBudget,
    maximumBaseRent,
    comparisonCosts,
  ]);

  useEffect(() => {
    onSummaryChange(summary);
  }, [onSummaryChange, summary]);

  const updateMonthlyExpense = (updatedExpense) => {
    setMonthlyExpenses((current) => current.map((expense) => (
      expense.id === updatedExpense.id ? updatedExpense : expense
    )));
  };

  const updateMoveInExpense = (updatedExpense) => {
    setMoveInExpenses((current) => current.map((expense) => (
      expense.id === updatedExpense.id ? updatedExpense : expense
    )));
  };

  const resetCalculator = () => {
    setRent(listing ? String(safeMoney(listing.price)) : '');
    setMonthlyExpenses(freshMonthlyExpenses().map((expense) => {
      const estimate = listing?.estimatedExpenses?.[expense.id];
      return estimate == null
        ? expense
        : { ...expense, value: String(estimate), estimatedDefault: true };
    }));
    setMoveInExpenses(freshMoveInExpenses().map((expense) => (
      expense.id === 'first-rent' && listing
        ? { ...expense, value: String(safeMoney(listing.price)) }
        : expense
    )));
    setListingUtilitiesIncluded(Boolean(listing?.utilitiesIncluded));
    setAffordability({
      grossIncome: '',
      incomeCadence: 'monthly',
      takeHome: '',
      debt: '',
      transportation: '',
      groceries: '',
      savings: '',
      other: '',
      targetPercent: 30,
    });
    setNotice('Current calculator inputs have been reset.');
  };

  const scenarioSnapshot = (name) => ({
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name,
    savedAt: new Date().toISOString(),
    rent,
    monthlyExpenses,
    moveInExpenses,
    affordability,
    listing: listing ? {
      title: listing.title,
      address: listing.address,
      id: listing.id,
    } : null,
  });

  const saveScenario = () => {
    const name = scenarioName.trim();
    if (!name) {
      setNotice('Enter a name before saving this scenario.');
      return;
    }
    const next = [scenarioSnapshot(name), ...savedScenarios].slice(0, 10);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setSavedScenarios(next);
      setStorageError('');
      setNotice(`“${name}” was saved on this device.`);
    } catch (error) {
      console.error('Could not save this cost scenario locally.', error);
      setStorageError('Could not save this scenario. Check browser storage settings.');
    }
  };

  const loadScenario = (scenario) => {
    setRent(scenario.rent || '');
    if (Array.isArray(scenario.monthlyExpenses)) setMonthlyExpenses(scenario.monthlyExpenses);
    if (Array.isArray(scenario.moveInExpenses)) setMoveInExpenses(scenario.moveInExpenses);
    if (scenario.affordability) setAffordability(scenario.affordability);
    setNotice(`Loaded “${scenario.name}”.`);
  };

  const deleteScenario = (id) => {
    const next = savedScenarios.filter((scenario) => scenario.id !== id);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setSavedScenarios(next);
      setNotice('Saved scenario deleted from this device.');
    } catch (error) {
      console.error('Could not delete the saved cost scenario.', error);
      setStorageError('Could not update saved scenarios in this browser.');
    }
  };

  const clearSavedInformation = () => {
    if (!window.confirm('Delete all saved financial scenarios from this device?')) return;
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      setSavedScenarios([]);
      setNotice('Saved financial scenarios were cleared from this device.');
      setStorageError('');
    } catch (error) {
      console.error('Could not clear locally saved cost scenarios.', error);
      setStorageError('Could not clear saved information from this browser.');
    }
  };

  const copyBreakdown = async () => {
    const categoryLines = expenseCategories.map((category) => {
      const percent = monthlyTotal > 0 ? ((category.amount / monthlyTotal) * 100).toFixed(1) : '0.0';
      return `${category.label}: ${formatMoney(category.amount)} (${percent}%)`;
    });
    const breakdown = [
      `${listing?.title || 'Apartment'} — estimated true cost`,
      listing?.address || '',
      `Advertised rent: ${formatMoney(rentAmount)}/month`,
      `Additional monthly expenses: ${formatMoney(additionalMonthly)}`,
      `Estimated monthly housing total: ${formatMoney(monthlyTotal)}`,
      `Estimated annual housing cost: ${formatMoney(annualTotal)}`,
      `Estimated move-in cash: ${formatMoney(moveInTotal)}`,
      `Refundable deposits: ${formatMoney(refundableMoveIn)}`,
      `Nonrefundable move-in costs: ${formatMoney(nonRefundableMoveIn)}`,
      '',
      'Monthly expenses:',
      ...monthlyExpenses.map((expense) => `${expense.name}: ${expense.includedInRent ? 'Included in rent' : formatMoney(safeMoney(expense.value))}`),
      ...(providerUtilities > 0 ? [`Provider-reported utilities (verify): ${listingUtilitiesIncluded ? 'Included in rent' : formatMoney(providerUtilities)}`] : []),
      '',
      'Monthly category breakdown:',
      ...categoryLines,
      listing && listing.feesComplete !== true ? 'Some listing fees are unknown; verify with the property.' : '',
    ].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(breakdown);
      setNotice('Expense breakdown copied to clipboard.');
    } catch (error) {
      console.error('Could not copy the calculator summary.', error);
      setNotice('Clipboard access is unavailable. You can download the summary instead.');
    }
  };

  const downloadSummary = () => {
    try {
      const text = [
        'Apartment Hunter — True Cost Summary',
        `Apartment: ${listing?.title || 'Not selected'}`,
        `Address: ${listing?.address || 'Not provided'}`,
        `Advertised rent: ${formatMoney(rentAmount)}/month`,
        `Additional monthly expenses: ${formatMoney(additionalMonthly)}`,
        `Estimated monthly housing cost: ${formatMoney(monthlyTotal)}`,
        `Annual housing expenses: ${formatMoney(annualTotal)}`,
        `Estimated move-in cash: ${formatMoney(moveInTotal)}`,
        `Refundable deposits: ${formatMoney(refundableMoveIn)}`,
        `Nonrefundable move-in costs: ${formatMoney(nonRefundableMoveIn)}`,
        `Housing / gross income: ${housingToGrossRatio == null ? 'Not calculated' : `${housingToGrossRatio.toFixed(1)}%`}`,
        `Take-home after housing and listed expenses: ${takeHomeRemaining == null ? 'Not calculated' : formatMoney(takeHomeRemaining)}`,
        `Maximum base rent at target: ${formatMoney(maximumBaseRent)}`,
        listing && listing.feesComplete !== true ? 'Listing fees: Incomplete; verify with the property.' : '',
        '',
        'Monthly expenses:',
        ...monthlyExpenses.map((expense) => `${expense.name}: ${expense.includedInRent ? 'Included in rent' : formatMoney(safeMoney(expense.value))}`),
        '',
        'Move-in expenses:',
        ...moveInExpenses.filter((expense) => expense.enabled).map((expense) => `${expense.name}: ${expense.id === 'first-rent' && expense.value === '' ? formatMoney(rentAmount) : formatMoney(safeMoney(expense.value))} (${expense.refundable ? 'refundable' : 'nonrefundable'})`),
      ].filter(Boolean).join('\n');
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'apartment-true-cost-summary.txt';
      anchor.click();
      URL.revokeObjectURL(url);
      setNotice('Your financial summary was downloaded.');
    } catch (error) {
      console.error('Could not download the calculator summary.', error);
      setNotice('The summary could not be downloaded in this browser.');
    }
  };

  const addMonthlyExpense = (expense) => setMonthlyExpenses((current) => [...current, expense]);
  const addMoveInExpense = (expense) => setMoveInExpenses((current) => [...current, expense]);
  const removeExpense = (setter, id) => setter((current) => current.filter((expense) => expense.id !== id));

  return (
    <div className={`tc-overlay ${open ? 'is-open' : ''}`} aria-hidden={!open} onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <aside
        className="tc-drawer"
        ref={panelRef}
        role="dialog"
        aria-modal={open ? 'true' : undefined}
        aria-labelledby="tc-drawer-title"
        aria-hidden={!open}
        tabIndex="-1"
      >
        <header className="tc-drawer-header">
          <div className="tc-drawer-title">
            <span className="tc-drawer-icon"><CalculatorIcon /></span>
            <div>
              <p>Apartment Hunter</p>
              <h2 id="tc-drawer-title">True Cost Planner</h2>
            </div>
          </div>
          <button className="tc-close-button" type="button" onClick={onClose} ref={closeButtonRef} aria-label="Close True Cost Calculator">×</button>
        </header>

        {listing && (
          <div className="tc-selected-listing">
            <div>
              <span className="tc-listing-overline">Selected apartment</span>
              <strong>{listing.title}</strong>
              <span>{listing.address}</span>
            </div>
            <div className="tc-selected-rent">
              <span>Advertised</span>
              <strong>{formatMoney(rentAmount)}<small>/mo</small></strong>
            </div>
            <button type="button" onClick={onClearListing} aria-label="Clear selected apartment">×</button>
          </div>
        )}

        <section className="tc-summary-card" aria-label="Estimated housing cost summary">
          <div className="tc-summary-topline">
            <span>ESTIMATED TOTAL MONTHLY HOUSING</span>
            <span className="tc-summary-status"><i /> {listing ? 'Listing estimate' : monthlyTotal > 0 ? 'Your estimate' : 'Ready to estimate'}</span>
          </div>
          {monthlyTotal > 0
            ? <AnimatedMoney className="tc-primary-total" value={monthlyTotal} />
            : <span className="tc-primary-total is-empty">Add rent to see your total</span>}
          <div className="tc-summary-supporting">
            <div><span>Annual housing</span><strong><AnimatedMoney value={annualTotal} /></strong></div>
            <div><span>Additional / month</span><strong><AnimatedMoney value={additionalMonthly} /></strong></div>
            <div><span>Move-in cash</span><strong><AnimatedMoney value={moveInTotal} /></strong></div>
          </div>
          <div className="tc-summary-accent" />
        </section>

        {listing && (
          <div className={`tc-data-notice ${listing.feesComplete === true ? 'is-complete' : ''}`}>
            <span aria-hidden="true">{listing.feesComplete === true ? '✓' : 'i'}</span>
            <p>
              <strong>{listing.feesComplete === true ? 'Reported fee details available.' : 'Some recurring fees are unknown.'}</strong>{' '}
              Advertised rent is listing-source information. User-entered expenses are estimates; confirm fees and availability with the property.
            </p>
          </div>
        )}

        <div className="tc-tabs" role="tablist" aria-label="Cost calculator sections">
          {[
            { id: 'monthly', label: 'Monthly Costs' },
            { id: 'move-in', label: 'Move-In Costs' },
            { id: 'affordability', label: 'Affordability' },
          ].map((tab) => (
            <button
              className={activeTab === tab.id ? 'is-active' : ''}
              id={`tc-tab-${tab.id}`}
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={`tc-panel-${tab.id}`}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="tc-drawer-scroll">
          {activeTab === 'monthly' && (
            <section className="tc-tab-panel" id="tc-panel-monthly" role="tabpanel" aria-labelledby="tc-tab-monthly">
              <div className="tc-section-heading">
                <div>
                  <span className="tc-section-kicker">Recurring expenses</span>
                  <h3>Monthly costs</h3>
                </div>
                <span className="tc-monthly-note">Updated instantly</span>
              </div>
              {listing?.estimatedExpenses && (
                <p className="tc-estimate-disclaimer">
                  Electricity, water, internet, and renters insurance start with your editable planning estimates. They are not verified property fees.
                </p>
              )}
              <div className="tc-rent-entry">
                <div>
                  <strong>Advertised monthly rent</strong>
                  <small>{listing ? 'Source-reported · verify before signing' : 'Enter a listing rent or your target rent'}</small>
                </div>
                <CurrencyInput
                  id="tc-advertised-rent"
                  label="Advertised monthly rent"
                  value={rent}
                  onChange={setRent}
                  compact
                />
              </div>
              {listing?.utilitiesMonthly != null && (
                <div className="tc-provider-cost">
                  <div>
                    <strong>Utilities reported by listing source</strong>
                      <small>Provider-reported estimate · verify with property</small>
                  </div>
                  <strong>{formatMoney(providerUtilities)}<small>/mo</small></strong>
                  <label className="tc-included-toggle">
                    <input type="checkbox" checked={listingUtilitiesIncluded} onChange={(event) => setListingUtilitiesIncluded(event.target.checked)} />
                    <span>Included in rent</span>
                  </label>
                </div>
              )}
              {verifiedListingFees.map((fee, index) => (
                <div className="tc-provider-cost is-verified" key={`${fee.name}-${index}`}>
                  <div>
                    <strong>{fee.name || 'Recurring fee'}</strong>
                    <small>Marked verified by listing data</small>
                  </div>
                  <strong>{formatMoney(safeMoney(fee.amount))}<small>/mo</small></strong>
                </div>
              ))}
              <div className="tc-expense-list">
                {monthlyExpenses.map((expense) => (
                  <ExpenseInput
                    key={expense.id}
                    expense={expense}
                    kind="monthly"
                    onChange={updateMonthlyExpense}
                    onRemove={() => removeExpense(setMonthlyExpenses, expense.id)}
                  />
                ))}
              </div>
              <AddExpenseControl kind="monthly" onAdd={addMonthlyExpense} />
              <div className="tc-monthly-total-row">
                <span>Additional recurring expenses</span>
                <strong>{formatMoney(additionalMonthly)}<small>/ month</small></strong>
              </div>
              <ExpenseDonutChart total={monthlyTotal} categories={expenseCategories} />

              {comparisonCosts.length > 0 && (
                <section className="tc-comparison-section">
                  <div className="tc-section-heading">
                    <div><span className="tc-section-kicker">Selected from your listings</span><h3>Compare known costs</h3></div>
                  </div>
                  <p className="tc-comparison-note">Reported monthly costs only: advertised rent and any source-reported fees. Values may be estimates; unreported fees remain unknown.</p>
                  <div className="tc-comparison-table-wrap">
                    <table className="tc-comparison-table">
                      <thead><tr><th>Apartment</th><th>Rent</th><th>Reported fees</th><th>Reported subtotal</th><th /></tr></thead>
                      <tbody>
                        {comparisonCosts.map((cost) => (
                          <tr key={cost.id}>
                            <th scope="row">{cost.title}<small>{cost.address}</small>{!cost.feesComplete && <em>Fees incomplete</em>}</th>
                            <td>{formatMoney(cost.rent)}</td>
                            <td>{cost.reportedFees > 0 ? formatMoney(cost.reportedFees) : 'Not reported'}</td>
                            <td><strong>{formatMoney(cost.total)}</strong></td>
                            <td><button type="button" onClick={() => onToggleComparison(cost.id)} aria-label={`Remove ${cost.title} from cost comparison`}>×</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </section>
          )}

          {activeTab === 'move-in' && (
            <section className="tc-tab-panel" id="tc-panel-move-in" role="tabpanel" aria-labelledby="tc-tab-move-in">
              <div className="tc-section-heading">
                <div><span className="tc-section-kicker">One-time expenses</span><h3>Plan your move-in cash</h3></div>
              </div>
              <p className="tc-tab-description">Deposits are separated from nonrefundable costs and are not included in recurring housing totals.</p>
              <div className="tc-expense-list tc-move-in-list">
                {moveInExpenses.map((expense) => (
                  <div className={`tc-move-in-entry ${expense.enabled ? '' : 'is-disabled'}`} key={expense.id}>
                    {expense.id !== 'first-rent' && expense.id !== 'last-rent' && !expense.custom && (
                      <label className="tc-move-in-enable">
                        <input
                          type="checkbox"
                          checked={expense.enabled}
                          onChange={(event) => updateMoveInExpense({ ...expense, enabled: event.target.checked })}
                        />
                      </label>
                    )}
                    {expense.id === 'last-rent' && (
                      <label className="tc-move-in-enable" aria-label="Include last month's rent">
                        <input
                          type="checkbox"
                          checked={expense.enabled}
                          onChange={(event) => updateMoveInExpense({ ...expense, enabled: event.target.checked })}
                        />
                      </label>
                    )}
                    <ExpenseInput
                      expense={expense}
                      kind="move-in"
                      onChange={updateMoveInExpense}
                      onRemove={() => removeExpense(setMoveInExpenses, expense.id)}
                    />
                  </div>
                ))}
              </div>
              <AddExpenseControl kind="move-in" onAdd={addMoveInExpense} />
              <div className="tc-move-in-totals">
                <div><span>Total estimated cash needed</span><strong>{formatMoney(moveInTotal)}</strong></div>
                <div><span>Refundable deposits</span><strong className="is-positive">{formatMoney(refundableMoveIn)}</strong></div>
                <div><span>Nonrefundable expenses</span><strong>{formatMoney(nonRefundableMoveIn)}</strong></div>
              </div>
              <p className="tc-result-disclaimer">Deposit rules and move-in charges vary. Confirm which deposits are refundable in your lease.</p>
            </section>
          )}

          {activeTab === 'affordability' && (
            <section className="tc-tab-panel" id="tc-panel-affordability" role="tabpanel" aria-labelledby="tc-tab-affordability">
              <AffordabilityAnalysis
                values={affordability}
                setValues={setAffordability}
                housingTotal={monthlyTotal}
                additionalMonthly={additionalMonthly}
                maximumBaseRent={maximumBaseRent}
                onApplyBudget={onApplyBudget}
              />
            </section>
          )}

          <section className="tc-tools-section" aria-label="Scenario and export tools">
            <div className="tc-section-heading">
              <div><span className="tc-section-kicker">Keep or share your plan</span><h3>Scenario tools</h3></div>
              <button className="tc-reset-button" type="button" onClick={resetCalculator}>Reset calculator</button>
            </div>
            <div className="tc-scenario-save">
              <label className="sr-only" htmlFor="tc-scenario-name">Scenario name</label>
              <input id="tc-scenario-name" value={scenarioName} onChange={(event) => setScenarioName(event.target.value)} placeholder="Name this scenario" />
              <button type="button" onClick={saveScenario}>Save scenario</button>
            </div>
            <p className="tc-local-storage-note">Scenarios are stored only in this browser after you choose Save. They are never sent to the listing provider.</p>
            {storageError && <p className="tc-error-message" role="alert">{storageError}</p>}
            {notice && <p className="tc-notice" role="status">{notice}</p>}
            {savedScenarios.length > 0 && (
              <div className="tc-saved-scenarios">
                <h4>Saved on this device</h4>
                {savedScenarios.map((scenario) => (
                  <div className="tc-saved-scenario" key={scenario.id}>
                    <button type="button" onClick={() => loadScenario(scenario)}>
                      <strong>{scenario.name}</strong><small>{new Date(scenario.savedAt).toLocaleDateString()}</small>
                    </button>
                    <button type="button" onClick={() => deleteScenario(scenario.id)} aria-label={`Delete ${scenario.name}`}>×</button>
                  </div>
                ))}
                <button className="tc-clear-saved" type="button" onClick={clearSavedInformation}>Clear saved financial information</button>
              </div>
            )}
            <div className="tc-export-actions">
              <button type="button" onClick={() => void copyBreakdown()}>Copy breakdown</button>
              <button type="button" onClick={downloadSummary}>Download summary</button>
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}

export { CalculatorIcon };
export default TrueCostCalculator;
