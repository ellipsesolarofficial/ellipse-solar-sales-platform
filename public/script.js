const form = document.getElementById('quotationForm');
const calculateBtn = document.getElementById('calculateBtn');
const resultContainer = document.getElementById('resultContainer');
const loading = document.getElementById('loading');

// Configuration loaded from rates.json (single source of truth)
let rates = null;

// Load rates - try fetch first (works on server), fallback to XMLHttpRequest
function loadRates() {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const ratesUrl = 'rates.json' + (window.location.search || ('?v=' + Date.now()));
        xhr.open('GET', ratesUrl, true);
        xhr.onload = function() {
            if (xhr.status === 200 || xhr.status === 0) { // status 0 for file:// protocol
                try {
                    rates = JSON.parse(xhr.responseText);
                    console.log('Configuration loaded from rates.json successfully');
                    resolve(rates);
                } catch(e) {
                    reject(e);
                }
            } else {
                reject(new Error('Failed to load rates.json'));
            }
        };
        xhr.onerror = function() {
            reject(new Error('Network error loading rates.json'));
        };
        xhr.send();
    });
}

loadRates().then(() => {
    initializeUI();
}).catch(err => {
    console.error('Failed to load rates.json:', err);
    alert('Error loading configuration. Please refresh the page.');
});

function initializeUI() {
    if (!rates) return;
    updatePanelCapacityByType();
    updateMixedSplitVisibility(false);
    updateInverterBrands();
    updateBatteryOptions(true);
    updateKitMode();
    fillStandardInverterOptions();
}

console.log('Script loaded, fetching configuration...');

// JVVNL Domestic Tariff Slabs (FY 2025-26)
const jvvnlTariff = {
    slabs: [
        { uptoUnits: 50, ratePerUnit: 4.75, fixedCharge: 150 },
        { uptoUnits: 150, ratePerUnit: 6.00, fixedCharge: 150 },
        { uptoUnits: 300, ratePerUnit: 7.25, fixedCharge: 200 },
        { uptoUnits: 500, ratePerUnit: 7.95, fixedCharge: 250 },
        { uptoUnits: 99999, ratePerUnit: 8.50, fixedCharge: 300 }
    ],
    surchargePerUnit: 1.0,  // Regulatory asset surcharge
    unitsPerKWPerDay: 5.15     // 1 kW system generates 5.45 units/day
};

// Calculate monthly units from bill amount (reverse calculation)
function calculateUnitsFromBill(billAmount, freeUnits) {
    // Try each slab to find which one matches the bill
    let totalUnits = 0;
    let prevSlabLimit = 0;
    
    for (const slab of jvvnlTariff.slabs) {
        const slabUnits = slab.uptoUnits - prevSlabLimit;
        const effectiveRate = slab.ratePerUnit + jvvnlTariff.surchargePerUnit;
        const slabCost = slabUnits * effectiveRate;
        const fixedCharge = slab.fixedCharge;
        
        // Check if remaining bill fits in this slab
        const remainingBill = billAmount - fixedCharge;
        if (remainingBill <= 0) break;
        
        // Calculate how many units at this slab rate would give this bill
        const unitsAtThisRate = remainingBill / effectiveRate;
        
        if (unitsAtThisRate <= slab.uptoUnits) {
            totalUnits = unitsAtThisRate;
            break;
        }
        
        prevSlabLimit = slab.uptoUnits;
    }
    
    // More accurate: iterative approach
    // Calculate bill for increasing units until we match
    totalUnits = 0;
    for (let units = 1; units <= 5000; units++) {
        const calculatedBill = calculateBillFromUnits(units, freeUnits);
        if (calculatedBill >= billAmount) {
            totalUnits = units;
            break;
        }
    }
    
    return totalUnits;
}

// Calculate bill from units consumed
function calculateBillFromUnits(totalUnits, freeUnits) {
    let billableUnits = totalUnits;
    if (freeUnits) {
        billableUnits = Math.max(0, totalUnits - 100);
    }
    
    let energyCharge = 0;
    let fixedCharge = 0;
    let remaining = billableUnits;
    let prevLimit = 0;
    
    // Determine which slab the total consumption falls in (for fixed charge)
    for (const slab of jvvnlTariff.slabs) {
        if (billableUnits <= slab.uptoUnits) {
            fixedCharge = slab.fixedCharge;
            break;
        }
    }
    
    // Calculate energy charges slab-wise
    for (const slab of jvvnlTariff.slabs) {
        if (remaining <= 0) break;
        const slabUnits = Math.min(remaining, slab.uptoUnits - prevLimit);
        energyCharge += slabUnits * slab.ratePerUnit;
        remaining -= slabUnits;
        prevLimit = slab.uptoUnits;
    }
    
    // Add surcharge
    const surcharge = billableUnits * jvvnlTariff.surchargePerUnit;
    
    return energyCharge + fixedCharge + surcharge;
}

// Calculate recommended system size from bill
function calculateRecommendedSystem(billAmount, freeUnits) {
    const monthlyUnits = calculateUnitsFromBill(billAmount, freeUnits);
    const dailyUnits = monthlyUnits / 30;
    const recommendedKW = dailyUnits / jvvnlTariff.unitsPerKWPerDay;
    
    return {
        monthlyUnits: Math.round(monthlyUnits),
        dailyUnits: Math.round(dailyUnits * 10) / 10,
        recommendedKW: Math.ceil(recommendedKW),
        exactKW: Math.round(recommendedKW * 10) / 10
    };
}

// Bill recommendation UI handler
function updateBillRecommendation() {
    const billInput = document.getElementById('monthlyBill');
    const freeUnitsSelect = document.getElementById('freeUnits');
    const recommendationDiv = document.getElementById('billRecommendation');
    const recommendationText = document.getElementById('billRecommendationText');
    
    const bill = parseFloat(billInput.value) || 0;
    const freeUnits = freeUnitsSelect.value === 'yes';
    
    if (bill <= 0) {
        recommendationDiv.style.display = 'none';
        return;
    }
    
    const result = calculateRecommendedSystem(bill, freeUnits);
    
    recommendationDiv.style.display = 'block';
    recommendationText.innerHTML = `
        <div style="margin-bottom: 6px;">Monthly consumption: <strong>${result.monthlyUnits} units</strong></div>
        <div style="margin-bottom: 6px;">Daily consumption: <strong>${result.dailyUnits} units/day</strong></div>
        <div style="margin-bottom: 6px;">Recommended system: <strong>${result.recommendedKW} kW</strong> (exact: ${result.exactKW} kW)</div>
        <div style="margin-top: 10px;">
            <button type="button" onclick="applyRecommendation(${result.recommendedKW})" style="background: #00D09C; color: white; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; font-weight: 600;">
                ✓ Use ${result.recommendedKW} kW
            </button>
        </div>
    `;
}

// Apply recommendation to system size dropdown
function applyRecommendation(kw) {
    const systemSizeSelect = document.getElementById('systemSize');
    const targetValue = String(kw);
    
    // Check if value exists in dropdown
    const optionExists = Array.from(systemSizeSelect.options).some(opt => opt.value === targetValue);
    
    if (optionExists) {
        systemSizeSelect.value = targetValue;
    } else {
        // Add the option if it doesn't exist
        const option = document.createElement('option');
        option.value = targetValue;
        option.textContent = `${kw} kW`;
        systemSizeSelect.appendChild(option);
        systemSizeSelect.value = targetValue;
    }
    
    // Trigger change events
    systemSizeSelect.dispatchEvent(new Event('change'));
    updatePanelCount();
    
    // Update inverter capacity to match
    const inverterCapInput = document.getElementById('inverterCapacity');
    if (inverterCapInput) {
        inverterCapInput.value = kw;
    }
}

// Loan & Subsidy Calculator
// Subsidy is credited into the loan account, so EMI runs on (loan taken − subsidy).
// A loan up to ₹2 lakhs is 5.75%. Anything above ₹2 lakhs is about 9%.
const loanConfig = {
    maxLoanAmount: 200000,
    cappedInterestRate: 5.75,
    fullLoanInterestRate: 9,
    privateFinanceRate: 9,
    loanTenureMonths: 120, // 10 years default
    centerSubsidy: { 1: 30000, 2: 60000, '3+': 78000 },
    stateSubsidy: 17000,
    systemLifeYears: 30,
    unitsPerKWPerDay: 5.15,
    avgElectricityRate: 7.5, // avg ₹/unit saved (when using yourself)
    govtBuybackRate: 3.26   // govt buys exported units at ₹3.26/unit
};

let lastQuotedFinalAmount = null;

function formatRate(rate) {
    return rate % 1 === 0 ? String(rate) : String(rate);
}

function reducingEmi(principal, annualRate, months) {
    if (principal <= 0 || months <= 0) return 0;
    const monthlyRate = annualRate / 100 / 12;
    if (monthlyRate === 0) return Math.round(principal / months);
    const raw = principal * monthlyRate * Math.pow(1 + monthlyRate, months) / (Math.pow(1 + monthlyRate, months) - 1);
    return Math.round(raw);
}

function flatEmi(principal, annualRate, months) {
    if (principal <= 0 || months <= 0) return 0;
    const years = months / 12;
    const exactTotal = principal + principal * (annualRate / 100) * years;
    return Math.round(exactTotal / months);
}

function reducingPayoff(principal, emi, annualRate) {
    if (principal <= 0 || emi <= 0) return { months: 0, totalPaid: 0, totalInterest: 0 };
    const monthlyRate = annualRate / 100 / 12;
    let balance = principal;
    let months = 0;
    let totalPaid = 0;
    while (balance > 1 && months < 600) {
        const interest = balance * monthlyRate;
        const payment = Math.min(emi, balance + interest);
        balance = balance + interest - payment;
        totalPaid += payment;
        months += 1;
        if (payment + 0.5 < emi) break;
    }
    return {
        months,
        totalPaid: Math.round(totalPaid),
        totalInterest: Math.round(totalPaid - principal)
    };
}

function flatPayoff(principal, emi, annualRate) {
    if (principal <= 0 || emi <= 0) return { months: 0, totalPaid: 0, totalInterest: 0 };
    const monthlyInterest = principal * (annualRate / 100) / 12;
    const monthlyPrincipal = emi - monthlyInterest;
    if (monthlyPrincipal <= 0) return { months: 0, totalPaid: 0, totalInterest: 0 };
    const months = Math.ceil(principal / monthlyPrincipal);
    const fullMonths = Math.max(0, months - 1);
    const remainingPrincipal = Math.max(0, principal - monthlyPrincipal * fullMonths);
    const lastPayment = remainingPrincipal + monthlyInterest;
    const totalPaid = emi * fullMonths + lastPayment;
    return {
        months,
        totalPaid: Math.round(totalPaid),
        totalInterest: Math.round(totalPaid - principal)
    };
}

function formatTenure(months) {
    const years = Math.round((months / 12) * 10) / 10;
    const yearLabel = years === 1 ? '1 year' : `${years} years`;
    const monthLabel = months === 1 ? '1 month' : `${months} months`;
    return `${yearLabel} (${monthLabel})`;
}

function isNonDcrOnly() {
    const category = document.getElementById('panelCategory');
    return !!(category && category.value === 'nonDcr');
}

function updateSubsidyEligibility() {
    const nonDcr = isNonDcrOnly();
    const group = document.getElementById('stateSubsidyGroup');
    const hint = document.getElementById('panelCategoryHint');
    if (group) group.style.display = nonDcr ? 'none' : '';
    if (hint) {
        hint.textContent = nonDcr
            ? 'Non-DCR panels get no central or state subsidy.'
            : 'DCR panels are required for government subsidy eligibility';
    }
}

function calculateLoanDetails(finalAmount, systemSize, availStateSubsidy, monthlyConsumption, loanType, subsidyEligible = true, repayMode = 'lowerEmi') {
    // Non-DCR panels are not eligible for central or state subsidy.
    let centerSubsidy = 0;
    if (subsidyEligible && systemSize >= 3) {
        centerSubsidy = loanConfig.centerSubsidy['3+'];
    } else if (subsidyEligible && systemSize >= 2) {
        centerSubsidy = loanConfig.centerSubsidy[2];
    } else if (subsidyEligible && systemSize >= 1) {
        centerSubsidy = loanConfig.centerSubsidy[1];
    }
    
    // State subsidy
    const stateSubsidy = subsidyEligible && availStateSubsidy ? loanConfig.stateSubsidy : 0;
    
    // Total subsidy credited into the loan account
    const totalSubsidy = centerSubsidy + stateSubsidy;
    const systemCost = Math.round(finalAmount);
    const privateFinance = loanType === 'private';
    const coversFullPrice = loanType === 'full' || privateFinance;

    // Loan is taken on the system price. The ₹2 lakh option caps it so the rate stays 5.75%.
    // Private finance covers the full price at a flat rate.
    const sanctionedLoan = coversFullPrice ? systemCost : Math.min(systemCost, loanConfig.maxLoanAmount);
    const upfrontCash = systemCost - sanctionedLoan;
    const subsidyApplied = Math.min(totalSubsidy, sanctionedLoan);
    const emiPrincipal = sanctionedLoan - subsidyApplied;
    // Only private finance is flat. Every other loan type is reducing balance.
    const rateStyle = privateFinance ? 'flat' : 'reducing';
    const interestRate = privateFinance
        ? loanConfig.privateFinanceRate
        : (sanctionedLoan > loanConfig.maxLoanAmount
            ? loanConfig.fullLoanInterestRate
            : loanConfig.cappedInterestRate);
    const emiAmount = (principal, months) => rateStyle === 'flat'
        ? flatEmi(principal, interestRate, months)
        : reducingEmi(principal, interestRate, months);
    
    const selectedMonths = loanConfig.loanTenureMonths;
    const keepEmi = repayMode !== 'lowerEmi' && subsidyApplied > 0;
    let emi = 0;
    let actualMonths = 0;
    let totalPayable = 0;
    let totalInterest = 0;
    if (emiPrincipal > 0 && keepEmi) {
        emi = emiAmount(sanctionedLoan, selectedMonths);
        const paid = rateStyle === 'flat'
            ? flatPayoff(emiPrincipal, emi, interestRate)
            : reducingPayoff(emiPrincipal, emi, interestRate);
        actualMonths = paid.months || selectedMonths;
        totalPayable = paid.totalPaid;
        totalInterest = paid.totalInterest;
    } else if (emiPrincipal > 0) {
        emi = emiAmount(emiPrincipal, selectedMonths);
        actualMonths = selectedMonths;
        totalPayable = emi * actualMonths;
        totalInterest = totalPayable - emiPrincipal;
    }
    // Pocket total is cash now plus the loan balance. Interest is not added here.
    const totalFromPocket = upfrontCash + emiPrincipal;
    
    // Monthly savings from solar
    const monthlyUnitsGenerated = systemSize * loanConfig.unitsPerKWPerDay * 30;
    
    // Customer uses some units, govt buys only leftover
    const leftoverUnits = Math.max(0, monthlyUnitsGenerated - monthlyConsumption);
    
    // Govt buys leftover at ₹3.26/unit
    const monthlyGovtBuyback = leftoverUnits * loanConfig.govtBuybackRate;
    
    // Effective EMI = EMI - money from selling excess units
    const effectiveCost = emi - monthlyGovtBuyback;
    
    // Payback uses what the customer actually funds: upfront cash + loan balance after subsidy
    const monthlyBillSaved = monthlyConsumption * loanConfig.avgElectricityRate;
    const monthlyTotalReturn = monthlyBillSaved + monthlyGovtBuyback;
    const customerPrincipal = upfrontCash + emiPrincipal;
    const paybackMonths = monthlyTotalReturn > 0 ? Math.ceil(customerPrincipal / monthlyTotalReturn) : 0;
    const paybackYears = (paybackMonths / 12).toFixed(1);
    
    // 30-year savings minus cash paid now and every EMI, which includes interest
    const totalSavings30Years = monthlyTotalReturn * 12 * loanConfig.systemLifeYears;
    const netSavings30Years = totalSavings30Years - upfrontCash - totalPayable;
    
    return {
        systemCost,
        centerSubsidy,
        stateSubsidy,
        totalSubsidy,
        subsidyApplied,
        loanType: privateFinance ? 'private' : (loanType === 'full' ? 'full' : 'upto2l'),
        loanTypeLabel: privateFinance ? 'Private Finance' : (loanType === 'full' ? 'Full Loan' : 'Loan up to ₹2 Lakhs'),
        rateStyle,
        repayMode: keepEmi ? 'sameEmi' : 'lowerEmi',
        repayModeLabel: subsidyApplied <= 0
            ? 'No subsidy, so EMI and tenure stay as selected'
            : (keepEmi ? 'Same EMI, shorter tenure' : 'Lower EMI, same tenure'),
        selectedMonths,
        actualMonths,
        sanctionedLoan,
        upfrontCash,
        emiPrincipal,
        loanAmount: emiPrincipal,
        interestRate,
        amountAfterSubsidy: customerPrincipal,
        outOfPocket: upfrontCash,
        emi,
        totalPayable,
        totalInterest,
        totalFromPocket,
        monthlySaving: 0,
        monthlyGovtBuyback: Math.round(monthlyGovtBuyback),
        effectiveCost: Math.round(effectiveCost),
        monthlyUnitsGenerated: Math.round(monthlyUnitsGenerated),
        leftoverUnits: Math.round(leftoverUnits),
        monthlyConsumption: Math.round(monthlyConsumption),
        paybackMonths,
        paybackYears,
        totalSavings30Years: Math.round(totalSavings30Years),
        netSavings30Years: Math.round(netSavings30Years),
        exceedsLimit: upfrontCash > 0,
        subsidyEligible: !!subsidyEligible
    };
}

function renderLoanChart(loanData) {
    const totalYears = 30;
    const paybackYears = parseFloat(loanData.paybackYears);
    const paybackPercent = Math.min((paybackYears / totalYears) * 100, 100);
    const savingsPercent = 100 - paybackPercent;
    
    let chartHTML = `
        <div style="font-size: 0.85em;">
            <div style="margin-bottom: 8px; font-weight: 600;">Payback Period (out of 30-year system life):</div>
            <div style="background: #e8e8e8; border-radius: 6px; height: 36px; overflow: hidden; display: flex; position: relative;">
                <div style="background: #e67e22; height: 100%; width: ${paybackPercent}%; display: flex; align-items: center; justify-content: center; color: white; font-size: 0.8em; font-weight: 600;">
                    ${paybackYears} yrs
                </div>
                <div style="background: #9E9E9E; height: 100%; width: ${savingsPercent}%; display: flex; align-items: center; justify-content: center; color: white; font-size: 0.8em; font-weight: 600;">
                    ${(totalYears - paybackYears).toFixed(1)} yrs FREE
                </div>
            </div>
            <div style="display: flex; justify-content: space-between; margin-top: 6px; font-size: 0.8em; color: #666;">
                <span><span style="display:inline-block;width:10px;height:10px;background:#e67e22;border-radius:2px;margin-right:4px;"></span>Payback period</span>
                <span><span style="display:inline-block;width:10px;height:10px;background:#00D09C;border-radius:2px;margin-right:4px;"></span>Pure savings period</span>
            </div>
            <div style="background: #f0fff4; padding: 10px; border-radius: 6px; text-align: center; margin-top: 12px;">
                <div style="font-size: 0.85em;">30-Year Net Savings: <strong style="color: #00895e; font-size: 1.1em;">₹${loanData.netSavings30Years.toLocaleString('en-IN')}</strong></div>
            </div>
        </div>
    `;
    
    return chartHTML;
}

function formatLoanRate(loanData) {
    const rate = formatRate(loanData.interestRate);
    return loanData.rateStyle === 'flat' ? `${rate}% flat` : `${rate}% reducing`;
}

function loanHowItWorks(loanData) {
    const rate = formatRate(loanData.interestRate);
    const subsidy = formatCurrency(loanData.subsidyApplied);
    const balance = formatCurrency(loanData.emiPrincipal);
    if (loanData.loanType === 'private') {
        const subsidyLine = loanData.subsidyApplied
            ? `Subsidy of ${subsidy} is credited into the loan, so EMI is on ${balance}.`
            : `Non-DCR panels get no subsidy, so EMI is on the full ${balance}.`;
        const upfrontLine = loanData.upfrontCash > 0
            ? ` The remaining ${formatCurrency(loanData.upfrontCash)} is paid upfront in cash.`
            : ' Nothing is paid upfront.';
        return `Private finance is ${formatLoanRate(loanData)} on the full system price. ${subsidyLine}${upfrontLine}`;
    }
    if (!loanData.subsidyApplied) {
        if (loanData.interestRate > loanConfig.cappedInterestRate) {
            return `Full loan of ${formatCurrency(loanData.sanctionedLoan)} is above ₹2 lakhs, so the rate is ${rate}%. Non-DCR panels get no subsidy, so EMI is on the full ${balance}. Nothing is paid upfront.`;
        }
        if (loanData.loanType === 'full') {
            return `The full system price is within ₹2 lakhs, so the rate stays ${rate}%. Non-DCR panels get no subsidy, so EMI is on the full ${balance}.`;
        }
        if (loanData.upfrontCash > 0) {
            return `Loan is capped at ${formatCurrency(loanData.sanctionedLoan)} so the rate stays ${rate}%. Non-DCR panels get no subsidy, so EMI is on ${balance}. The remaining ${formatCurrency(loanData.upfrontCash)} is paid upfront in cash.`;
        }
        return `The system price is within ₹2 lakhs, so the whole amount is on the ${rate}% loan. Non-DCR panels get no subsidy, so EMI is on the full ${balance}. Nothing extra is paid upfront.`;
    }
    if (loanData.interestRate > loanConfig.cappedInterestRate) {
        return `Full loan of ${formatCurrency(loanData.sanctionedLoan)} is above ₹2 lakhs, so the rate is ${rate}%. Subsidy of ${subsidy} is credited into this loan. EMI is on the ${balance} left. Nothing is paid upfront.`;
    }
    if (loanData.loanType === 'full') {
        return `The full system price is within ₹2 lakhs, so the rate stays ${rate}%. Subsidy of ${subsidy} is credited into the loan. EMI is on ${balance}.`;
    }
    if (loanData.upfrontCash > 0) {
        return `Loan is capped at ${formatCurrency(loanData.sanctionedLoan)} so the rate stays ${rate}%. Subsidy of ${subsidy} is credited into the loan, which leaves ${balance} for EMI. The remaining ${formatCurrency(loanData.upfrontCash)} is paid upfront in cash.`;
    }
    return `The system price is within ₹2 lakhs, so the whole amount is on the ${rate}% loan. Subsidy of ${subsidy} is credited into the loan. EMI is on ${balance}. Nothing extra is paid upfront.`;
}

function renderQuotePocketSummary(loanData, availLoan) {
    const pocketEl = document.getElementById('quotePocketSummary');
    const subtitleEl = document.getElementById('quoteFinalAmountSubtitle');
    if (subtitleEl) {
        const perWattOn = document.getElementById('priceMode')
            && document.getElementById('priceMode').value === 'perWatt'
            && salesAccessLevel() !== '';
        const perWattRate = perWattOn ? parseFloat(document.getElementById('perWattRate').value) : 0;
        subtitleEl.textContent = perWattRate > 0
            ? `₹${perWattRate} per watt · GST included`
            : 'System price, GST included';
    }
    if (!pocketEl) return;
    if (availLoan !== 'yes' || !loanData) {
        pocketEl.style.display = 'none';
        pocketEl.innerHTML = '';
        return;
    }
    const tenureText = loanData.repayMode === 'sameEmi' && loanData.actualMonths < loanData.selectedMonths
        ? `${formatTenure(loanData.actualMonths)} instead of ${formatTenure(loanData.selectedMonths)}`
        : formatTenure(loanData.actualMonths);
    pocketEl.style.display = 'grid';
    pocketEl.innerHTML = `
        <div class="summary-pocket-row"><span>Pay now</span><strong>${formatCurrency(loanData.upfrontCash)}</strong></div>
        <div class="summary-pocket-row"><span>Then EMI</span><strong>${formatCurrency(loanData.emi)}/month</strong></div>
        <div class="summary-pocket-note">${loanData.loanTypeLabel} · ${loanData.repayModeLabel} · ${tenureText} · ${formatLoanRate(loanData)}</div>
    `;
}

function showLoanDetails(finalAmount) {
    const availLoan = document.getElementById('availLoan').value;
    const subsidyEligible = !isNonDcrOnly();
    const availStateSubsidy = subsidyEligible && document.getElementById('availStateSubsidy').value === 'yes';
    const loanDuration = parseInt(document.getElementById('loanDuration').value) || 10;
    const loanType = (document.getElementById('loanType') || {}).value || 'upto2l';
    const repayMode = (document.getElementById('subsidyRepay') || {}).value || 'lowerEmi';
    const loanDetailsDiv = document.getElementById('loanDetails');
    const systemSize = parseFloat(document.getElementById('systemSize').value) || 3;
    lastQuotedFinalAmount = finalAmount;
    
    if (availLoan !== 'yes') {
        loanDetailsDiv.style.display = 'none';
        renderQuotePocketSummary(null, 'no');
        return;
    }
    
    // Get monthly consumption from bill input
    const monthlyBill = parseFloat(document.getElementById('monthlyBill').value) || 0;
    const freeUnits = document.getElementById('freeUnits').value === 'yes';
    const monthlyConsumption = monthlyBill > 0 ? calculateUnitsFromBill(monthlyBill, freeUnits) : 0;
    
    loanConfig.loanTenureMonths = loanDuration * 12;
    const loanData = calculateLoanDetails(finalAmount, systemSize, availStateSubsidy, monthlyConsumption, loanType, subsidyEligible, repayMode);
    const years = (loanData.actualMonths / 12).toFixed(1);
    const pocketNote = loanData.upfrontCash > 0
        ? `${formatCurrency(loanData.upfrontCash)} cash now, plus ${formatCurrency(loanData.emiPrincipal)} left on the loan`
        : `${formatCurrency(loanData.emiPrincipal)} left on the loan`;
    const govtCoversEmi = loanData.effectiveCost < 0;
    const netMonthlyLabel = govtCoversEmi
        ? 'Left after EMI (govt money − EMI)'
        : 'You actually pay (EMI − govt money)';
    const netMonthlyValue = govtCoversEmi
        ? `${formatCurrency(Math.abs(loanData.effectiveCost))}/month comes back`
        : `${formatCurrency(loanData.effectiveCost)}/month`;
    
    let summaryHTML = `
        <div class="loan-pocket">
            <h4>Customer pays from pocket</h4>
            <div class="loan-pocket-row"><span>Pay now</span><strong>${formatCurrency(loanData.upfrontCash)}</strong></div>
            <div class="loan-pocket-note">${loanData.upfrontCash > 0 ? 'Cash. This part is not on the loan.' : 'No cash upfront. The whole balance stays on the loan.'}</div>
            <div class="loan-pocket-row"><span>Then EMI</span><strong>${formatCurrency(loanData.emi)}/month</strong></div>
            <div class="loan-pocket-note">${loanData.actualMonths < loanData.selectedMonths ? `Same EMI · finishes in ${formatTenure(loanData.actualMonths)}, not ${formatTenure(loanData.selectedMonths)}` : loanData.subsidyApplied ? `Lower EMI · tenure stays ${formatTenure(loanData.actualMonths)}` : `Tenure stays ${formatTenure(loanData.actualMonths)}`} · ${formatLoanRate(loanData)}</div>
            <div class="loan-pocket-row total"><span>Total from pocket</span><strong>${formatCurrency(loanData.totalFromPocket)}</strong></div>
            <div class="loan-pocket-note" style="margin-bottom: 0;">${pocketNote}</div>
        </div>
        <div class="loan-how">${loanHowItWorks(loanData)}</div>
        <table style="width: 100%; font-size: 0.9em; border-collapse: collapse;">
            <tr><td style="padding: 4px 0;">System cost</td><td style="text-align: right; font-weight: 600;">${formatCurrency(loanData.systemCost)}</td></tr>
            <tr><td style="padding: 4px 0;">Loan taken (${loanData.loanTypeLabel})</td><td style="text-align: right;">${formatCurrency(loanData.sanctionedLoan)}</td></tr>
            ${loanData.centerSubsidy > 0 ? `<tr><td style="padding: 4px 0;">Center subsidy, credited to loan</td><td style="text-align: right; color: green;">− ${formatCurrency(loanData.centerSubsidy)}</td></tr>` : ''}
            ${loanData.stateSubsidy > 0 ? `<tr><td style="padding: 4px 0;">State subsidy, credited to loan</td><td style="text-align: right; color: green;">− ${formatCurrency(loanData.stateSubsidy)}</td></tr>` : ''}
            <tr style="border-top: 1px solid #ccc;"><td style="padding: 4px 0; font-weight: 600;">Balance for EMI</td><td style="text-align: right; font-weight: 600;">${formatCurrency(loanData.emiPrincipal)}</td></tr>
            <tr><td style="padding: 4px 0;">Interest rate</td><td style="text-align: right;">${formatLoanRate(loanData)}</td></tr>
            <tr><td style="padding: 4px 0;">EMI (${loanData.actualMonths} months)</td><td style="text-align: right; font-weight: 600; color: #e67e22;">${formatCurrency(loanData.emi)}/month</td></tr>
            <tr><td style="padding: 4px 0;">Tenure</td><td style="text-align: right;">${loanData.actualMonths < loanData.selectedMonths ? `${formatTenure(loanData.actualMonths)} (was ${formatTenure(loanData.selectedMonths)})` : formatTenure(loanData.actualMonths)}</td></tr>
            <tr><td style="padding: 4px 0;">Interest over ${years} years</td><td style="text-align: right;">${formatCurrency(loanData.totalInterest)}</td></tr>
            <tr><td style="padding: 4px 0; font-weight: 600;">Pay now (cash)</td><td style="text-align: right; font-weight: 700; color: #c0392b;">${formatCurrency(loanData.upfrontCash)}</td></tr>
            <tr style="border-top: 1px solid #ccc;"><td style="padding: 4px 0;">Units generated/month</td><td style="text-align: right;">${loanData.monthlyUnitsGenerated} units</td></tr>
            <tr><td style="padding: 4px 0;">Units used by customer</td><td style="text-align: right;">${loanData.monthlyConsumption} units</td></tr>
            <tr><td style="padding: 4px 0;">Excess units sold to govt</td><td style="text-align: right; color: #00895e;">${loanData.leftoverUnits} units</td></tr>
            <tr><td style="padding: 4px 0;">Money from govt (₹3.26/unit)</td><td style="text-align: right; color: #00895e; font-weight: 600;">${formatCurrency(loanData.monthlyGovtBuyback)}/month</td></tr>
            <tr style="border-top: 1px solid #ccc; background: ${govtCoversEmi ? '#f0fff4' : '#fff5f0'};"><td style="padding: 6px 0; font-weight: 600;">${netMonthlyLabel}</td><td style="text-align: right; font-weight: 700; font-size: 1.1em; color: ${govtCoversEmi ? '#00895e' : '#e67e22'};">${netMonthlyValue}</td></tr>
            <tr><td style="padding: 4px 0;">Payback period</td><td style="text-align: right; font-weight: 600;">${loanData.paybackYears} years</td></tr>
            <tr><td style="padding: 4px 0;">30-year net savings</td><td style="text-align: right; color: #00895e; font-weight: 600;">${formatCurrency(loanData.netSavings30Years)}</td></tr>
        </table>
    `;
    
    document.getElementById('loanSummaryContent').innerHTML = summaryHTML;
    document.getElementById('loanChart').innerHTML = renderLoanChart(loanData);
    renderQuotePocketSummary(loanData, 'yes');
    loanDetailsDiv.style.display = 'block';
}

function refreshLoanDetails() {
    if (lastQuotedFinalAmount == null) return;
    showLoanDetails(lastQuotedFinalAmount);
}

// A brand can switch off a panel technology it has no stock of ("available": false)
function isPanelTypeAvailable(panelBrand, panelType) {
    const techKey = panelType === 'monoperc_bifacial' ? 'monoperc' : 'topcon';
    const brandConfig = (rates.solarPanels && rates.solarPanels[panelBrand]) || {};
    return !(brandConfig[techKey] && brandConfig[techKey].available === false);
}

// Show only the panel types this brand has, and move off one it does not
function syncPanelTypeOptions() {
    const select = document.getElementById('panelType');
    const panelBrand = document.getElementById('panelBrand').value;
    const options = Array.from(select.options);
    options.forEach(option => {
        const available = isPanelTypeAvailable(panelBrand, option.value);
        option.disabled = !available;
        option.hidden = !available;
    });
    if (!isPanelTypeAvailable(panelBrand, select.value)) {
        const firstAvailable = options.find(option => !option.disabled);
        if (firstAvailable) select.value = firstAvailable.value;
    }
}

// Available wattages for the selected brand + panel technology.
// DCR / Non-DCR can carry its own list; otherwise (and for mixed) the shared list is used.
function getBrandCapacityConfig(panelBrand, panelType, panelCategory) {
    const techKey = panelType === 'monoperc_bifacial' ? 'monoperc' : 'topcon';
    const brandConfig = (rates.solarPanels && rates.solarPanels[panelBrand]) || rates.solarPanels.ina;
    const tech = brandConfig[techKey] || {};
    const categoryCapacities = tech[panelCategory] && tech[panelCategory].capacities;
    const listed = Array.isArray(categoryCapacities) && categoryCapacities.length
        ? categoryCapacities
        : tech.capacities;
    const capacities = Array.isArray(listed) && listed.length
        ? listed
        : (techKey === 'topcon' ? [600, 610, 615, 620] : [540, 545, 550]);
    const defaultCapacity = capacities.includes(tech.defaultCapacity)
        ? tech.defaultCapacity
        : capacities[0];
    return { capacities, defaultCapacity, techKey };
}

function isKitBrand(panelBrand) {
    const brandConfig = rates && rates.solarPanels && rates.solarPanels[panelBrand];
    return !!(brandConfig && brandConfig.kitBased);
}

function isKitPricePending(panelBrand) {
    const brandConfig = rates && rates.solarPanels && rates.solarPanels[panelBrand];
    if (!brandConfig || !brandConfig.kitBased) return false;
    if (brandConfig.kitPricePending) return true;
    const catalog = getKitCatalog(panelBrand);
    return !catalog || !((catalog.skus || []).length);
}

function getKitCatalog(panelBrand) {
    const brandConfig = (rates.solarPanels && rates.solarPanels[panelBrand]) || {};
    if (brandConfig.kitPricePending) return null;
    const key = brandConfig.kitCatalog || panelBrand;
    return (rates.kits && rates.kits[key]) || null;
}

function normalizePhase(phaseType) {
    return (phaseType === '3phase' || phaseType === '3ph') ? '3ph' : '1ph';
}

const STANDARD_SYSTEM_SIZES = Array.from({ length: 48 }, (_, i) => i + 3);

function findKitById(brand, kitId) {
    if (!kitId) return null;
    const catalog = getKitCatalog(brand);
    return ((catalog && catalog.skus) || []).find(sku => sku.id === kitId) || null;
}

function listKitsForForm() {
    const brand = document.getElementById('panelBrand').value;
    const catalog = getKitCatalog(brand);
    if (!catalog) return [];

    const systemType = document.getElementById('systemType').value;
    const category = document.getElementById('panelCategory').value === 'nonDcr' ? 'nonDcr' : 'dcr';
    let list = (catalog.skus || []).filter(sku => sku.systemType === systemType && sku.category === category);

    if (!list.length && systemType === 'hybrid') {
        list = (catalog.skus || []).filter(sku => sku.systemType === 'hybrid');
    }

    list = list.filter(sku => sku.dcKw <= 50.5);
    return list;
}

function uniqueKitCapacities(kits) {
    const seen = [];
    (kits || []).forEach(sku => {
        if (!seen.some(dc => Math.abs(dc - sku.dcKw) < 0.001)) seen.push(sku.dcKw);
    });
    return seen.sort((a, b) => a - b);
}

function kitInverterLabel(sku) {
    let label = `${sku.inverterKw} kW ${sku.phase === '3ph' ? '3 Phase' : '1 Phase'}`;
    if (sku.inverterLabel) label = `${sku.inverterLabel} · ${label}`;
    if (sku.batteryKwh) label += ` · ${sku.batteryKwh} kWh battery`;
    return label;
}

function findMatchingKit({ brand, systemType, category, phase, systemSize, inverterKw, ignoreInverter, kitId }) {
    if (kitId) {
        const byId = findKitById(brand, kitId);
        if (byId) return byId;
    }

    const catalog = getKitCatalog(brand);
    if (!catalog) return null;

    const systemTypeKey = (rates.systemTypes && rates.systemTypes[systemType]) ? systemType : 'ongrid';
    const cat = category === 'nonDcr' ? 'nonDcr' : 'dcr';
    let list = (catalog.skus || []).filter(sku => sku.systemType === systemTypeKey && sku.category === cat);

    if (!list.length && systemTypeKey === 'hybrid') {
        list = (catalog.skus || []).filter(sku => sku.systemType === 'hybrid');
    }
    if (!list.length) return null;

    const phaseKey = normalizePhase(phase);
    const size = parseFloat(systemSize) || 0;
    const exactSize = list.filter(sku => Math.abs(sku.dcKw - size) < 0.001);
    if (exactSize.length) {
        const samePhaseExact = exactSize.filter(sku => sku.phase === phaseKey);
        list = samePhaseExact.length ? samePhaseExact : exactSize;
    } else {
        const samePhase = list.filter(sku => sku.phase === phaseKey);
        if (samePhase.length) list = samePhase;
    }

    const inv = parseFloat(inverterKw);
    if (!ignoreInverter && inv) {
        const invMatch = list.filter(sku => Math.abs(sku.inverterKw - inv) < 0.05);
        if (invMatch.length) list = invMatch;
    }

    list = list.slice().sort((a, b) => {
        const da = Math.abs(a.dcKw - size);
        const db = Math.abs(b.dcKw - size);
        if (da !== db) return da - db;
        return Math.abs(a.inverterKw - (inv || size)) - Math.abs(b.inverterKw - (inv || size));
    });
    return list[0];
}

function kitFromForm(ignoreInverter) {
    if (!rates) return null;
    const brand = document.getElementById('panelBrand').value;
    if (!isKitBrand(brand)) return null;
    const kitSku = document.getElementById('kitSku');
    return findMatchingKit({
        brand,
        systemType: document.getElementById('systemType').value,
        category: document.getElementById('panelCategory').value,
        phase: document.getElementById('phaseType').value,
        systemSize: document.getElementById('systemSize').value,
        inverterKw: document.getElementById('inverterCapacity').value,
        kitId: kitSku && kitSku.value,
        ignoreInverter
    });
}

function kitIncludes(kit, item) {
    return !!(kit && Array.isArray(kit.includes) && kit.includes.indexOf(item) !== -1);
}

function phaseKeyFrom(phaseType) {
    return (phaseType === '3phase' || phaseType === '3ph') ? '3ph' : '1ph';
}

function dcCableSpec(systemKw) {
    const comp = (rates && rates.components && rates.components.dcWire) || {};
    const bands = comp.byCapacity || [];
    const band = bands.find(item => systemKw <= item.maxKw) || bands[bands.length - 1];
    if (!band) {
        return {
            size: comp.size || '1 core 4 sq mm',
            spec: '1C x 4 SQmm Copper',
            displayName: comp.displayName || 'DC Wire - Polycab Copper 1 Core 4 Sq mm',
            ratePerMeter: comp.ratePerMeter || 0
        };
    }
    return { ...band, ratePerMeter: comp.ratePerMeter || 0 };
}

function acCableSpec(systemKw, phaseType) {
    const comp = (rates && rates.components && rates.components.acWire) || {};
    const phase = phaseKeyFrom(phaseType);
    const priced = (comp.pricing && comp.pricing[phase]) || {};
    if (phase === '3ph' && systemKw >= 10 && comp.byCapacity && comp.byCapacity.length) {
        const band = comp.byCapacity.find(item => systemKw <= item.maxKw) || comp.byCapacity[comp.byCapacity.length - 1];
        return { ...band, ratePerMeter: priced.ratePerMeter || 0 };
    }
    return {
        size: priced.size || '2 core 6 sq mm ALU',
        spec: priced.spec || (phase === '3ph' ? '4C x 10 SQmm Copper' : '2C x 6 SQmm Aluminium'),
        displayName: (comp.displayName && comp.displayName[phase]) || 'AC Armoured Cable',
        ratePerMeter: priced.ratePerMeter || 0
    };
}

function kitIncludeLabel(includes) {
    const labels = {
        panels: 'modules',
        inverter: 'inverter',
        acdb: 'ACDB',
        dcdb: 'DCDB',
        earthing1mtr: 'earthing rods',
        chemicalBags: 'chemical bag',
        lightningArrester: 'LA',
        dcWire: 'DC wire',
        mc4Connector: 'MC4',
        battery: 'lithium battery'
    };
    return (includes || []).map(key => labels[key] || key).join(', ');
}

function setInverterFieldMode(kitBased) {
    const hint = document.getElementById('inverterCapacityHint');
    if (!hint) return;
    hint.textContent = kitBased
        ? 'Only the inverter sizes sold with this kit capacity'
        : 'All inverter sizes from the rate list. Default is the matching kW, phase, and lowest MPPT';
}

function listBrandInverterTiers() {
    return listInverterTiers(
        document.getElementById('systemType').value,
        document.getElementById('inverterBrand').value
    );
}

function listInverterTiers(systemType, brand) {
    const config = ((rates.inverters || {})[systemType] || {})[brand] || {};
    const tiers = config.pricingTiers || {};
    const rows = [];

    Object.entries(tiers).forEach(([key, tier]) => {
        const kwMatch = String(key).match(/^(\d+\.?\d*)/);
        const kw = parseFloat(tier.kw != null ? tier.kw : (kwMatch && kwMatch[1]));
        if (!kw) return;
        const phaseLabel = tier.phase === '3Ph' ? '3 Phase' : (tier.phase === '1Ph' ? '1 Phase' : '');
        rows.push({
            key,
            kw,
            mppt: tier.mppt,
            phase: tier.phase || '',
            label: `${kw} kW${phaseLabel ? ` ${phaseLabel}` : ''}${tier.mppt ? ` · ${tier.mppt} MPPT` : ''}`
        });
    });

    rows.sort((a, b) => a.kw - b.kw || (a.mppt || 0) - (b.mppt || 0) || String(a.phase).localeCompare(String(b.phase)));
    return rows;
}

function applySelectedInverterTier() {
    const select = document.getElementById('inverterCapacityKit');
    const hidden = document.getElementById('inverterCapacity');
    const keyInput = document.getElementById('inverterTierKey');
    const selected = select && select.selectedOptions[0];
    if (!selected) return;
    if (hidden) hidden.value = selected.dataset.kw || selected.value;
    if (keyInput) keyInput.value = selected.value || '';
}

function inverterSpecLabel(inverterConfig, capacityKw, tierKey) {
    const tier = inverterConfig && inverterConfig.pricingTiers && inverterConfig.pricingTiers[tierKey];
    if (!tier) return `${capacityKw}kW`;
    const kwMatch = String(tierKey).match(/^(\d+\.?\d*)/);
    const kw = tier.kw != null ? tier.kw : (kwMatch ? kwMatch[1] : capacityKw);
    const bits = [`${kw}kW`];
    if (tier.phase) bits.push(tier.phase);
    if (tier.mppt) bits.push(`${tier.mppt} MPPT`);
    return bits.join(' · ');
}

function defaultInverterTier(tiers, systemSize, phaseKey) {
    const phaseLabel = phaseKey === '3ph' ? '3Ph' : '1Ph';
    const samePhase = tiers.filter(tier => !tier.phase || tier.phase === phaseLabel);
    const pool = samePhase.length ? samePhase : tiers;
    const exact = pool.filter(tier => tier.kw === systemSize);
    let candidates = exact;
    if (!candidates.length) {
        const closestKw = pool.slice().sort((a, b) => (
            Math.abs(a.kw - systemSize) - Math.abs(b.kw - systemSize) || (a.mppt || 0) - (b.mppt || 0)
        ))[0];
        if (closestKw) candidates = pool.filter(tier => tier.kw === closestKw.kw);
    }
    return candidates.slice().sort((a, b) => (a.mppt || 0) - (b.mppt || 0) || String(a.key).localeCompare(String(b.key)))[0];
}

// From 6 kW up the connection is 3 phase, so choosing such a size selects 3 phase.
// Going back below 6 kW restores the phase this replaced, unless one was picked since.
const THREE_PHASE_FROM_KW = 6;
let phaseBeforeAutoSwitch = null;

function applyDefaultPhaseForSize() {
    const phaseSelect = document.getElementById('phaseType');
    const systemSize = parseFloat(document.getElementById('systemSize').value) || 0;

    if (systemSize < THREE_PHASE_FROM_KW) {
        if (phaseBeforeAutoSwitch !== null) phaseSelect.value = phaseBeforeAutoSwitch;
        phaseBeforeAutoSwitch = null;
        return;
    }

    // Leave the phase alone when the selected inverter brand has no 3 phase model
    const hasThreePhaseModel = listBrandInverterTiers().some(tier => tier.phase === '3Ph');
    if (hasThreePhaseModel && phaseSelect.value !== '3ph') {
        phaseBeforeAutoSwitch = phaseSelect.value;
        phaseSelect.value = '3ph';
    }
}

function fillStandardInverterOptions() {
    const select = document.getElementById('inverterCapacityKit');
    const hidden = document.getElementById('inverterCapacity');
    const keyInput = document.getElementById('inverterTierKey');
    if (!select || isKitBrand(document.getElementById('panelBrand').value)) return;

    const systemSize = parseFloat(document.getElementById('systemSize').value) || 3;
    const phaseKey = normalizePhase(document.getElementById('phaseType').value);
    const previousKw = hidden ? parseFloat(hidden.value) : NaN;
    const tiers = listBrandInverterTiers();
    const kitSkuInput = document.getElementById('kitSku');
    if (kitSkuInput) kitSkuInput.value = '';

    select.innerHTML = '';
    if (!tiers.length) {
        STANDARD_SYSTEM_SIZES.forEach(kw => {
            const option = document.createElement('option');
            option.value = String(kw);
            option.dataset.kw = String(kw);
            option.textContent = `${kw} kW`;
            select.appendChild(option);
        });
        const keep = Math.round(Number.isFinite(previousKw) ? previousKw : systemSize);
        select.value = STANDARD_SYSTEM_SIZES.indexOf(keep) !== -1 ? String(keep) : String(systemSize);
        if (hidden) hidden.value = select.value;
        if (keyInput) keyInput.value = '';
        return;
    }

    tiers.forEach(tier => {
        const option = document.createElement('option');
        option.value = tier.key;
        option.dataset.kw = String(tier.kw);
        option.dataset.phase = tier.phase || '';
        option.dataset.mppt = tier.mppt != null ? String(tier.mppt) : '';
        option.textContent = tier.label;
        select.appendChild(option);
    });

    const chosen = defaultInverterTier(tiers, systemSize, phaseKey) || tiers[0];
    select.value = chosen.key;
    applySelectedInverterTier();
}

function fillStandardSystemSizes(preferred) {
    const select = document.getElementById('systemSize');
    if (!select) return;
    const keep = parseFloat(preferred || select.value) || 3;
    select.innerHTML = '';
    STANDARD_SYSTEM_SIZES.forEach(kw => {
        const option = document.createElement('option');
        option.value = String(kw);
        option.textContent = `${kw} kW`;
        select.appendChild(option);
    });
    select.value = STANDARD_SYSTEM_SIZES.indexOf(Math.round(keep)) !== -1 ? String(Math.round(keep)) : '3';
    delete select.dataset.kitMode;
    const hint = document.getElementById('systemSizeHint');
    if (hint) hint.textContent = 'Select system capacity from 3kW to 50kW';
}

function applySelectedKitSku() {
    const brand = document.getElementById('panelBrand').value;
    const invSelect = document.getElementById('inverterCapacityKit');
    const kit = findKitById(brand, invSelect && invSelect.value) || kitFromForm(false);
    const kitSkuInput = document.getElementById('kitSku');
    if (kitSkuInput) kitSkuInput.value = kit ? kit.id : '';
    if (!kit) return;

    const inverterCap = document.getElementById('inverterCapacity');
    if (inverterCap) inverterCap.value = kit.inverterKw;

    const phaseSelect = document.getElementById('phaseType');
    if (phaseSelect && phaseSelect.value !== kit.phase) {
        phaseSelect.value = kit.phase;
        phaseBeforeAutoSwitch = null;
    }

    const panelTypeSelect = document.getElementById('panelType');
    if (panelTypeSelect) panelTypeSelect.value = 'topcon_bifacial';

    const capacitySelect = document.getElementById('panelCapacity');
    if (capacitySelect) {
        const hasWatt = Array.from(capacitySelect.options).some(opt => Number(opt.value) === kit.panelWatt);
        if (!hasWatt) {
            const option = document.createElement('option');
            option.value = kit.panelWatt;
            option.textContent = `${kit.panelWatt}W`;
            capacitySelect.appendChild(option);
        }
        capacitySelect.value = String(kit.panelWatt);
    }

    const kitHint = document.getElementById('kitBrandHint');
    if (kitHint) {
        kitHint.textContent = `Kit — ${kit.panels} × ${kit.panelWatt}W (${kit.dcKw} kW) + ${kitInverterLabel(kit)}. Includes ${kitIncludeLabel(kit.includes)}. Extra BOS is added on top.`;
    }

    updateInverterBrands();
    resetPanelCountAdjustment();
    updatePanelCount();
}

function syncKitInverterOptions() {
    const invSelect = document.getElementById('inverterCapacityKit');
    if (!invSelect) return;

    const kits = listKitsForForm();
    const dc = parseFloat(document.getElementById('systemSize').value);
    const forSize = kits.filter(sku => Math.abs(sku.dcKw - dc) < 0.001);
    const previous = invSelect.value;

    invSelect.innerHTML = '';
    if (!forSize.length) {
        const pending = document.createElement('option');
        pending.value = '';
        pending.textContent = 'To be updated';
        invSelect.appendChild(pending);
        const hidden = document.getElementById('inverterCapacity');
        if (hidden) hidden.value = '';
        const kitSkuInput = document.getElementById('kitSku');
        if (kitSkuInput) kitSkuInput.value = '';
        return;
    }
    forSize.forEach(sku => {
        const option = document.createElement('option');
        option.value = sku.id;
        option.textContent = kitInverterLabel(sku);
        invSelect.appendChild(option);
    });

    if (Array.from(invSelect.options).some(opt => opt.value === previous)) {
        invSelect.value = previous;
    }
    applySelectedKitSku();
}

function syncKitCapacityOptions() {
    const sizeSelect = document.getElementById('systemSize');
    if (!sizeSelect) return;

    const kits = listKitsForForm();
    const capacities = uniqueKitCapacities(kits);
    const previous = parseFloat(sizeSelect.value);
    sizeSelect.innerHTML = '';
    sizeSelect.dataset.kitMode = '1';

    if (!capacities.length) {
        const pending = document.createElement('option');
        pending.value = '';
        pending.textContent = 'To be updated';
        sizeSelect.appendChild(pending);
        sizeSelect.value = '';
        const hint = document.getElementById('systemSizeHint');
        if (hint) hint.textContent = 'Kit prices to be updated for this brand';
        syncKitInverterOptions();
        return;
    }

    capacities.forEach(dc => {
        const matches = kits.filter(sku => Math.abs(sku.dcKw - dc) < 0.001);
        const sample = matches[0];
        const phases = [...new Set(matches.map(sku => sku.phase))];
        const phaseNote = phases.length === 1
            ? (phases[0] === '3ph' ? ' · 3 Phase' : ' · 1 Phase')
            : '';
        const option = document.createElement('option');
        option.value = String(dc);
        option.textContent = sample
            ? `${dc} kW · ${sample.panels} × ${sample.panelWatt}W${phaseNote}`
            : `${dc} kW`;
        sizeSelect.appendChild(option);
    });

    const match = capacities.find(dc => Math.abs(dc - previous) < 0.001);
    if (match != null) {
        sizeSelect.value = String(match);
    } else if (capacities.length) {
        const closest = capacities.slice().sort((a, b) => Math.abs(a - previous) - Math.abs(b - previous))[0];
        sizeSelect.value = String(closest);
    }

    const hint = document.getElementById('systemSizeHint');
    if (hint) hint.textContent = 'All kit DC sizes for this brand and DCR. Phase follows the selected kit.';

    syncKitInverterOptions();
}

function updateKitMode(options) {
    if (!rates) return;

    const refreshSizes = !options || options.refreshSizes !== false;
    const brand = document.getElementById('panelBrand').value;
    const kitHint = document.getElementById('kitBrandHint');
    const categorySelect = document.getElementById('panelCategory');
    const mixedOption = categorySelect && Array.from(categorySelect.options).find(opt => opt.value === 'mixed');
    const minusBtn = document.getElementById('panelCountMinus');
    const plusBtn = document.getElementById('panelCountPlus');
    const kitBased = isKitBrand(brand);

    if (mixedOption) mixedOption.disabled = kitBased;
    if (kitBased && categorySelect && categorySelect.value === 'mixed') {
        categorySelect.value = 'dcr';
        updateMixedSplitVisibility(false);
    }

    if (minusBtn) minusBtn.disabled = kitBased;
    if (plusBtn) plusBtn.disabled = kitBased;

    if (!kitBased) {
        if (kitHint) kitHint.textContent = 'Select brand first. Capacity options then match what that brand sells.';
        restoreNonKitSelectors();
        return;
    }

    const brandConfig = rates.solarPanels[brand] || {};
    if (isKitPricePending(brand)) {
        if (kitHint) {
            kitHint.textContent = `${brandConfig.name || 'This brand'} kit prices are to be updated. Only Tata kits have live prices.`;
        }
        setInverterFieldMode(true);
        if (refreshSizes) syncKitCapacityOptions();
        else syncKitInverterOptions();
        const inverterSelect = document.getElementById('inverterBrand');
        if (inverterSelect) {
            inverterSelect.innerHTML = '';
            const option = document.createElement('option');
            option.value = '';
            option.textContent = 'To be updated';
            inverterSelect.appendChild(option);
            inverterSelect.value = '';
        }
        const invHint = document.getElementById('inverterBrandHint');
        if (invHint) invHint.textContent = 'Kit inverter list will appear when this brand’s prices are added';
        return;
    }

    setInverterFieldMode(true);
    if (refreshSizes) syncKitCapacityOptions();
    else syncKitInverterOptions();
}

function restoreNonKitSelectors() {
    const sizeSelect = document.getElementById('systemSize');
    const leavingKit = !!(sizeSelect && sizeSelect.dataset.kitMode === '1');
    if (leavingKit) {
        fillStandardSystemSizes(sizeSelect.value);
    }
    setInverterFieldMode(false);
    const kitSkuInput = document.getElementById('kitSku');
    if (kitSkuInput) kitSkuInput.value = '';
    const inverterSelect = document.getElementById('inverterBrand');
    if (inverterSelect && (inverterSelect.value === 'kit' || !inverterSelect.value || (inverterSelect.options.length === 1 && (inverterSelect.options[0].value === 'kit' || inverterSelect.options[0].value === '')))) {
        updateInverterBrands();
    }
    if (leavingKit) applyDefaultPhaseForSize();
    fillStandardInverterOptions();
}

// Function to update panel capacity options based on brand, panel type and DCR / Non-DCR
function updatePanelCapacityByType(options) {
    syncPanelTypeOptions();
    const panelType = document.getElementById('panelType').value;
    const panelBrand = document.getElementById('panelBrand').value;
    const panelCategory = document.getElementById('panelCategory').value;
    const panelCapacitySelect = document.getElementById('panelCapacity');
    const previousWatt = parseInt(panelCapacitySelect.value, 10);
    const { capacities, defaultCapacity } = getBrandCapacityConfig(panelBrand, panelType, panelCategory);
    const systemSize = parseFloat(document.getElementById('systemSize').value) || 0;
    const sizeAwareDefault = panelBrand === 'waree' && capacities.includes(defaultCapacity)
        ? defaultCapacity
        : (bestWattageForSize(capacities, systemSize) || defaultCapacity);
    
    panelCapacitySelect.innerHTML = '';
    
    const keepPrevious = options && options.keepSelection && capacities.includes(previousWatt);
    const selectedWatt = keepPrevious
        ? previousWatt
        : (capacities.includes(sizeAwareDefault) ? sizeAwareDefault : defaultCapacity);
    
    capacities.forEach(watt => {
        const option = document.createElement('option');
        option.value = watt;
        option.textContent = `${watt}W`;
        if (watt === selectedWatt) option.selected = true;
        panelCapacitySelect.appendChild(option);
    });
    
    resetPanelCountAdjustment();
    updatePanelCount();
}

// Legacy function - now delegates to updatePanelCapacityByType
function updatePanelCapacityOptions() {
    updatePanelCapacityByType();
}

// Populate inverter brands for the selected system type
function updateInverterBrands() {
    const systemType = document.getElementById('systemType').value;
    const select = document.getElementById('inverterBrand');
    const brands = rates.inverters[systemType] || {};
    const previous = select.value;
    const panelBrand = document.getElementById('panelBrand').value;
    const catalog = isKitBrand(panelBrand) ? getKitCatalog(panelBrand) : null;
    
    select.innerHTML = '';

    if (catalog) {
        const option = document.createElement('option');
        option.value = 'kit';
        option.textContent = catalog.inverterLabel || 'Kit inverter';
        select.appendChild(option);
        select.value = 'kit';
        document.getElementById('inverterBrandHint').textContent =
            'Inverter is included in the kit (Eastman / Goodwe / Solis / Sofar / Solax / Foxx)';
        return;
    }

    Object.keys(brands).forEach(key => {
        const option = document.createElement('option');
        option.value = key;
        option.textContent = brands[key].name;
        select.appendChild(option);
    });
    
    // Keep the current brand selected when it also exists for the new system type
    if (brands[previous]) select.value = previous;
    
    const typeConfig = rates.systemTypes[systemType];
    document.getElementById('inverterBrandHint').textContent =
        `${typeConfig ? typeConfig.name : 'On-Grid'} inverter pricing`;
    fillStandardInverterOptions();
}

function getBatteryChemistryConfig(key) {
    const chemistries = rates.batteryChemistries || {};
    return chemistries[key] || { name: 'Lead-Acid' };
}

function getBatteriesForChemistry(chemistry) {
    return Object.entries(rates.batteries || {}).filter(([, config]) =>
        (config.chemistry || 'lead_acid') === chemistry
    );
}

// Battery kWh is the nameplate rating: AH × V / 1000
function batteryKwh(ah, voltage, quantity) {
    const kwh = (ah * voltage * (quantity || 1)) / 1000;
    return Math.round(kwh * 100) / 100;
}

function batteryOptionLabel(opt) {
    const kwh = batteryKwh(opt.ah, opt.voltage, 1);
    return opt.model ? `${opt.label} · ${opt.model} (${kwh} kWh)` : `${opt.label} (${kwh} kWh)`;
}

// Populate chemistry, brand, and capacity pickers, and show/hide the battery section
function updateBatteryOptions(resetBrand) {
    const backupRequired = document.getElementById('batteryBackup').value === 'yes';
    const chemistrySelect = document.getElementById('batteryChemistry');
    const brandSelect = document.getElementById('batteryBrand');
    const optionSelect = document.getElementById('batteryOption');
    
    document.getElementById('batteryOptionsGroup').style.display = backupRequired ? 'block' : 'none';
    
    const defaultChemistries = {
        lead_acid: { name: 'Lead-Acid' },
        lithium_ion: { name: 'Lithium-Ion (LiFePO4)' }
    };
    const chemistries = rates.batteryChemistries || defaultChemistries;
    
    if (chemistrySelect && (resetBrand || !chemistrySelect.options.length)) {
        const previousChem = chemistrySelect.value;
        chemistrySelect.innerHTML = '';
        Object.entries(chemistries).forEach(([key, config]) => {
            const option = document.createElement('option');
            option.value = key;
            option.textContent = config.name;
            chemistrySelect.appendChild(option);
        });
        if (previousChem && chemistries[previousChem]) chemistrySelect.value = previousChem;
    }
    
    const chemistry = (chemistrySelect && chemistrySelect.value) || 'lead_acid';
    const brands = getBatteriesForChemistry(chemistry);
    
    const previousBrand = brandSelect.value;
    brandSelect.innerHTML = '';
    brands.forEach(([key, config]) => {
        const option = document.createElement('option');
        option.value = key;
        option.textContent = config.name;
        brandSelect.appendChild(option);
    });
    if (brands.some(([key]) => key === previousBrand)) brandSelect.value = previousBrand;
    
    const brandConfig = rates.batteries[brandSelect.value] || (brands[0] && brands[0][1]);
    const previousOption = optionSelect.value;
    
    optionSelect.innerHTML = '';
    ((brandConfig && brandConfig.options) || []).forEach(opt => {
        const option = document.createElement('option');
        option.value = opt.id;
        option.textContent = batteryOptionLabel(opt);
        optionSelect.appendChild(option);
    });
    
    const stillAvailable = ((brandConfig && brandConfig.options) || []).some(o => o.id === previousOption);
    if (stillAvailable) optionSelect.value = previousOption;
    
    updateBatteryTotalHint();
    updateBatteryInverterOptions(resetBrand);
}

// On-grid + battery backup needs a separate inverter for the battery bank
function updateBatteryInverterOptions(resetBrand) {
    const group = document.getElementById('batteryInverterGroup');
    if (!group || !rates.batteryInverters) return;
    
    const backupRequired = document.getElementById('batteryBackup').value === 'yes';
    const isOnGrid = document.getElementById('systemType').value === 'ongrid';
    const show = backupRequired && isOnGrid;
    
    group.style.display = show ? 'block' : 'none';
    if (!show) return;
    
    const brandSelect = document.getElementById('batteryInverterBrand');
    const optionSelect = document.getElementById('batteryInverterOption');
    
    if (resetBrand || !brandSelect.options.length) {
        const previousBrand = brandSelect.value;
        brandSelect.innerHTML = '';
        Object.keys(rates.batteryInverters).forEach(key => {
            const option = document.createElement('option');
            option.value = key;
            option.textContent = rates.batteryInverters[key].name;
            brandSelect.appendChild(option);
        });
        if (rates.batteryInverters[previousBrand]) brandSelect.value = previousBrand;
    }
    
    const brandConfig = rates.batteryInverters[brandSelect.value] || Object.values(rates.batteryInverters)[0];
    const previousOption = optionSelect.value;
    
    optionSelect.innerHTML = '';
    (brandConfig.options || []).forEach(opt => {
        const option = document.createElement('option');
        option.value = opt.id;
        option.textContent = opt.label;
        optionSelect.appendChild(option);
    });
    
    const stillAvailable = (brandConfig.options || []).some(o => o.id === previousOption);
    if (stillAvailable) optionSelect.value = previousOption;
}

// Show the running battery bank total under the quantity input
function updateBatteryTotalHint() {
    const hint = document.getElementById('batteryTotalHint');
    const selected = getSelectedBattery();
    const quantity = parseInt(document.getElementById('batteryQuantity').value) || 0;
    
    if (!selected || quantity <= 0) {
        hint.textContent = 'Total capacity of the battery bank (AH × V)';
        return;
    }
    
    hint.innerHTML = `<span style="color: #00895e;">${quantity} × ${selected.label} = ${batteryKwh(selected.ah, selected.voltage, quantity)} kWh total</span>`;
}

// Resolve the currently selected battery option from the form
function getSelectedBattery() {
    const brandKey = document.getElementById('batteryBrand').value;
    const optionId = document.getElementById('batteryOption').value;
    const chemistryKey = document.getElementById('batteryChemistry')
        ? document.getElementById('batteryChemistry').value
        : 'lead_acid';
    const brandConfig = rates.batteries[brandKey];
    if (!brandConfig) return null;
    
    const option = (brandConfig.options || []).find(o => o.id === optionId);
    if (!option) return null;
    
    const chemistry = getBatteryChemistryConfig(brandConfig.chemistry || chemistryKey);
    return {
        ...option,
        brandKey,
        brandName: brandConfig.name,
        warranty: brandConfig.warranty,
        chemistryKey: brandConfig.chemistry || chemistryKey,
        chemistryName: chemistry.name
    };
}

// Nearest whole-panel count for a target capacity (floor/round/ceil, closest wins)
function nearestPanelCount(targetKW, panelWattage) {
    const targetWatts = targetKW * 1000;
    const exactPanels = targetWatts / panelWattage;
    
    const candidates = [Math.floor(exactPanels), Math.round(exactPanels), Math.ceil(exactPanels)];
    
    let best = candidates[0];
    let bestDiff = Infinity;
    candidates.forEach(count => {
        const diff = Math.abs(targetWatts - count * panelWattage);
        if (diff < bestDiff) {
            bestDiff = diff;
            best = count;
        }
    });
    
    // Ensure minimum of 1 panel
    return best < 1 ? 1 : best;
}

// Panels for each part of the system. A mixed split is counted from its total kW, so rounding
// the parts separately cannot add or drop a panel. The last part takes what is left (at least 1).
function splitPanelCounts(segments, panelWattage) {
    const counts = segments.map(s => nearestPanelCount(s.kW, panelWattage));
    if (counts.length > 1) {
        const totalKW = segments.reduce((sum, s) => sum + s.kW, 0);
        const otherPanels = counts.slice(0, -1).reduce((sum, count) => sum + count, 0);
        counts[counts.length - 1] = Math.max(1, nearestPanelCount(totalKW, panelWattage) - otherPanels);
    }
    return counts;
}

// Pick the available wattage whose nearest panel count lands closest to the requested kW
function bestWattageForSize(capacities, targetKW) {
    const watts = (capacities || []).map(w => parseInt(w, 10)).filter(w => w > 0);
    if (!watts.length) return null;
    const size = parseFloat(targetKW) || 0;
    if (size <= 0) return watts[0];
    const targetWatts = size * 1000;

    let best = watts[0];
    let bestDiff = Infinity;
    let bestDc = 0;

    watts.forEach(watt => {
        const dc = nearestPanelCount(size, watt) * watt;
        const diff = Math.abs(dc - targetWatts);
        const better = diff < bestDiff
            || (diff === bestDiff && dc >= targetWatts && bestDc < targetWatts);
        if (better) {
            bestDiff = diff;
            best = watt;
            bestDc = dc;
        }
    });
    return best;
}

// Salesperson can add or remove panels from the recommended count
let panelCountAdjustment = 0;
const PANEL_COUNT_MAX_EXTRA = 15;

function resetPanelCountAdjustment() {
    panelCountAdjustment = 0;
}

function clampPanelCount(selected, recommended) {
    const minPanels = 1;
    const maxPanels = Math.max(recommended + PANEL_COUNT_MAX_EXTRA, minPanels);
    return Math.min(maxPanels, Math.max(minPanels, selected));
}

function panelCapacityLine(panels, panelCapacity, systemWatts) {
    const capacityW = panels * panelCapacity;
    const diffW = capacityW - systemWatts;
    let html = `${panels} panel${panels === 1 ? '' : 's'} = ${capacityW.toLocaleString()} W`;
    if (Math.abs(diffW) > 10) {
        html += diffW > 0
            ? ` <span style="font-size: 0.9em; color: #0088CC;">(+${diffW.toLocaleString()} W extra)</span>`
            : ` <span style="font-size: 0.9em; color: #E55D00;">(${diffW.toLocaleString()} W less)</span>`;
    } else {
        html += ` <span style="font-size: 0.9em; color: #00D09C;">✓ Perfect match!</span>`;
    }
    return { html, capacityW };
}

function syncPanelCountControls(selected, recommended) {
    const overrideInput = document.getElementById('panelCountOverride');
    const minusBtn = document.getElementById('panelCountMinus');
    const plusBtn = document.getElementById('panelCountPlus');
    const hint = document.getElementById('panelAlternatives');
    
    if (overrideInput) overrideInput.value = selected;
    if (minusBtn) minusBtn.disabled = selected <= 1;
    if (plusBtn) plusBtn.disabled = selected >= recommended + PANEL_COUNT_MAX_EXTRA;
    
    if (!hint) return;
    if (selected === recommended) {
        hint.innerHTML = `<span style="color: #666;">Use − / + to remove or add one panel from this recommendation.</span>`;
    } else {
        hint.innerHTML = `<span style="color: #0088CC;">Using ${selected} panels (recommended ${recommended}).</span>`;
    }
}

// Read the DCR / Non-DCR selection, including a mixed capacity split
function getPanelCategorySelection(systemSize) {
    const category = document.getElementById('panelCategory').value;
    
    if (category !== 'mixed') {
        return { category, segments: [{ key: category, kW: systemSize }] };
    }
    
    const dcrKW = parseFloat(document.getElementById('dcrCapacity').value) || 0;
    const nonDcrKW = parseFloat(document.getElementById('nonDcrCapacity').value) || 0;
    
    return {
        category,
        dcrKW,
        nonDcrKW,
        segments: [
            { key: 'dcr', kW: dcrKW },
            { key: 'nonDcr', kW: nonDcrKW }
        ].filter(s => s.kW > 0)
    };
}

// Show/hide the split inputs and keep them in step with the system size
function updateMixedSplitVisibility(rebalance) {
    const category = document.getElementById('panelCategory').value;
    const group = document.getElementById('mixedSplitGroup');
    const systemSize = parseFloat(document.getElementById('systemSize').value) || 0;
    const dcrInput = document.getElementById('dcrCapacity');
    const nonDcrInput = document.getElementById('nonDcrCapacity');
    
    if (category !== 'mixed') {
        group.style.display = 'none';
        return;
    }
    
    group.style.display = 'block';
    dcrInput.max = systemSize;
    nonDcrInput.max = systemSize;
    
    // Prefill a roughly even split when opening the section or changing system size
    if (rebalance) {
        const dcrShare = Math.ceil(systemSize / 2);
        dcrInput.value = dcrShare;
        nonDcrInput.value = systemSize - dcrShare;
    }
    
    validateMixedSplit();
}

// Validate that the split adds up, and report it in the hint line
function validateMixedSplit() {
    const hint = document.getElementById('mixedSplitHint');
    const systemSize = parseFloat(document.getElementById('systemSize').value) || 0;
    const dcrKW = parseFloat(document.getElementById('dcrCapacity').value) || 0;
    const nonDcrKW = parseFloat(document.getElementById('nonDcrCapacity').value) || 0;
    const total = dcrKW + nonDcrKW;
    
    if (Math.abs(total - systemSize) < 0.001) {
        hint.innerHTML = `<span style="color: #00895e;">✓ ${dcrKW} kW DCR + ${nonDcrKW} kW Non-DCR = ${systemSize} kW</span>`;
        return true;
    }
    
    const diff = (systemSize - total).toFixed(2).replace(/\.00$/, '');
    hint.innerHTML = `<span style="color: #E55D00;">Split totals ${total} kW but system is ${systemSize} kW (${diff > 0 ? diff + ' kW short' : Math.abs(diff) + ' kW over'})</span>`;
    return false;
}

// Dynamic panel count calculation with ±1 adjustment from the recommendation
function updatePanelCount() {
    const kit = kitFromForm(true);
    if (kit) {
        const systemWatts = kit.dcKw * 1000;
        const line = panelCapacityLine(kit.panels, kit.panelWatt, systemWatts);
        document.getElementById('panelCountValue').innerHTML = line.html;
        const overrideInput = document.getElementById('panelCountOverride');
        if (overrideInput) overrideInput.value = kit.panels;
        const minusBtn = document.getElementById('panelCountMinus');
        const plusBtn = document.getElementById('panelCountPlus');
        if (minusBtn) minusBtn.disabled = true;
        if (plusBtn) plusBtn.disabled = true;
        const hint = document.getElementById('panelAlternatives');
        if (hint) {
            hint.innerHTML = `<span style="color: #666;">Kit panel count is fixed at ${kit.panels} × ${kit.panelWatt}W (${kit.dcKw} kW).</span>`;
        }
        return;
    }

    const systemSize = parseFloat(document.getElementById('systemSize').value) || 0;
    const panelCapacity = parseFloat(document.getElementById('panelCapacity').value) || 545;
    
    if (systemSize > 0 && panelCapacity > 0) {
        const systemWatts = systemSize * 1000;
        const selection = getPanelCategorySelection(systemSize);
        
        // Mixed split gets its own per-segment summary; ± still changes the total
        if (selection.category === 'mixed') {
            const panelCounts = splitPanelCounts(selection.segments, panelCapacity);
            const segments = selection.segments.map((s, i) => ({
                label: s.key === 'nonDcr' ? 'Non-DCR' : 'DCR',
                requestedKW: s.kW,
                panels: panelCounts[i]
            }));
            
            const recommendedTotal = segments.reduce((sum, s) => sum + s.panels, 0) || 1;
            const selectedTotal = clampPanelCount(recommendedTotal + panelCountAdjustment, recommendedTotal);
            panelCountAdjustment = selectedTotal - recommendedTotal;
            
            if (segments.length) {
                const last = segments[segments.length - 1];
                last.panels = Math.max(1, last.panels + panelCountAdjustment);
            }
            
            const totalPanels = segments.reduce((sum, s) => sum + s.panels, 0);
            panelCountAdjustment = totalPanels - recommendedTotal;
            
            const line = panelCapacityLine(totalPanels, panelCapacity, systemWatts);
            document.getElementById('panelCountValue').innerHTML = line.html;
            
            const segmentHTML = segments.map(s => `
                <div style="margin-bottom: 4px;">
                    <span style="color: #0088CC;">${s.label}: ${s.panels} panels = ${(s.panels * panelCapacity).toLocaleString()} W</span>
                    <span style="font-size: 0.85em;">(for ${s.requestedKW} kW)</span>
                </div>
            `).join('');
            syncPanelCountControls(totalPanels, recommendedTotal);
            const hint = document.getElementById('panelAlternatives');
            if (hint) hint.innerHTML = segmentHTML + hint.innerHTML;
            return;
        }
        
        const recommendedPanels = nearestPanelCount(systemSize, panelCapacity);
        const selectedPanels = clampPanelCount(recommendedPanels + panelCountAdjustment, recommendedPanels);
        panelCountAdjustment = selectedPanels - recommendedPanels;
        
        const line = panelCapacityLine(selectedPanels, panelCapacity, systemWatts);
        document.getElementById('panelCountValue').innerHTML = line.html;
        syncPanelCountControls(selectedPanels, recommendedPanels);
    }
}

// Calculate earthing wire length based on number of floors
function calculateEarthingWireLength(numberOfFloors) {
    // Base calculation: 50m base + 15m per additional floor
    const baseLength = 50;
    const perFloorLength = 15;
    return baseLength + (parseInt(numberOfFloors) - 1) * perFloorLength;
}

// Add event listeners for dynamic updates
document.addEventListener('DOMContentLoaded', function() {
    const systemSizeSelect = document.getElementById('systemSize');
    const panelCapacitySelect = document.getElementById('panelCapacity');
    const panelBrandSelect = document.getElementById('panelBrand');
    const panelTypeSelect = document.getElementById('panelType');
    
    // Update panel count when system size or panel capacity changes
    if (systemSizeSelect) {
        systemSizeSelect.addEventListener('change', function() {
            resetPanelCountAdjustment();
            // Re-split a mixed selection across the new system size
            updateMixedSplitVisibility(true);

            if (!isKitBrand(document.getElementById('panelBrand').value)) {
                updatePanelCapacityByType();
                applyDefaultPhaseForSize();
                fillStandardInverterOptions();
            } else {
                updatePanelCount();
            }
            updateKitMode({ refreshSizes: false });
        });
    }
    
    const panelCategorySelect = document.getElementById('panelCategory');
    if (panelCategorySelect) {
        panelCategorySelect.addEventListener('change', function() {
            resetPanelCountAdjustment();
            updateMixedSplitVisibility(this.value === 'mixed');
            if (!isKitBrand(document.getElementById('panelBrand').value)) {
                updatePanelCapacityByType({ keepSelection: true });
            }
            updateKitMode();
            updateSubsidyEligibility();
            refreshLoanDetails();
        });
    }
    
    ['dcrCapacity', 'nonDcrCapacity'].forEach(id => {
        const input = document.getElementById(id);
        if (input) {
            input.addEventListener('input', function() {
                resetPanelCountAdjustment();
                validateMixedSplit();
                updatePanelCount();
            });
        }
    });
    
    const systemTypeSelect = document.getElementById('systemType');
    if (systemTypeSelect) {
        systemTypeSelect.addEventListener('change', function() {
            updateInverterBrands();
            updateBatteryInverterOptions(false);
            updateKitMode();
        });
    }
    
    const batteryBackupSelect = document.getElementById('batteryBackup');
    if (batteryBackupSelect) {
        batteryBackupSelect.addEventListener('change', () => updateBatteryOptions(false));
    }
    
    const batteryChemistrySelect = document.getElementById('batteryChemistry');
    if (batteryChemistrySelect) {
        batteryChemistrySelect.addEventListener('change', () => updateBatteryOptions(false));
    }
    
    const batteryBrandSelect = document.getElementById('batteryBrand');
    if (batteryBrandSelect) {
        batteryBrandSelect.addEventListener('change', () => updateBatteryOptions(false));
    }
    
    const batteryInverterBrandSelect = document.getElementById('batteryInverterBrand');
    if (batteryInverterBrandSelect) {
        batteryInverterBrandSelect.addEventListener('change', () => updateBatteryInverterOptions(false));
    }
    
    const batteryOptionSelect = document.getElementById('batteryOption');
    if (batteryOptionSelect) {
        batteryOptionSelect.addEventListener('change', updateBatteryTotalHint);
    }
    
    const batteryQuantityInput = document.getElementById('batteryQuantity');
    if (batteryQuantityInput) {
        batteryQuantityInput.addEventListener('input', updateBatteryTotalHint);
    }
    
    const panelCountMinus = document.getElementById('panelCountMinus');
    const panelCountPlus = document.getElementById('panelCountPlus');
    if (panelCountMinus) {
        panelCountMinus.addEventListener('click', function() {
            panelCountAdjustment -= 1;
            updatePanelCount();
        });
    }
    if (panelCountPlus) {
        panelCountPlus.addEventListener('click', function() {
            panelCountAdjustment += 1;
            updatePanelCount();
        });
    }
    
    if (panelCapacitySelect) {
        panelCapacitySelect.addEventListener('change', function() {
            resetPanelCountAdjustment();
            updatePanelCount();
        });
    }
    
    if (panelBrandSelect) {
        panelBrandSelect.addEventListener('change', function() {
            updatePanelCapacityOptions();
            updateKitMode();
        });
    }

    const phaseTypeSelect = document.getElementById('phaseType');
    if (phaseTypeSelect) {
        phaseTypeSelect.addEventListener('change', function() {
            phaseBeforeAutoSwitch = null;
            if (isKitBrand(document.getElementById('panelBrand').value)) updateKitMode();
            else fillStandardInverterOptions();
        });
    }

    const inverterBrandSelect = document.getElementById('inverterBrand');
    if (inverterBrandSelect) {
        inverterBrandSelect.addEventListener('change', fillStandardInverterOptions);
    }

    const inverterCapacityKit = document.getElementById('inverterCapacityKit');
    if (inverterCapacityKit) {
        inverterCapacityKit.addEventListener('change', function() {
            if (isKitBrand(document.getElementById('panelBrand').value)) {
                applySelectedKitSku();
                return;
            }
            applySelectedInverterTier();
        });
    }
    
    if (panelTypeSelect) {
        panelTypeSelect.addEventListener('change', updatePanelCapacityByType);
    }
    
    // Initial setup - populate capacities based on default panel type
    if (rates) {
        initializeUI();
    }
    // If rates not yet loaded, initializeUI() will be called after fetch completes
    
    // Bill recommendation listeners
    const monthlyBillInput = document.getElementById('monthlyBill');
    const freeUnitsSelect = document.getElementById('freeUnits');
    
    if (monthlyBillInput) {
        monthlyBillInput.addEventListener('input', updateBillRecommendation);
    }
    if (freeUnitsSelect) {
        freeUnitsSelect.addEventListener('change', updateBillRecommendation);
    }
    
    // Loan section listeners
    ['availLoan', 'loanType', 'subsidyRepay', 'loanDuration', 'availStateSubsidy'].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', refreshLoanDetails);
    });
    updateSubsidyEligibility();
});

// Fixed profit for this brand + system size. The table value is used as-is.
// A size listed in profitByCapacity3ph uses that profit on 3 phase instead.
function getBrandProfit(brandConfig, systemSize, phaseType) {
    const table = brandConfig && brandConfig.profitByCapacity;
    const key = String(Math.round(systemSize));
    const threePhaseTable = brandConfig && brandConfig.profitByCapacity3ph;
    if (normalizePhase(phaseType) === '3ph' && threePhaseTable && threePhaseTable[key] != null) {
        return Number(threePhaseTable[key]) || 0;
    }
    if (table && table[key] != null) {
        return Number(table[key]) || 0;
    }
    if (brandConfig && brandConfig.kitCatalog === 'tata' && rates.solarPanels.tata) {
        const tataTable = rates.solarPanels.tata.profitByCapacity || {};
        if (tataTable[key] != null) return Number(tataTable[key]) || 0;
    }
    return 0;
}

function formatCurrency(amount) {
    return '₹' + amount.toLocaleString('en-IN');
}

// Get inverter price - supports both flat pricePerKW and tier-based pricing (e.g., Polycab)
function getInverterPrice(inverterConfig, capacityKW, phaseType, tierKey) {
    // If inverter has simple pricePerKW, use that
    if (inverterConfig.pricePerKW) {
        return capacityKW * inverterConfig.pricePerKW;
    }
    
    // If inverter has tier-based pricing (like Polycab)
    if (inverterConfig.pricingTiers) {
        const selectedTier = tierKey && inverterConfig.pricingTiers[tierKey];
        if (selectedTier && selectedTier.price != null) {
            return Number(selectedTier.price) || 0;
        }
        const tiers = inverterConfig.pricingTiers;
        // Up to 4kW always use 1 Phase inverter
        let phase = (phaseType === '3phase' || phaseType === '3ph') ? '3Ph' : '1Ph';
        if (capacityKW <= 4) {
            phase = '1Ph';
        }
        
        // Build a list of matching tiers for the given phase
        const matchingTiers = [];
        for (const [key, tier] of Object.entries(tiers)) {
            if (tier.phase === phase) {
                // Extract numeric kW from the key (e.g., "6_3ph_1mppt" -> 6, "10_2mppt" -> 10)
                const kwMatch = key.match(/^(\d+\.?\d*)/);
                if (kwMatch) {
                    matchingTiers.push({
                        key: key,
                        kw: parseFloat(kwMatch[1]),
                        price: tier.price,
                        mppt: tier.mppt
                    });
                }
            }
        }
        
        // Sort by kW ascending
        matchingTiers.sort((a, b) => a.kw - b.kw || (a.mppt || 0) - (b.mppt || 0));
        
        // Find exact match first
        const exactMatch = matchingTiers.find(t => t.kw === capacityKW);
        if (exactMatch) {
            return exactMatch.price;
        }
        
        // Find closest tier that is >= requested capacity
        const closestHigher = matchingTiers.find(t => t.kw >= capacityKW);
        if (closestHigher) {
            return closestHigher.price;
        }
        
        // If requested capacity is larger than all tiers, use the largest available
        if (matchingTiers.length > 0) {
            return matchingTiers[matchingTiers.length - 1].price;
        }
        
        // Fallback: try all tiers regardless of phase
        const allTiers = [];
        for (const [key, tier] of Object.entries(tiers)) {
            const kwMatch = key.match(/^(\d+\.?\d*)/);
            if (kwMatch) {
                allTiers.push({ kw: parseFloat(kwMatch[1]), price: tier.price });
            }
        }
        allTiers.sort((a, b) => a.kw - b.kw);
        
        const fallbackMatch = allTiers.find(t => t.kw >= capacityKW);
        if (fallbackMatch) return fallbackMatch.price;
        if (allTiers.length > 0) return allTiers[allTiers.length - 1].price;
    }
    
    // Ultimate fallback
    return capacityKW * 44450;
}

// Calculate quotation
function calculateQuotation(params) {
    if (!rates) {
        throw new Error('Configuration not loaded');
    }
    
    const { 
        systemSize, 
        panelBrand, 
        panelCapacity, 
        panelType,
        panelCategory,
        dcrCapacity,
        nonDcrCapacity,
        inverterCapacity, 
        inverterBrand,
        inverterTierKey,
        systemType,
        batteryBackup,
        batteryChemistry,
        batteryBrand,
        batteryOption,
        batteryQuantity,
        batteryInverterBrand,
        batteryInverterOption,
        structureBrand,
        phaseType,
        siteType,
        numberOfFloors,
        commission,
        discount,
        perWattRate,
        customerName, 
        location,
        panelCountOverride,
        kitSku
    } = params;
    
    // Ensure numeric values are properly parsed
    const numSystemSize = parseFloat(systemSize) || 0;
    const { capacities: brandCapacities, defaultCapacity: brandDefaultCapacity } = getBrandCapacityConfig(panelBrand, panelType, panelCategory);
    const parsedCapacity = parseInt(panelCapacity, 10);
    const sizeAwareDefault = panelBrand === 'waree' && brandCapacities.includes(brandDefaultCapacity)
        ? brandDefaultCapacity
        : (bestWattageForSize(brandCapacities, numSystemSize) || brandDefaultCapacity);
    const numPanelCapacity = brandCapacities.includes(parsedCapacity) ? parsedCapacity : sizeAwareDefault;
    const numInverterCapacity = parseFloat(inverterCapacity) || numSystemSize;
    const numCommission = parseFloat(commission) || 0;
    const numDiscount = parseFloat(discount) || 0;
    const numPerWattRate = parseFloat(perWattRate) || 0;
    const numFloors = parseInt(numberOfFloors) || 1;
    
    // Resolve system type (on-grid / off-grid / hybrid)
    const systemTypeKey = rates.systemTypes[systemType] ? systemType : 'ongrid';
    const systemTypeConfig = rates.systemTypes[systemTypeKey];
    
    // Determine technology key (monoperc or topcon)
    const techKey = panelType === 'monoperc_bifacial' ? 'monoperc' : 'topcon';
    
    // Get panel brand config
    const brandConfig = rates.solarPanels[panelBrand] || rates.solarPanels['ina'];
    if (!isPanelTypeAvailable(panelBrand, panelType)) {
        throw new Error(`${brandConfig.name} ${techKey === 'monoperc' ? 'MonoPERC' : 'TOPCon'} panels are not available right now.`);
    }
    const rateFor = key => {
        const bucket = (brandConfig[techKey] && brandConfig[techKey][key]) || {};
        const byCapacity = bucket.pricePerWattByCapacity || {};
        const specific = byCapacity[String(numPanelCapacity)];
        return specific != null ? specific : (bucket.pricePerWatt || 24);
    };

    const kitCatalog = brandConfig.kitBased ? getKitCatalog(panelBrand) : null;
    const kit = brandConfig.kitBased
        ? findMatchingKit({
            brand: panelBrand,
            systemType: systemTypeKey,
            category: panelCategory === 'nonDcr' ? 'nonDcr' : (panelCategory === 'mixed' ? null : panelCategory),
            phase: phaseType,
            systemSize: numSystemSize,
            inverterKw: numInverterCapacity,
            kitId: kitSku
        })
        : null;

    if (brandConfig.kitBased && panelCategory === 'mixed') {
        throw new Error(`${brandConfig.name} is a kit brand and cannot use a Mixed DCR split. Choose DCR or Non-DCR.`);
    }
    if (brandConfig.kitBased && (brandConfig.kitPricePending || !kitCatalog)) {
        throw new Error(`${brandConfig.name} kit prices are to be updated. Only Tata kits can be quoted right now.`);
    }
    if (brandConfig.kitBased && !kit) {
        throw new Error(`No ${brandConfig.name} kit for ${numSystemSize} kW ${normalizePhase(phaseType)} ${systemTypeConfig.name}.`);
    }
    
    // Split the requested capacity into DCR / Non-DCR parts (one part unless mixed)
    const isMixed = panelCategory === 'mixed';
    let requestedSegments;
    if (isMixed) {
        requestedSegments = [
            { key: 'dcr', kW: parseFloat(dcrCapacity) || 0 },
            { key: 'nonDcr', kW: parseFloat(nonDcrCapacity) || 0 }
        ].filter(s => s.kW > 0);
        
        if (!requestedSegments.length) {
            throw new Error('Enter a DCR and/or Non-DCR capacity for the mixed split');
        }
        
        const splitTotal = requestedSegments.reduce((sum, s) => sum + s.kW, 0);
        if (Math.abs(splitTotal - numSystemSize) > 0.001) {
            throw new Error(`DCR + Non-DCR split is ${splitTotal} kW but the system is ${numSystemSize} kW`);
        }
    } else {
        const singleKey = panelCategory === 'nonDcr' ? 'nonDcr' : 'dcr';
        requestedSegments = [{ key: singleKey, kW: numSystemSize }];
    }
    
    // Resolve each part into whole panels at its own rate
    const overrideCount = parseInt(panelCountOverride, 10);
    const hasOverride = Number.isInteger(overrideCount) && overrideCount >= 1;
    
    const panelCounts = splitPanelCounts(requestedSegments, numPanelCapacity);
    const panelSegments = requestedSegments.map((s, i) => {
        let panels = panelCounts[i];
        if (hasOverride && requestedSegments.length === 1) {
            panels = overrideCount;
        }
        const pricePerWatt = rateFor(s.key);
        const capacityW = panels * numPanelCapacity;
        return {
            key: s.key,
            label: s.key === 'nonDcr' ? 'Non-DCR' : 'DCR',
            requestedKW: s.kW,
            panels,
            capacityW,
            pricePerWatt,
            cost: Math.round(pricePerWatt * capacityW)
        };
    });
    
    if (hasOverride && panelSegments.length > 1) {
        const recommendedTotal = panelSegments.reduce((sum, s) => sum + s.panels, 0);
        const last = panelSegments[panelSegments.length - 1];
        last.panels = Math.max(1, last.panels + (overrideCount - recommendedTotal));
        last.capacityW = last.panels * numPanelCapacity;
        last.cost = Math.round(last.pricePerWatt * last.capacityW);
    }
    
    const categoryLabel = isMixed
        ? panelSegments.map(s => `${s.requestedKW}kW ${s.label}`).join(' + ')
        : panelSegments[0].label;
    
    let panelCount = panelSegments.reduce((sum, s) => sum + s.panels, 0);
    let totalPanelWatts = panelSegments.reduce((sum, s) => sum + s.capacityW, 0);

    if (kit) {
        const kitWatt = kit.panelWatt;
        const kitPanels = kit.panels;
        const kitWatts = kitPanels * kitWatt;
        panelSegments.splice(0, panelSegments.length, {
            key: kit.category,
            label: kit.category === 'nonDcr' ? 'Non-DCR' : 'DCR',
            requestedKW: numSystemSize,
            panels: kitPanels,
            capacityW: kitWatts,
            pricePerWatt: 0,
            cost: 0
        });
        panelCount = kitPanels;
        totalPanelWatts = kitWatts;
    }
    
    // Blended rate, for display when the split mixes two prices
    const blendedPricePerWatt = totalPanelWatts > 0
        ? panelSegments.reduce((sum, s) => sum + s.pricePerWatt * s.capacityW, 0) / totalPanelWatts
        : rateFor('dcr');
    
    // Build panel config
    const adjustedPanelConfig = {
        name: `${brandConfig.name} (Bifacial, ${categoryLabel})`,
        pricePerWatt: kit ? 0 : Math.round(blendedPricePerWatt * 100) / 100,
        wattage: kit ? kit.panelWatt : numPanelCapacity,
        warranty: brandConfig.warranty || 25
    };
    
    // Get inverter config for this system type
    const inverterSet = rates.inverters[systemTypeKey] || rates.inverters.ongrid;
    const inverterConfig = kit
        ? {
            name: kit.inverterLabel || (kitCatalog && kitCatalog.inverterLabel) || 'Kit inverter',
            warranty: (kitCatalog && kitCatalog.inverterWarranty) || 10
        }
        : (inverterSet[inverterBrand] || Object.values(inverterSet)[0]);
    
    // Get structure brand config
    const structureConfig = rates.structureBrands[structureBrand] || rates.structureBrands.tata;
    
    // Calculate actual system capacity based on panel count
    const actualSystemCapacity = kit ? kit.dcKw : (totalPanelWatts / 1000);
    
    // 1. PANELS - Calculate base cost (no per-item GST)
    const panelBaseCost = kit ? 0 : panelSegments.reduce((sum, s) => sum + s.cost, 0);
    
    // 2. INVERTER - Calculate base cost (no per-item GST)
    const inverterBaseCost = kit ? 0 : getInverterPrice(inverterConfig, numInverterCapacity, phaseType, inverterTierKey);
    const inverterSpec = kit
        ? `${kit.inverterKw}kW`
        : inverterSpecLabel(inverterConfig, numInverterCapacity, inverterTierKey);
    const kitBaseCost = kit ? Number(kit.basicPrice) || 0 : 0;
    
    // 2b. BATTERY BANK - added when the salesperson says backup is required
    const numBatteryQuantity = parseInt(batteryQuantity) || 0;
    let batteryDetails = null;
    let batteryBaseCost = 0;
    
    if (batteryBackup === 'yes' && numBatteryQuantity > 0) {
        const chemistryKey = batteryChemistry || (rates.batteries[batteryBrand] && rates.batteries[batteryBrand].chemistry) || 'lead_acid';
        const chemistryBrands = getBatteriesForChemistry(chemistryKey);
        const requestedBrand = rates.batteries[batteryBrand];
        const batteryBrandConfig = (requestedBrand && (requestedBrand.chemistry || 'lead_acid') === chemistryKey)
            ? requestedBrand
            : (chemistryBrands[0] && chemistryBrands[0][1]) || Object.values(rates.batteries)[0];
        const selectedOption = (batteryBrandConfig.options || []).find(o => o.id === batteryOption)
            || (batteryBrandConfig.options || [])[0];
        
        if (selectedOption) {
            const chemistryConfig = getBatteryChemistryConfig(batteryBrandConfig.chemistry || chemistryKey);
            batteryBaseCost = selectedOption.price * numBatteryQuantity;
            batteryDetails = {
                brand: batteryBrandConfig.name,
                chemistry: chemistryConfig.name,
                chemistryKey,
                model: selectedOption.model || null,
                label: selectedOption.label,
                ah: selectedOption.ah,
                voltage: selectedOption.voltage,
                unitPrice: selectedOption.price,
                quantity: numBatteryQuantity,
                kwhPerUnit: batteryKwh(selectedOption.ah, selectedOption.voltage, 1),
                kwhTotal: batteryKwh(selectedOption.ah, selectedOption.voltage, numBatteryQuantity),
                warranty: batteryBrandConfig.warranty,
                total: Math.round(batteryBaseCost)
            };
        }
    }
    
    // On-grid + backup needs a dedicated battery inverter in addition to the solar inverter
    let batteryInverterDetails = null;
    let batteryInverterCost = 0;
    
    if (batteryBackup === 'yes' && systemTypeKey === 'ongrid') {
        const biBrands = rates.batteryInverters || {};
        const biBrandConfig = biBrands[batteryInverterBrand] || Object.values(biBrands)[0];
        const selectedInverter = biBrandConfig && ((biBrandConfig.options || []).find(o => o.id === batteryInverterOption)
            || (biBrandConfig.options || [])[0]);
        
        if (selectedInverter) {
            batteryInverterCost = selectedInverter.price;
            batteryInverterDetails = {
                brand: biBrandConfig.name,
                label: selectedInverter.label,
                capacityKW: selectedInverter.capacityKW,
                unitPrice: selectedInverter.price,
                warranty: biBrandConfig.warranty,
                total: Math.round(batteryInverterCost)
            };
        }
    }

    if (kit && kitIncludes(kit, 'battery')) {
        batteryBaseCost = 0;
        batteryInverterCost = 0;
        batteryInverterDetails = null;
        batteryDetails = {
            brand: kit.batteryBrand || 'Mysine',
            chemistry: 'Lithium-Ion (LiFePO4)',
            chemistryKey: 'lithium_ion',
            model: null,
            label: `${kit.batteryKwh} kWh`,
            ah: null,
            voltage: null,
            unitPrice: 0,
            quantity: 1,
            kwhPerUnit: kit.batteryKwh,
            kwhTotal: kit.batteryKwh,
            warranty: 10,
            total: 0,
            includedInKit: true
        };
    }
    
    // 3. Calculate all component costs (no per-item GST)
    const componentCosts = {};
    let totalComponentsCost = 0;
    
    Object.keys(rates.components).forEach(key => {
        const comp = { ...rates.components[key] }; // Clone to avoid modifying original

        if (kit && kitIncludes(kit, key)) {
            const label = typeof comp.displayName === 'string' ? comp.displayName : (comp.description || key);
            componentCosts[key] = {
                name: `${label} (included in kit)`,
                brand: comp.brand,
                rate: 0,
                quantity: 0,
                baseCost: 0,
                total: 0,
                includedInKit: true
            };
            return;
        }
        
        // Structure is priced by system capacity (kW)
        if (key === 'structure') {
            const capacityKey = String(Math.round(numSystemSize));
            const structureCost = comp.pricingByCapacity[capacityKey] || comp.pricingByCapacity['10'] || 25099.6;
            componentCosts[key] = {
                name: comp.description || 'Structure',
                brand: comp.brand,
                rate: structureCost,
                quantity: 1,
                baseCost: Math.round(structureCost),
                total: Math.round(structureCost)
            };
            totalComponentsCost += structureCost;
            return;
        }
        
        // ACDB + DCDB: one combo rate per phase. The breakdown parts only price kits that include one of the two
        if (key === 'acdb-dcdb-combo') {
            const phase = normalizePhase(phaseType);
            const sizeForDb = kit ? kit.dcKw : numSystemSize;
            const pricingKey = phase === '1ph' ? '1ph_1_6' : (sizeForDb <= 10 ? '3ph_5_10' : '3ph_10_20');
            const parts = (comp.breakdown && comp.breakdown[pricingKey]) || {};
            const comboPrice = comp.pricing[pricingKey];
            const includeAcdb = kitIncludes(kit, 'acdb');
            const includeDcdb = kitIncludes(kit, 'dcdb');
            let charge = comboPrice;
            let name = comp.description || 'ACDB + DCDB Combo';
            if (includeAcdb && includeDcdb) {
                charge = 0;
                name += ' (included in kit)';
            } else if (includeAcdb) {
                charge = parts.dcdb || 0;
                name = 'DCDB (ACDB included in kit)';
            } else if (includeDcdb) {
                charge = parts.acdb || 0;
                name = 'ACDB (DCDB included in kit)';
            }
            componentCosts[key] = {
                name,
                brand: comp.brand,
                rate: charge,
                quantity: 1,
                baseCost: Math.round(charge),
                total: Math.round(charge)
            };
            totalComponentsCost += charge;
            return;
        }
        
        // Earthing Wire - depends on phase and floors
        if (key === 'earthingWire') {
            const phase = (phaseType === '3phase' || phaseType === '3ph') ? '3ph' : '1ph';
            const wireConfig = comp.pricing[phase];
            const length = comp.baseLength + (numFloors - 1) * comp.perFloorExtra;
            const cost = wireConfig.ratePerMeter * length;
            componentCosts[key] = {
                name: `${comp.description} (${wireConfig.size}, ${length}m)`,
                brand: comp.brand,
                rate: wireConfig.ratePerMeter,
                quantity: length,
                baseCost: Math.round(cost),
                total: Math.round(cost)
            };
            totalComponentsCost += cost;
            return;
        }
        
        // DC Wire - depends on floors
        if (key === 'dcWire') {
            const cable = dcCableSpec(numSystemSize);
            const length = comp.baseLength + (numFloors - 1) * comp.perFloorExtra;
            const cost = cable.ratePerMeter * length;
            componentCosts[key] = {
                name: `${comp.description} (${cable.size}, ${length}m)`,
                brand: comp.brand,
                rate: cable.ratePerMeter,
                quantity: length,
                baseCost: Math.round(cost),
                total: Math.round(cost)
            };
            totalComponentsCost += cost;
            return;
        }
        
        // Black Pipe - same length as earthing wire
        if (key === 'blackPipe') {
            const phase = (phaseType === '3phase' || phaseType === '3ph') ? '3ph' : '1ph';
            const earthingComp = rates.components['earthingWire'];
            const length = earthingComp.baseLength + (numFloors - 1) * earthingComp.perFloorExtra;
            const cost = comp.ratePerMeter * length;
            componentCosts[key] = {
                name: `${comp.description} (${length}m)`,
                brand: comp.brand,
                rate: comp.ratePerMeter,
                quantity: length,
                baseCost: Math.round(cost),
                total: Math.round(cost)
            };
            totalComponentsCost += cost;
            return;
        }
        
        // AC Wire (Armoured Cable) - depends on phase
        if (key === 'acWire') {
            const cable = acCableSpec(numSystemSize, phaseType);
            const length = comp.length;
            const cost = cable.ratePerMeter * length;
            componentCosts[key] = {
                name: `${comp.description} (${cable.size}, ${length}m)`,
                brand: comp.brand,
                rate: cable.ratePerMeter,
                quantity: length,
                baseCost: Math.round(cost),
                total: Math.round(cost)
            };
            totalComponentsCost += cost;
            return;
        }
        
        // Solar Meter - phase-based pricing
        if (key === 'solarMeter' && comp.pricing) {
            const phase = (phaseType === '3phase' || phaseType === '3ph') ? '3ph' : '1ph';
            const price = comp.pricing[phase];
            componentCosts[key] = {
                name: 'Solar Meter',
                brand: comp.brand,
                rate: price,
                quantity: 1,
                baseCost: Math.round(price),
                total: Math.round(price)
            };
            totalComponentsCost += price;
            return;
        }
        
        // MC4 Connector quantity = number of panels + 4
        if (key === 'mc4Connector') {
            comp.quantity = panelCount + 4;
        }
        
        // Drain clips: 2 per panel (30mm universal)
        if (key === 'drainClip') {
            comp.quantity = panelCount * (comp.quantityPerPanel || 2);
        }
        
        const baseCost = (comp.rate || 0) * (comp.quantity || 0);
        const total = baseCost;
        
        componentCosts[key] = {
            name: comp.description || key,
            brand: comp.brand,
            rate: comp.rate,
            quantity: comp.quantity,
            baseCost: Math.round(baseCost),
            total: Math.round(total)
        };
        
        totalComponentsCost += baseCost;
    });
    
    // 4. Additional charges
    const additionalCharges = { ...rates.additionalCharges };
    
    // Calculate civil work material as per kW rate × system size
    additionalCharges.civilWorkMaterial = Math.round(additionalCharges.civilWorkMaterialPerKW * numSystemSize);
    delete additionalCharges.civilWorkMaterialPerKW;
    
    additionalCharges.batteryInstallation = batteryDetails
        ? (Number(additionalCharges.batteryInstallation) || 3000)
        : 0;
    
    const totalAdditionalCharges = Object.values(additionalCharges).reduce((sum, val) => sum + val, 0);
    
    // 5. Profit for this brand at this system size and phase
    const profitAmount = getBrandProfit(brandConfig, kit ? kit.dcKw : numSystemSize, phaseType);
    
    // 6. Calculate totals - GST applied on overall price (material + profit + additional + commission - discount)
    const totalMaterialCost = kitBaseCost + panelBaseCost + inverterBaseCost + batteryBaseCost + batteryInverterCost + totalComponentsCost;
    
    // 7. Apply commission and discount
    const commissionAmount = numCommission;
    const discountAmount = numDiscount;
    
    // Total before GST = material + profit + additional charges + commission - discount
    let totalBeforeGST = totalMaterialCost + profitAmount + totalAdditionalCharges + commissionAmount - discountAmount;
    let totalGSTAmount = totalBeforeGST * rates.gstRate;
    let totalAmount = totalBeforeGST + totalGSTAmount;
    const componentFinal = Math.round(totalAmount);
    let perWattPricing = null;

    if (numPerWattRate > 0) {
        const watts = Math.round(numSystemSize * 1000);
        const perWattAmount = Math.round(watts * numPerWattRate);
        const beforeGst = Math.round(perWattAmount / (1 + rates.gstRate));
        const shownMaterial = Math.round(totalMaterialCost);
        const shownExtras = Math.round(totalAdditionalCharges);
        const shownCommission = Math.round(commissionAmount);
        const shownDiscount = Math.round(discountAmount);
        const baseProfit = Math.round(profitAmount);
        const adjustedProfit = beforeGst - shownMaterial - shownExtras - shownCommission + shownDiscount;
        totalBeforeGST = beforeGst;
        totalGSTAmount = perWattAmount - beforeGst;
        totalAmount = perWattAmount;
        perWattPricing = {
            watts,
            rate: numPerWattRate,
            amount: perWattAmount,
            baseProfit,
            profitAdjustment: adjustedProfit - baseProfit
        };
    }

    const finalAmount = totalAmount;
    
    // 9. Calculate annual generation
    const panelEfficiency = 0.20; // Standard efficiency estimate
    const averageSunHours = 5;
    const annualGeneration = numSystemSize * panelEfficiency * averageSunHours * 365;
    
    return {
        customerName,
        location,
        systemSize: numSystemSize,
        actualSystemCapacity,
        capacityDifference: actualSystemCapacity - numSystemSize,
        phaseType,
        panelBrand,
        panelCapacity: numPanelCapacity,
        panelType: `${brandConfig.name} (Bifacial, ${categoryLabel})`,
        panelCategory,
        panelCategoryLabel: categoryLabel,
        panelSegments,
        inverterCapacity: kit ? kit.inverterKw : numInverterCapacity,
        inverterBrand: kit ? 'kit' : inverterBrand,
        inverterTierKey: kit ? '' : (inverterTierKey || ''),
        inverterSpec,
        kitDetails: kit ? {
            brand: brandConfig.name,
            catalog: kitCatalog && kitCatalog.name,
            dcKw: kit.dcKw,
            panels: kit.panels,
            panelWatt: kit.panelWatt,
            inverterKw: kit.inverterKw,
            inverterLabel: kit.inverterLabel || (kitCatalog && kitCatalog.inverterLabel),
            phase: kit.phase,
            basicPrice: kit.basicPrice,
            includes: kit.includes,
            batteryKwh: kit.batteryKwh || null
        } : null,
        systemType: systemTypeKey,
        systemTypeName: systemTypeConfig.name,
        systemTypeDocumentLabel: systemTypeConfig.documentLabel,
        batteryDetails,
        batteryInverterDetails,
        structureBrand: structureConfig.name,
        siteType: siteType || 'standard',
        numberOfFloors: numFloors,
        dcCable: dcCableSpec(numSystemSize),
        acCable: acCableSpec(numSystemSize, phaseType),
        perWattPricing,
        panelCount,
        panelConfig: adjustedPanelConfig,
        inverterConfig,
        structureConfig,
        breakdown: {
            // Panel costs
            panelBaseCost: Math.round(panelBaseCost),
            kitBaseCost: Math.round(kitBaseCost),
            
            // Inverter costs
            inverterBaseCost: Math.round(inverterBaseCost),
            
            // Battery bank (0 unless off-grid / hybrid with quantity)
            batteryBaseCost: Math.round(batteryBaseCost),
            batteryInverterCost: Math.round(batteryInverterCost),
            
            // Component costs breakdown
            componentCosts,
            totalComponentsCost: Math.round(totalComponentsCost),
            
            // Additional charges
            vendorLoginCharges: additionalCharges.vendorLoginCharges,
            transportation: additionalCharges.transportation,
            miscellaneous: additionalCharges.miscellaneous,
            discom: additionalCharges.discom,
            civilWorkMaterial: additionalCharges.civilWorkMaterial,
            batteryInstallation: additionalCharges.batteryInstallation,
            totalAdditionalCharges: Math.round(totalAdditionalCharges),
            
            // Summary totals
            totalMaterialCost: Math.round(totalMaterialCost),
            profitAmount: perWattPricing
                ? perWattPricing.baseProfit + perWattPricing.profitAdjustment
                : Math.round(profitAmount),
            totalBeforeGST: Math.round(totalBeforeGST),
            totalGSTAmount: Math.round(totalGSTAmount),
            totalAmount: Math.round(totalAmount),
            commissionAmount: Math.round(commissionAmount),
            discountAmount: Math.round(discountAmount),
            componentFinal,
            finalAmount: Math.round(finalAmount)
        },
        technicalDetails: {
            panelWarranty: adjustedPanelConfig.warranty,
            inverterWarranty: inverterConfig.warranty,
            panelEfficiency: 0.20,
            estimatedAnnualGeneration: Math.round(annualGeneration)
        },
        date: new Date().toLocaleDateString('en-IN'),
        quotationId: 'ELS-' + Date.now()
    };
}

// Display quotation
function getCustomerOffer(quotation) {
    const systemSize = Number(quotation.systemSize) || 0;
    const finalAmount = quotation.breakdown.finalAmount;
    const eligible = quotation.panelCategory !== 'nonDcr';
    let centerSubsidy = 0;
    if (eligible && systemSize >= 3) centerSubsidy = loanConfig.centerSubsidy['3+'];
    else if (eligible && systemSize >= 2) centerSubsidy = loanConfig.centerSubsidy[2];
    else if (eligible && systemSize >= 1) centerSubsidy = loanConfig.centerSubsidy[1];
    const stateSelected = document.getElementById('availStateSubsidy')
        && document.getElementById('availStateSubsidy').value === 'yes';
    const stateSubsidy = eligible && stateSelected ? loanConfig.stateSubsidy : 0;
    const subsidyTotal = Math.min(centerSubsidy + stateSubsidy, finalAmount);
    const afterSubsidy = finalAmount - subsidyTotal;

    const monthlyUnits = systemSize * loanConfig.unitsPerKWPerDay * 30;
    const annualUnits = Math.round(monthlyUnits * 12);
    const monthlyBill = parseFloat((document.getElementById('monthlyBill') || {}).value) || 0;
    const freeUnits = document.getElementById('freeUnits') && document.getElementById('freeUnits').value === 'yes';
    const monthlyConsumption = monthlyBill > 0 ? calculateUnitsFromBill(monthlyBill, freeUnits) : 0;
    const leftoverUnits = Math.max(0, monthlyUnits - monthlyConsumption);
    const monthlyReturn = monthlyConsumption * loanConfig.avgElectricityRate
        + leftoverUnits * loanConfig.govtBuybackRate;
    const annualSavings = Math.round(monthlyReturn * 12);
    const paybackMonths = monthlyReturn > 0 ? Math.ceil(afterSubsidy / monthlyReturn) : 0;
    const paybackYears = (paybackMonths / 12).toFixed(1);

    return {
        centerSubsidy,
        stateSubsidy,
        subsidyTotal,
        afterSubsidy,
        annualUnits,
        annualSavings,
        paybackYears
    };
}

function offerBreakdownRows(offer) {
    const rows = [];
    if (offer.centerSubsidy > 0) {
        rows.push(`<tr class="subsidy"><td>Central subsidy</td><td>− ${formatCurrency(offer.centerSubsidy)}</td></tr>`);
    }
    if (offer.stateSubsidy > 0) {
        rows.push(`<tr class="subsidy"><td>State subsidy (Rajasthan)</td><td>− ${formatCurrency(offer.stateSubsidy)}</td></tr>`);
    }
    if (offer.subsidyTotal === 0) {
        rows.push(`<tr><td>Subsidy</td><td>None (Non-DCR)</td></tr>`);
    }
    rows.push(`<tr class="final-amount"><td><strong>Price after subsidy</strong></td><td><strong>${formatCurrency(offer.afterSubsidy)}</strong></td></tr>`);
    return rows.join('');
}

function renderCustomerOffer(quotation) {
    const offer = getCustomerOffer(quotation);
    const offerLines = document.getElementById('quoteOfferLines');
    if (offerLines) {
        const subsidyLines = offer.subsidyTotal === 0
            ? `<div>Subsidy: none for Non-DCR</div>`
            : `<div>Central subsidy: − ${formatCurrency(offer.centerSubsidy)}</div>`
                + (offer.stateSubsidy ? `<div>State subsidy: − ${formatCurrency(offer.stateSubsidy)}</div>` : '');
        offerLines.innerHTML = `
            ${subsidyLines}
            <div><strong>Price after subsidy: ${formatCurrency(offer.afterSubsidy)}</strong></div>
            <div>Generation: ${offer.annualUnits.toLocaleString('en-IN')} units/year</div>
            <div>Annual savings: ${formatCurrency(offer.annualSavings)}</div>
            <div>Payback: ${offer.paybackYears} years</div>
        `;
    }
    const summary = document.getElementById('quoteOfferSummary');
    if (summary) {
        summary.style.display = 'grid';
        summary.innerHTML = `
            <div class="summary-pocket-row"><span>After subsidy</span><strong>${formatCurrency(offer.afterSubsidy)}</strong></div>
            <div class="summary-pocket-note">${offer.annualUnits.toLocaleString('en-IN')} units/year · ${formatCurrency(offer.annualSavings)} saved/year · payback ${offer.paybackYears} years</div>
        `;
    }
    const generation = document.getElementById('quoteGeneration');
    if (generation) generation.textContent = `${offer.annualUnits.toLocaleString('en-IN')} units/year`;
    return offer;
}

function displayQuotation(data) {
    const q = data.quotation;
    
    // Update summary card
    document.getElementById('quoteFinalAmountSummary').textContent = formatCurrency(q.breakdown.finalAmount);
    const amountSubtitle = document.getElementById('quoteFinalAmountSubtitle');
    if (amountSubtitle) {
        amountSubtitle.textContent = q.perWattPricing
            ? `₹${q.perWattPricing.rate} per watt · GST included`
            : 'System price, GST included';
    }
    
    document.getElementById('quoteCustomerName').textContent = q.customerName;
    document.getElementById('quoteDate').textContent = `Date: ${q.date} | Quote ID: ${q.quotationId}`;
    
    // Show both requested and actual capacity
    let sizeText = `${q.actualSystemCapacity.toFixed(2)} kW ${q.phaseType.toUpperCase()} ${q.systemTypeName} (${q.panelCount} Panels)`;
    if (Math.abs(q.capacityDifference) > 0.01) {
        if (q.capacityDifference > 0) {
            sizeText += ` <span style="font-size: 0.85em; color: #0088CC;">+${q.capacityDifference.toFixed(2)}kW from ${q.systemSize}kW requested</span>`;
        } else {
            sizeText += ` <span style="font-size: 0.85em; color: #E55D00;">${q.capacityDifference.toFixed(2)}kW from ${q.systemSize}kW requested</span>`;
        }
    }
    document.getElementById('quoteSize').innerHTML = sizeText;
    document.getElementById('quotePanelType').textContent = `${q.panelConfig.name}`;
    document.getElementById('quoteInverterType').textContent = `${q.inverterConfig.name} ${q.inverterSpec || (q.inverterCapacity + 'kW')}`
        + (q.batteryInverterDetails ? ` + ${q.batteryInverterDetails.brand} ${q.batteryInverterDetails.label} battery inverter` : '');
    document.getElementById('quoteMountingType').textContent = `${q.structureBrand} Structure - ${q.numberOfFloors} Floor(s)`;
    document.getElementById('quoteGeneration').textContent = 
        `${q.technicalDetails.estimatedAnnualGeneration.toLocaleString('en-IN')} kWh/year`;
    document.getElementById('quoteWarranty').textContent = 
        `Panel: ${q.technicalDetails.panelWarranty}Y | Inverter: ${q.technicalDetails.inverterWarranty}Y`
        + (q.batteryDetails ? ` | Battery: ${q.batteryDetails.warranty}Y` : '')
        + (q.batteryInverterDetails ? ` | Battery Inverter: ${q.batteryInverterDetails.warranty}Y` : '');
    
    // Bill of Material - fetched from rates.json displayNames
    const phaseKey = (q.phaseType === '3ph' || q.phaseType === '3phase') ? '3ph' : '1ph';
    const getDisplayName = (comp, key) => {
        if (!comp || !comp.displayName) return key;
        if (typeof comp.displayName === 'object') return comp.displayName[phaseKey] || key;
        return comp.displayName;
    };
    
    const rc = rates.components;
    const panelSummary = q.panelSegments.length > 1
        ? q.panelSegments.map(s => `${s.panels} ${s.label}`).join(' + ') + ` = ${q.panelCount} Panels`
        : `${q.panelCount} Panels`;
    
    const markKit = (label, includeKey) => {
        if (q.kitDetails && kitIncludes(q.kitDetails, includeKey)) return `${label} (included in kit)`;
        return label;
    };

    const materialRows = [
        ...(q.kitDetails ? [['System Kit', `${q.kitDetails.brand} ${q.kitDetails.dcKw} kW kit — includes ${kitIncludeLabel(q.kitDetails.includes)}`]] : []),
        ['Solar Panels', markKit(`${q.panelConfig.name} - ${panelSummary}`, 'panels')],
        ['Inverter', markKit(`${q.inverterConfig.name} ${q.inverterSpec || (q.inverterCapacity + 'kW')} WiFi Enabled`, 'inverter')],
        ...(q.batteryInverterDetails ? [['Inverter for Batteries', `${q.batteryInverterDetails.brand} ${q.batteryInverterDetails.label}`]] : []),
        ...(q.batteryDetails ? [['Battery Bank', markKit(`${q.batteryDetails.brand} ${q.batteryDetails.chemistry}${q.batteryDetails.model ? ' · ' + q.batteryDetails.model : ''} ${q.batteryDetails.label} (${q.batteryDetails.kwhPerUnit} kWh) × ${q.batteryDetails.quantity}`
            + (q.batteryDetails.quantity > 1 ? ` = ${q.batteryDetails.kwhTotal} kWh` : ''), 'battery')]] : []),
        ['Structure', `${getDisplayName(rc.structure, 'Structure')} - ${q.structureBrand}`],
        ['ACDB + DCDB', kitIncludes(q.kitDetails, 'acdb') && kitIncludes(q.kitDetails, 'dcdb')
            ? `${getDisplayName(rc['acdb-dcdb-combo'], 'Standard')} (included in kit)`
            : kitIncludes(q.kitDetails, 'acdb')
                ? 'DCDB extra (ACDB included in kit)'
                : getDisplayName(rc['acdb-dcdb-combo'], 'Standard')],
        ['Earthing', markKit(getDisplayName(rc.earthing1mtr, 'Chemical Earthing'), 'earthing1mtr')],
        ['Earthing Wire', getDisplayName(rc.earthingWire, 'Earthing Wire')],
        ['DC Wire', markKit((q.dcCable && q.dcCable.displayName) || getDisplayName(rc.dcWire, 'DC Wire'), 'dcWire')],
        ['AC Cable', (q.acCable && q.acCable.displayName) || getDisplayName(rc.acWire, 'AC Cable')],
        ['MC4 Connectors', markKit(`${getDisplayName(rc.mc4Connector, 'MC4 Connectors')} - ${q.panelCount + 4} Pairs`, 'mc4Connector')],
        ['Drain Clip', `${getDisplayName(rc.drainClip, 'Universal Drain Clip (30 MM)')} - ${q.panelCount * ((rc.drainClip && rc.drainClip.quantityPerPanel) || 2)} Pcs`],
        ['Lightning Arrester', markKit(getDisplayName(rc.lightningArrester, 'Lightning Arrester'), 'lightningArrester')],
        ['Solar Meter', getDisplayName(rc.solarMeter, 'L&T / Lauritz Knudsen')]
    ];
    
    const materialListHTML = `
        <table style="width: 100%; border-collapse: collapse; font-size: 0.85em;">
            ${materialRows.map((row, i) => `
            <tr${i < materialRows.length - 1 ? ' style="border-bottom: 1px solid #eee;"' : ''}><td style="padding: 6px 0;"><strong>${i + 1}.</strong> ${row[0]}</td><td style="text-align: right;">${row[1]}</td></tr>`).join('')}
        </table>
    `;
    document.getElementById('quoteMaterialList').innerHTML = materialListHTML;
    
    // Build breakdown HTML - check passcode for internal view
    const showInternal = salesAccessLevel() !== '';
    
    let breakdownHTML = '';
    
    if (showInternal) {
        // INTERNAL VIEW - full component breakdown
        if (q.kitDetails) {
            breakdownHTML += `
            <tr>
                <td><strong>System Kit</strong> (${q.kitDetails.brand} ${q.kitDetails.dcKw} kW / ${q.kitDetails.panels} × ${q.kitDetails.panelWatt}W / ${q.kitDetails.inverterKw}kW inverter)</td>
                <td>${formatCurrency(q.breakdown.kitBaseCost)}</td>
            </tr>
            `;
        }

        breakdownHTML += q.panelSegments.map(s => `
            <tr>
                <td><strong>Solar Panels${q.panelSegments.length > 1 ? ' - ' + s.label : ''}</strong> (${s.panels} × ${q.panelConfig.wattage}W = ${s.capacityW}W × ₹${s.pricePerWatt}/W)</td>
                <td>${formatCurrency(s.cost)}</td>
            </tr>
        `).join('');
        
        breakdownHTML += `
            <tr>
                <td><strong>Inverter</strong> (${q.inverterConfig.name} ${q.inverterSpec || (q.inverterCapacity + 'kW')} - tier price)</td>
                <td>${formatCurrency(q.breakdown.inverterBaseCost)}</td>
            </tr>
        `;
        
        if (q.batteryInverterDetails) {
            breakdownHTML += `
                <tr>
                    <td><strong>Inverter for Batteries</strong> (${q.batteryInverterDetails.brand} ${q.batteryInverterDetails.label} × ₹${q.batteryInverterDetails.unitPrice})</td>
                    <td>${formatCurrency(q.breakdown.batteryInverterCost)}</td>
                </tr>
            `;
        }
        
        if (q.batteryDetails) {
            breakdownHTML += `
                <tr>
                    <td><strong>Battery Bank</strong> (${q.batteryDetails.quantity} × ${q.batteryDetails.brand} ${q.batteryDetails.chemistry} ${q.batteryDetails.label}${q.batteryDetails.model ? ' · ' + q.batteryDetails.model : ''} × ₹${q.batteryDetails.unitPrice})</td>
                    <td>${formatCurrency(q.breakdown.batteryBaseCost)}</td>
                </tr>
            `;
        }
        
        Object.keys(q.breakdown.componentCosts).forEach(key => {
            const comp = q.breakdown.componentCosts[key];
            if (comp && comp.total > 0) {
                breakdownHTML += `
                    <tr>
                        <td>${comp.name || key} (${comp.quantity} × ₹${comp.rate})</td>
                        <td>${formatCurrency(comp.total)}</td>
                    </tr>
                `;
            }
        });
        
        breakdownHTML += `
            <tr class="subtotal">
                <td><strong>Total Material Cost</strong></td>
                <td><strong>${formatCurrency(q.breakdown.totalMaterialCost)}</strong></td>
            </tr>
            <tr>
                <td>Profit (${q.panelConfig.name.split(' (')[0]}, ${q.systemSize}kW)</td>
                <td>${formatCurrency(q.perWattPricing ? q.perWattPricing.baseProfit : q.breakdown.profitAmount)}</td>
            </tr>
            ${q.perWattPricing ? `
            <tr>
                <td>Adjusted in profit (${q.perWattPricing.watts.toLocaleString('en-IN')} W × ₹${q.perWattPricing.rate})</td>
                <td>${q.perWattPricing.profitAdjustment < 0 ? '− ' : '+ '}${formatCurrency(Math.abs(q.perWattPricing.profitAdjustment))}</td>
            </tr>
            ` : ''}
            <tr>
                <td>Transportation</td>
                <td>${formatCurrency(q.breakdown.transportation)}</td>
            </tr>
            ${q.breakdown.batteryInstallation > 0 ? `
            <tr>
                <td>Battery Installation</td>
                <td>${formatCurrency(q.breakdown.batteryInstallation)}</td>
            </tr>
            ` : ''}
            <tr>
                <td>Commission</td>
                <td>${formatCurrency(q.breakdown.miscellaneous)}</td>
            </tr>
            <tr>
                <td>DISCOM</td>
                <td>${formatCurrency(q.breakdown.discom)}</td>
            </tr>
            <tr>
                <td>Civil Work Material</td>
                <td>${formatCurrency(q.breakdown.civilWorkMaterial)}</td>
            </tr>
            <tr>
                <td>Sales Category (S)</td>
                <td>+ ${formatCurrency(q.breakdown.commissionAmount)}</td>
            </tr>
            <tr>
                <td>Discount (D)</td>
                <td>- ${formatCurrency(q.breakdown.discountAmount)}</td>
            </tr>
            <tr class="subtotal">
                <td><strong>Total Before GST</strong></td>
                <td><strong>${formatCurrency(q.breakdown.totalBeforeGST)}</strong></td>
            </tr>
            <tr>
                <td>GST (8.9%)</td>
                <td>${formatCurrency(q.breakdown.totalGSTAmount)}</td>
            </tr>
            <tr class="final-amount">
                <td><strong>Final Amount${q.perWattPricing ? ' (GST included)' : ''}</strong></td>
                <td><strong>${formatCurrency(q.breakdown.finalAmount)}</strong></td>
            </tr>
        `;
    } else {
        // CUSTOMER VIEW - only price + GST + discount
        const displayPrice = q.breakdown.totalBeforeGST;
        breakdownHTML = `
            <tr>
                <td>System Price (${q.actualSystemCapacity.toFixed(2)} kW ${q.systemTypeDocumentLabel})</td>
                <td>${formatCurrency(displayPrice)}</td>
            </tr>
            <tr>
                <td>GST (8.9%)</td>
                <td>${formatCurrency(q.breakdown.totalGSTAmount)}</td>
            </tr>
            ${q.breakdown.discountAmount > 0 ? `
            <tr class="subsidy">
                <td>Discount</td>
                <td>- ${formatCurrency(q.breakdown.discountAmount)}</td>
            </tr>` : ''}
            <tr class="final-amount">
                <td><strong>Final Amount</strong></td>
                <td><strong>${formatCurrency(q.breakdown.finalAmount)}</strong></td>
            </tr>
        `;
    }

    breakdownHTML += offerBreakdownRows(getCustomerOffer(q));
    
    document.querySelector('.breakdown-table tbody').innerHTML = breakdownHTML;
    
    renderCustomerOffer(q);
    resultContainer.style.display = 'block';
    resultContainer.scrollIntoView({ behavior: 'smooth' });
}


// Generate PDF using jsPDF
function loadImageData(src) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

async function generatePDF(quotation) {
    const signoffData = await loadImageData('sign-and-seal.png?v=1.19');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const q = quotation;
    
    const darkColor = [44, 51, 69];
    const blueColor = [52, 73, 166];
    const greenColor = [0, 150, 50];
    
    let y = 15;
    
    // Company Header - Logo left, Name centered, orange & black theme
    // Add logo
    try {
        const logoImg = document.querySelector('.company-logo');
        if (logoImg && logoImg.complete) {
            const canvas = document.createElement('canvas');
            canvas.width = logoImg.naturalWidth;
            canvas.height = logoImg.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(logoImg, 0, 0);
            const imgData = canvas.toDataURL('image/png');
            doc.addImage(imgData, 'PNG', 15, 10, 30, 17);
        }
    } catch(e) { console.log('Logo not added to PDF'); }
    
    // Company name - centered, orange and black
    const orangeColor = [232, 98, 31];
    doc.setFontSize(22);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 30, 30);
    doc.text('ELLIPSE', 85, y + 3);
    doc.setTextColor(...orangeColor);
    doc.text(' SOLAR', 118, y + 3);
    
    y += 12;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(40, 40, 40);
    doc.text('Add.- Plot NO. 14, AB Heights, Baba Market, Teachers Colony, DCM, Ajmer Road, Jaipur - 302021', 105, y, { align: 'center' });
    y += 4;
    doc.text('GSTIN: 08AANFE2168G1ZA | Mob.- 9216054155, 9216054156', 105, y, { align: 'center' });
    
    y += 8;
    doc.setDrawColor(180, 180, 180);
    doc.setLineWidth(0.5);
    doc.line(15, y, 195, y);
    
    y += 10;
    
    // Date
    doc.setFontSize(10);
    doc.text('Date: ' + q.date, 195, y, { align: 'right' });
    
    y += 10;
    
    // To section
    doc.setFont('helvetica', 'bold');
    doc.text('To,', 15, y);
    y += 7;
    doc.setFont('helvetica', 'normal');
    if (q.customerName) {
        doc.text(q.customerName + ' ji', 15, y);
        y += 5;
    }
    if (q.location) {
        doc.text(q.location, 15, y);
        y += 5;
    }
    
    y += 5;
    
    // Phase text
    const phaseText = (q.phaseType === '3ph' || q.phaseType === '3phase') ? '3Ph' : '1Ph';
    
    // Subject
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const subText = 'Sub: Proposal for Design, Erection & Commissioning of ' + q.systemSize + ' KW (' + phaseText + ') ' + q.systemTypeDocumentLabel + ' Power Plant.';
    doc.text(subText, 15, y, { maxWidth: 180 });
    
    y += 10;
    
    // Opening
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('With reference to our discussion, we are very pleased to offer you our best proposal for', 15, y);
    y += 4;
    doc.text('Roof top ' + q.systemTypeDocumentLabel + ' Power plant as follows:', 15, y);
    
    y += 10;
    
    // BOM Header
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Bill Of Material ' + q.systemTypeDocumentLabel + ' System', 15, y);
    
    y += 8;
    
    // BOM Table Header
    doc.setFontSize(8);
    doc.setFillColor(230, 230, 230);
    doc.rect(15, y, 180, 7, 'F');
    doc.text('Sr.No.', 17, y + 5);
    doc.text('Technical Details', 32, y + 5);
    doc.text('Makes', 85, y + 5);
    doc.text('Capacity', 125, y + 5);
    doc.text('Quantity', 165, y + 5);
    y += 7;
    
    doc.setFont('helvetica', 'normal');
    
    // Get panel brand name and DC/AC wire details
    const brandConfig = rates.solarPanels[q.panelBrand] || { name: 'INA' };
    const brandName = brandConfig.name;
    const dcWireSpec = (q.dcCable && q.dcCable.spec) || '1C x 4 SQmm Copper';
    const acWireSpec = (q.acCable && q.acCable.spec) || (phaseText === '1Ph' ? '2C x 6 SQmm Aluminium' : '4C x 10 SQmm Copper');
    const drainClipQty = q.panelCount * ((rates.components.drainClip && rates.components.drainClip.quantityPerPanel) || 2);
    
    // BOM rows - modules always collapse into a single row; DCR/Non-DCR split is internal only
    const panelCapacityLabel = q.systemSize + ' kW';
    const bomItems = [
        ...(q.kitDetails ? [['System Kit', q.kitDetails.brand, q.kitDetails.dcKw + ' kW kit', '1']] : []),
        ['Solar Module', brandName + ' (Bifacial)', panelCapacityLabel, String(q.panelCount)],
        ['PCU/Inverter', q.inverterConfig.name, q.inverterSpec || (q.inverterCapacity + 'kW (' + phaseText + ')'), '1'],
        ...(q.batteryInverterDetails ? [['Battery Inverter', q.batteryInverterDetails.brand, q.batteryInverterDetails.label, '1']] : []),
        ...(q.batteryDetails ? [['Battery', `${q.batteryDetails.brand} (${q.batteryDetails.chemistry})`, q.batteryDetails.model ? `${q.batteryDetails.label} · ${q.batteryDetails.model}` : q.batteryDetails.label, String(q.batteryDetails.quantity)]] : []),
        ['Complete Set of Structure', 'G.I Standard (Tata/Apollo)', 'As per MNRE Standards', '1 Set'],
        ['DC Cable', 'Polycab', dcWireSpec, 'As per Site'],
        ['Armoured Cable', 'Polycab', acWireSpec, 'As per Site'],
        ['Drain Clip', 'Universal 30mm', '30 MM', String(drainClipQty)],
        ['Earthing Set with LA', 'Standard', 'Set', '3'],
        ['DCDB', 'Standard', 'Set', '1'],
        ['ACDB', 'Standard', 'Set', '1'],
        ['Balance of system', 'Standard', 'Set', 'As per System'],
        ['Solar Meter', (rates.components.solarMeter && rates.components.solarMeter.brand) || 'L&T / Lauritz Knudsen', 'Set', '1']
    ].map((row, index) => [String(index + 1), ...row]);
    
    bomItems.forEach(item => {
        if (y > 265) { doc.addPage(); y = 20; }
        doc.text(item[0], 17, y + 5);
        doc.text(item[1], 32, y + 5);
        doc.text(item[2], 85, y + 5);
        doc.text(String(item[3]), 125, y + 5, { maxWidth: 35 });
        doc.text(String(item[4]), 165, y + 5);
        doc.setDrawColor(200, 200, 200);
        doc.line(15, y + 7, 195, y + 7);
        y += 8;
    });
    
    // Page 2 - Commercial Offer
    doc.addPage();
    y = 20;
    
    // Commercial Offer Header
    doc.setFillColor(40, 40, 40);
    doc.rect(15, y, 180, 8, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Commercial Offer', 105, y + 5.5, { align: 'center' });
    
    y += 12;
    doc.setTextColor(...darkColor);
    doc.setFontSize(9);
    
    // 1. Project Cost
    doc.setFont('helvetica', 'bold');
    doc.text('1', 17, y);
    doc.text('Project Cost', 25, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    doc.text('Plant Size', 30, y); doc.text(q.systemSize + ' KW (' + phaseText + ')', 80, y);
    y += 5;
    const offer = getCustomerOffer(q);
    if (q.perWattPricing) {
        doc.text('Rate', 30, y);
        doc.text('INR ' + q.perWattPricing.rate + ' per watt × ' + q.perWattPricing.watts.toLocaleString('en-IN') + ' W', 80, y);
        y += 5;
    }
    doc.text('System Cost', 30, y); doc.text('INR ' + q.breakdown.finalAmount.toLocaleString('en-IN') + '/- (GST PAID)', 80, y);
    y += 5;
    if (offer.centerSubsidy > 0) {
        doc.text('Central Subsidy', 30, y); doc.text('- INR ' + offer.centerSubsidy.toLocaleString('en-IN') + '/-', 80, y);
        y += 5;
    }
    if (offer.stateSubsidy > 0) {
        doc.text('State Subsidy', 30, y); doc.text('- INR ' + offer.stateSubsidy.toLocaleString('en-IN') + '/-', 80, y);
        y += 5;
    }
    if (offer.subsidyTotal === 0) {
        doc.text('Subsidy', 30, y); doc.text('None (Non-DCR)', 80, y);
        y += 5;
    }
    doc.setFont('helvetica', 'bold');
    doc.text('Price After Subsidy', 30, y); doc.text('INR ' + offer.afterSubsidy.toLocaleString('en-IN') + '/-', 80, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    doc.text('Annual Generation', 30, y); doc.text(offer.annualUnits.toLocaleString('en-IN') + ' units/year', 80, y);
    y += 5;
    doc.text('Annual Savings', 30, y); doc.text('INR ' + offer.annualSavings.toLocaleString('en-IN') + '/-', 80, y);
    y += 5;
    doc.text('Payback', 30, y); doc.text(offer.paybackYears + ' years', 80, y);
    y += 5;
    doc.text('Extra As', 30, y); doc.text('NIL', 80, y);
    y += 5;
    doc.text('Discom Charge', 30, y); doc.text('Included', 80, y);
    y += 8;
    doc.setDrawColor(200, 200, 200); doc.line(15, y, 195, y); y += 5;
    
    // 2. Payment Terms
    doc.setFont('helvetica', 'bold');
    doc.text('2', 17, y); doc.text('Payment Terms', 25, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    doc.text('• 10%-Mobilization advance against Work Order.', 30, y); y += 5;
    doc.text('• 85%-Before delivery of material', 30, y); y += 5;
    doc.text('• 5%-After successful Commissioning of plant.', 30, y); y += 8;
    doc.line(15, y, 195, y); y += 5;
    
    // 3. Project Completion
    doc.setFont('helvetica', 'bold');
    doc.text('3', 17, y); doc.text('Project Completion', 25, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    doc.text('10-15 Days from the Clear order and Advance Payment.', 30, y); y += 8;
    doc.line(15, y, 195, y); y += 5;
    
    // 4. Validity
    doc.setFont('helvetica', 'bold');
    doc.text('4', 17, y); doc.text('Validity of Offer', 25, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    doc.text('2 Days from the date of offer. After this period a confirmation must be Taken.', 30, y); y += 8;
    doc.line(15, y, 195, y); y += 5;
    
    // 5. Client Scope
    doc.setFont('helvetica', 'bold');
    doc.text('5', 17, y); doc.text('Client Scope', 25, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    const clientScope = [
        'Cleaning of solar modules in your scope.',
        'One Person from client side for basic training of operation of Solar PV system.',
        'Roof to be arranged and provided by the client.',
        'Electricity & Water shall be provided by client during the construction.',
        'Provide safe storage space for the material being used for solar power plant.',
        'Provide Electricity supply to synchronize the inverter on commissioning.',
        'Provide connection space in the LT panel to connect the Inverter Output.',
        'Internet Connection to be provided by the client for remote Monitoring.'
    ];
    clientScope.forEach(item => {
        if (y > 265) { doc.addPage(); y = 20; }
        doc.text('• ' + item, 30, y, { maxWidth: 160 }); y += 5;
    });
    y += 3;
    doc.line(15, y, 195, y); y += 5;
    
    // 6. Transportation
    doc.setFont('helvetica', 'bold');
    doc.text('6', 17, y); doc.text('Transportation', 25, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    doc.text('• All Transportation Included of abovementioned BOM up to site of installation.', 30, y); y += 8;
    doc.line(15, y, 195, y); y += 5;
    
    // 7. Official Fees
    doc.setFont('helvetica', 'bold');
    doc.text('7', 17, y); doc.text('Official Fees', 25, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    doc.text('Included', 30, y); y += 8;
    doc.line(15, y, 195, y); y += 5;
    
    // 8. Warranty
    doc.setFont('helvetica', 'bold');
    doc.text('8', 17, y); doc.text('Solar System Warranty', 25, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    doc.text('5 Year Complete System warranty.', 30, y); y += 5;
    doc.text('Solar Module Performance Warranty 30 Years (as per MNRE Norms)', 30, y); y += 5;
    doc.text('Solar Inverter 10 Years.', 30, y); y += 10;
    
    // Space requirement
    if (y > 240) { doc.addPage(); y = 20; }
    doc.setFont('helvetica', 'bold');
    doc.text('SPACE REQUIREMENT:', 15, y);
    doc.setFont('helvetica', 'normal');
    doc.text(' Shadow free space for installation of Solar Module.', 60, y);
    
    y += 10;
    doc.text('Hope the above will be in line with your requirements, however if you require further', 15, y); y += 4;
    doc.text('information please feel free to contact us.', 15, y);
    y += 8;
    doc.text('Thanking you and assuring you of our very best & prompt attention at all times.', 15, y);
    
    if (y > 155) { doc.addPage(); y = 20; }
    y += 10;
    doc.text('Yours Faithfully', 15, y);
    y += 8;
    doc.text('Thanks & regards,', 15, y);
    y += 7;
    doc.setFont('helvetica', 'bold');
    doc.text('For, ELLIPSE SOLAR', 15, y);
    y += 4;
    if (signoffData) doc.addImage(signoffData, 'PNG', 108, y, 78, 46);
    y += 48;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text('Saurav Gautam, Authorized Signatory', 108, y);
    y += 8;
    
    // Bank Details
    doc.setFont('helvetica', 'bold');
    doc.text("Company's Bank Details", 15, y);
    doc.text('ELLIPSE SOLAR', 120, y);
    y += 7;
    doc.setDrawColor(180, 180, 180);
    doc.line(15, y, 195, y); y += 7;
    doc.setFont('helvetica', 'normal');
    doc.text('Bank Name', 15, y); doc.text('', 120, y); y += 7;
    doc.line(15, y, 195, y); y += 7;
    doc.text('A/c no.', 15, y); doc.text('', 120, y); y += 7;
    doc.line(15, y, 195, y); y += 7;
    doc.text('Branch & IFSC Code', 15, y); doc.text('', 120, y);
    
    return doc;
}


// Helper function to calculate panel count
function calculatePanelCount(systemSize, wattage = 600) {
    const panelCount = Math.ceil((systemSize * 1000) / wattage);
    return `${panelCount} Nos`;
}

// Send WhatsApp message
function sendWhatsApp(phoneNumber, quotation) {
    const greeting = quotation.customerName ? `Hello ${quotation.customerName}!` : 'Hello!';
    const message = `${greeting}

Thank you for your interest in Ellipse Solar. Your quotation for a ${quotation.systemSize}kW solar system is ready.

*Final Amount:* ₹${quotation.breakdown.finalAmount.toLocaleString('en-IN')}

*System Details:*
- Panel Type: ${quotation.panelType}
- Inverter: ${quotation.inverterConfig.name}
- Est. Annual Generation: ${quotation.technicalDetails.estimatedAnnualGeneration.toLocaleString('en-IN')} kWh/year

For queries, contact us at info@ellipsesolar.com`;

    const encodedMessage = encodeURIComponent(message);
    const whatsappUrl = `https://wa.me/${phoneNumber}?text=${encodedMessage}`;
    
    window.open(whatsappUrl, '_blank');
}

// Send quotation summary via WhatsApp (triggered from Calculate button)
function sendQuotationWhatsApp(phoneNumber) {
    const customerName = document.getElementById('customerName').value || '';
    const systemSize = document.getElementById('systemSize').value || '3';
    const finalAmountEl = document.getElementById('quoteFinalAmountSummary');
    const finalAmount = finalAmountEl ? finalAmountEl.textContent : '';
    
    const greeting = customerName ? `Hello ${customerName}!` : 'Hello!';
    const message = `${greeting}

Thank you for your interest in *Ellipse Solar*. Here's your solar system quotation:

⚡ *System:* ${systemSize} kW Solar On-Grid
💰 *Total Price:* ${finalAmount} (GST Included)
${document.getElementById('panelCategory').value === 'nonDcr' ? '' : `
🏦 *Subsidy:*
• Central Govt. Subsidy: ₹78,000
• State Govt. Subsidy: ₹17,000
`}
✅ *What you get:*
• 30 Years Panel Performance Warranty
• 5 Years Complete Maintenance & Cooperation Warranty
• End-to-end process handling (Banking, DISCOM, Net Metering)
• Zero electricity bill
• Net metering enabled

📞 For more details, feel free to contact us.

_Ellipse Solar - Powering a Greener Tomorrow_ 🌿`;

    const encodedMessage = encodeURIComponent(message);
    const whatsappUrl = `https://wa.me/${phoneNumber}?text=${encodedMessage}`;
    
    window.open(whatsappUrl, '_blank');
}

// 'racecar' opens the sales tools. 'carrace' opens the same tools, and its rate list
// also shows costing and profit for internal use.
function salesAccessLevel() {
    const code = document.getElementById('adminCode');
    const value = code ? code.value : '';
    if (value === 'carrace') return 'profit';
    if (value === 'racecar') return 'sales';
    return '';
}

function syncPerWattAccess() {
    const unlocked = salesAccessLevel() !== '';
    const modeGroup = document.getElementById('perWattGroup');
    const rateGroup = document.getElementById('perWattRateGroup');
    const mode = document.getElementById('priceMode');
    if (modeGroup) modeGroup.style.display = unlocked ? '' : 'none';
    const showRate = unlocked && mode && mode.value === 'perWatt';
    if (rateGroup) rateGroup.style.display = showRate ? '' : 'none';
    if (!unlocked && mode) mode.value = 'components';
    syncPriceListOptions();
}

function applySalespersonPerWatt(params) {
    params.perWattRate = 0;
    const unlocked = salesAccessLevel() !== '';
    const mode = document.getElementById('priceMode');
    if (!unlocked || !mode || mode.value !== 'perWatt') return true;
    const rate = parseFloat(document.getElementById('perWattRate').value);
    if (!rate || rate <= 0) {
        alert('Enter the rate per watt.');
        return false;
    }
    params.perWattRate = rate;
    return true;
}

const adminCodeInput = document.getElementById('adminCode');
if (adminCodeInput) adminCodeInput.addEventListener('input', syncPerWattAccess);
const priceModeSelect = document.getElementById('priceMode');
if (priceModeSelect) priceModeSelect.addEventListener('change', syncPerWattAccess);

// Calculate button handler
calculateBtn.addEventListener('click', () => {
    const formData = new FormData(form);
    const params = Object.fromEntries(formData.entries());
    
    params.systemSize = parseFloat(params.systemSize);
    params.customerName = params.customerName || '';
    params.location = params.location || '';
    delete params.phoneNumber;
    delete params.salesperson;
    if (!applySalespersonPerWatt(params)) return;

    if (isKitPricePending(params.panelBrand)) {
        const brandName = (rates.solarPanels[params.panelBrand] || {}).name || 'This brand';
        alert(`${brandName} kit prices are to be updated. Only Tata kits can be quoted right now.`);
        return;
    }
    
    if (!params.systemSize) {
        alert('Please select a system size');
        return;
    }
    
    if (!rates) {
        alert('Configuration not loaded. Please refresh the page.');
        return;
    }
    
    loading.style.display = 'flex';
    
    try {
        const quotation = calculateQuotation(params);
        displayQuotation({ quotation });
        showLoanDetails(quotation.breakdown.finalAmount);
        
        const phoneNum = document.getElementById('phoneNumber').value;
        let actionsHTML = '<div style="text-align: center; margin-top: 15px;">';
        if (phoneNum) {
            actionsHTML += `
                <button type="button" onclick="sendQuotationWhatsApp('${phoneNum}')" class="btn btn-secondary" style="margin: 10px; background: #25D366; border-color: #25D366;">
                    💬 Send via WhatsApp
                </button>
            `;
        }
        actionsHTML += '<p style="color: #666; margin-top: 10px;">Click "Generate Quotation & PDF" to create the final document</p></div>';
        document.getElementById('quoteActions').innerHTML = actionsHTML;
    } catch (error) {
        alert('Error: ' + error.message);
    } finally {
        loading.style.display = 'none';
    }
});


// Log quotation to Google Sheets
const GOOGLE_SHEET_URL = 'https://script.google.com/macros/s/AKfycbzs-81APX5QnQyuftPkB3lz6zlHunk79R8Gvx_FrnALhwHk6RrNIFJefnVZ2z5l6WDeYw/exec';

function logToGoogleSheets(quotation, phoneNumber, salesperson) {
    const params = new URLSearchParams({
        date: quotation.date,
        salesperson: salesperson || '',
        customerName: quotation.customerName || '',
        phone: phoneNumber || '',
        location: quotation.location || '',
        systemSize: quotation.systemSize,
        panelBrand: quotation.panelBrand
    });

    // Use image beacon approach - most reliable, bypasses CORS completely
    const img = new Image();
    img.src = GOOGLE_SHEET_URL + '?' + params.toString();
    img.onload = () => console.log('Quotation logged to Google Sheets');
    img.onerror = () => console.log('Quotation logged to Google Sheets (beacon sent)');
}

// Form submit handler (Generate PDF)
form.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const formData = new FormData(form);
    const params = Object.fromEntries(formData.entries());
    
    params.systemSize = parseFloat(params.systemSize);
    params.customerName = params.customerName || '';
    params.location = params.location || '';
    const phoneNumber = params.phoneNumber;
    delete params.phoneNumber;
    const salesperson = params.salesperson || '';
    delete params.salesperson;
    if (!applySalespersonPerWatt(params)) return;

    if (isKitPricePending(params.panelBrand)) {
        const brandName = (rates.solarPanels[params.panelBrand] || {}).name || 'This brand';
        alert(`${brandName} kit prices are to be updated. Only Tata kits can be quoted right now.`);
        return;
    }
    
    if (!params.systemSize) {
        alert('Please select a system size');
        return;
    }
    
    if (!rates) {
        alert('Configuration not loaded. Please refresh the page.');
        return;
    }
    
    loading.style.display = 'flex';
    
    try {
        const quotation = calculateQuotation(params);
        displayQuotation({ quotation });
        showLoanDetails(quotation.breakdown.finalAmount);
        
        // Log to Google Sheets for tracking (do this first, before PDF which might fail)
        logToGoogleSheets(quotation, phoneNumber, salesperson);
        
        // Generate PDF
        const pdf = await generatePDF(quotation);
        
        let actionsHTML = `
            <div style="text-align: center;">
                <p style="color: green; margin-bottom: 15px; font-weight: 600;">
                    ✓ Quotation generated successfully!
                </p>
                <button onclick="downloadPDF()" class="btn btn-primary" style="margin: 10px;">
                    📥 Download PDF
                </button>
        `;
        
        if (phoneNumber) {
            actionsHTML += `
                <button onclick="sendToWhatsApp('${phoneNumber}')" class="btn btn-secondary" style="margin: 10px;">
                    💬 Send via WhatsApp
                </button>
            `;
        }

        const accessLevel = salesAccessLevel();
        if (accessLevel) {
            actionsHTML += `
                <button type="button" onclick="downloadPriceList()" class="btn btn-secondary" style="margin: 10px;">
                    ${accessLevel === 'profit' ? 'Generate Price List (Costing + Profit)' : 'Generate Price List'}
                </button>
            `;
        }
        
        actionsHTML += '</div>';
        document.getElementById('quoteActions').innerHTML = actionsHTML;
        
        // Store PDF globally for download
        window.currentPDF = pdf;
        window.currentQuotation = quotation;
        window.currentPhoneNumber = phoneNumber;
        
    } catch (error) {
        alert('Error: ' + error.message);
    } finally {
        loading.style.display = 'none';
    }
});

function quoteRateListAmount(brand, panelType, category, systemSize) {
    return quoteRateListBreakdown(brand, panelType, category, systemSize).final;
}

// The default quote for one rate list cell, split into costing (material plus fixed
// charges, before GST), profit, and the final GST-included rate.
function quoteRateListBreakdown(brand, panelType, category, systemSize) {
    const mixed = category === 'mixed';
    const phaseType = systemSize < THREE_PHASE_FROM_KW ? '1ph' : '3ph';
    // Use the inverter the form selects by default, so the list matches a real quote
    const inverter = defaultInverterTier(listInverterTiers('ongrid', 'polycab'), systemSize, phaseType);
    const quotation = calculateQuotation({
        systemSize,
        panelBrand: brand,
        panelCapacity: '',
        panelType,
        panelCategory: mixed ? 'mixed' : category,
        dcrCapacity: mixed ? 3 : '',
        nonDcrCapacity: mixed ? Math.max(0, systemSize - 3) : '',
        inverterCapacity: inverter.kw,
        inverterTierKey: inverter.key,
        inverterBrand: 'polycab',
        systemType: 'ongrid',
        batteryBackup: 'no',
        structureBrand: 'tata',
        phaseType,
        siteType: 'standard',
        numberOfFloors: 1,
        commission: 0,
        discount: 0
    });
    const b = quotation.breakdown;
    return {
        cost: Math.round(b.totalMaterialCost + b.totalAdditionalCharges),
        profit: Math.round(b.profitAmount),
        final: Math.round(b.finalAmount)
    };
}

function priceListDateParts(now = new Date()) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const fullMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const day = now.getDate();
    const month = now.getMonth();
    const year = now.getFullYear();
    const padded = String(day).padStart(2, '0');
    return {
        display: `${day} ${fullMonths[month]} ${year}`,
        file: `${padded}-${months[month]}-${year}`
    };
}

const PRICE_LIST_SIZES = Array.from({ length: 18 }, (_, i) => i + 3);
const PRICE_LIST_GROUPS = [
    {
        key: 'adani',
        title: 'Adani / Waaree',
        brand: 'adani',
        note: 'Adani live rates (Waaree grouped with Adani)',
        fallback: { brand: 'waree', note: 'Waaree live rates (Adani not available in this panel type)' }
    },
    { key: 'ina', title: 'INA / Premier', brand: 'ina', note: 'INA live rates (Premier grouped with INA)' }
];
const PRICE_LIST_TECHS = [
    { key: 'topcon', title: 'TOPCon', type: 'topcon_bifacial' },
    { key: 'monoperc', title: 'MonoPERC', type: 'monoperc_bifacial' }
];

// The costing + profit list covers TOPCon only
function priceListTechs(withProfit) {
    return PRICE_LIST_TECHS.filter(tech => !withProfit || tech.key === 'topcon');
}

function priceListGroupFor(group, tech) {
    return group.fallback && !isPanelTypeAvailable(group.brand, tech.type)
        ? { ...group, ...group.fallback }
        : group;
}

// Changes typed in Price List Options. They live only in this page, so a refresh brings
// back the live rates. Profit is kept as the change from the live profit, because the
// MonoPERC page of Adani / Waaree starts from Waaree's own profit.
let priceListEdits = { panelRates: {}, profitChange: { adani: {}, ina: {} } };
const priceListView = { group: 'ina', tech: 'topcon', category: 'dcr' };

function priceListIsEdited() {
    return Object.keys(priceListEdits.panelRates).length > 0
        || Object.values(priceListEdits.profitChange).some(changes => Object.keys(changes).length > 0);
}

function priceListProfit(brandConfig, kw) {
    return getBrandProfit(brandConfig, kw, kw < THREE_PHASE_FROM_KW ? '1ph' : '3ph');
}

// Runs work with the typed rates in place of the live ones, so the list uses exactly the
// same calculation as a quotation.
function withPriceListRates(work) {
    if (!priceListIsEdited()) return work();
    const liveRates = rates;
    const typed = JSON.parse(JSON.stringify(liveRates));
    PRICE_LIST_GROUPS.forEach(group => {
        const brands = new Set();
        PRICE_LIST_TECHS.forEach(tech => {
            const brand = priceListGroupFor(group, tech).brand;
            brands.add(brand);
            ['dcr', 'nonDcr'].forEach(category => {
                const rate = priceListEdits.panelRates[`${group.key}.${tech.key}.${category}`];
                if (rate != null) typed.solarPanels[brand][tech.key][category].pricePerWatt = rate;
            });
        });
        brands.forEach(brand => {
            const config = typed.solarPanels[brand];
            Object.entries(priceListEdits.profitChange[group.key]).forEach(([kw, change]) => {
                const profit = priceListProfit(liveRates.solarPanels[brand], Number(kw)) + change;
                config.profitByCapacity[kw] = profit;
                if (config.profitByCapacity3ph) config.profitByCapacity3ph[kw] = profit;
            });
        });
    });
    rates = typed;
    try {
        return work();
    } finally {
        rates = liveRates;
    }
}

function priceListViewRow(kw) {
    const tech = PRICE_LIST_TECHS.find(t => t.key === priceListView.tech);
    const group = priceListGroupFor(PRICE_LIST_GROUPS.find(g => g.key === priceListView.group), tech);
    const category = priceListView.category === 'mixed' && kw <= 3 ? 'dcr' : priceListView.category;
    return withPriceListRates(() => quoteRateListBreakdown(group.brand, tech.type, category, kw));
}

function changePriceListProfit(kw, amount) {
    const changes = priceListEdits.profitChange[priceListView.group];
    const total = (changes[kw] || 0) + amount;
    if (Math.abs(total) < 0.5) delete changes[kw];
    else changes[kw] = total;
}

// The final rate decides the profit. The second pass removes the last rupee of rounding.
function setPriceListFinal(kw, final) {
    for (let pass = 0; pass < 2; pass++) {
        const gap = final - priceListViewRow(kw).final;
        if (gap) changePriceListProfit(kw, gap / (1 + rates.gstRate));
    }
}

function setPriceListPanelRate(key, rate) {
    const [groupKey, techKey, category] = key.split('.');
    const tech = PRICE_LIST_TECHS.find(t => t.key === techKey);
    const brand = priceListGroupFor(PRICE_LIST_GROUPS.find(g => g.key === groupKey), tech).brand;
    if (rate === rates.solarPanels[brand][techKey][category].pricePerWatt) delete priceListEdits.panelRates[key];
    else priceListEdits.panelRates[key] = rate;
}

function buildPriceListOptions(box) {
    const techs = priceListTechs(salesAccessLevel() === 'profit');
    const categories = [['dcr', 'Full DCR'], ['nonDcr', 'Full Non-DCR']];
    if (techs.length > 1) categories.push(['mixed', '3 kW DCR + rest Non-DCR']);
    if (!techs.some(tech => tech.key === priceListView.tech)) priceListView.tech = 'topcon';
    if (!categories.some(([key]) => key === priceListView.category)) priceListView.category = 'dcr';

    box.innerHTML = `
        <div class="plo-head">
            <strong>Price List Options</strong>
            <button type="button" class="plo-link" data-plo="reset">Reset to live rates</button>
        </div>
        <p class="plo-note">For the price list PDF only. Quotations keep the live rates.</p>

        <h4>Panel rate (₹ per watt, before GST)</h4>
        <table class="plo-table">
            <thead><tr><th></th><th>DCR</th><th>Non-DCR</th></tr></thead>
            <tbody>${PRICE_LIST_GROUPS.map(group => techs.map(tech => `
                <tr>
                    <th>${group.title}${techs.length > 1 ? `<br><span>${tech.title}</span>` : ''}</th>
                    ${['dcr', 'nonDcr'].map(category => `
                    <td><input type="text" inputmode="decimal" autocomplete="off" data-panel="${group.key}.${tech.key}.${category}"
                        aria-label="${group.title} ${tech.title} ${category === 'dcr' ? 'DCR' : 'Non-DCR'} panel rate"></td>`).join('')}
                </tr>`).join('')).join('')}
            </tbody>
        </table>

        <h4>Profit for each size</h4>
        <div class="plo-tabs">${PRICE_LIST_GROUPS.map(group => `
            <button type="button" data-group="${group.key}">${group.title}</button>`).join('')}
        </div>
        <label class="plo-row">Show costing and final for
            <select data-plo="view">${techs.map(tech => categories.map(([key, title]) => `
                <option value="${tech.key}.${key}">${techs.length > 1 ? `${tech.title}, ` : ''}${title}</option>`).join('')).join('')}
            </select>
        </label>
        <div class="plo-row">
            <span>All sizes: ₹</span>
            <input type="text" inputmode="numeric" autocomplete="off" value="500" data-plo="step" aria-label="Rupees per kW">
            <span>per kW</span>
            <button type="button" data-plo="add">+ Add</button>
            <button type="button" data-plo="reduce">− Reduce</button>
        </div>
        <table class="plo-table plo-sizes">
            <thead><tr><th>kW</th><th>Costing</th><th>Profit</th><th>Final (with GST)</th></tr></thead>
            <tbody>${PRICE_LIST_SIZES.map(kw => `
                <tr>
                    <th>${kw}</th>
                    <td data-cost="${kw}"></td>
                    <td><input type="text" inputmode="numeric" autocomplete="off" data-profit="${kw}" aria-label="${kw} kW profit"></td>
                    <td><input type="text" inputmode="numeric" autocomplete="off" data-final="${kw}" aria-label="${kw} kW final rate"></td>
                </tr>`).join('')}
            </tbody>
        </table>
        <p class="plo-note">Type a profit or a final rate, the other one follows. One profit is used for DCR and Non-DCR, so both change together.</p>
        <p class="plo-status" data-plo="status"></p>
        <button type="button" class="btn btn-primary plo-create" data-plo="create">OK, Create Price List PDF</button>
    `;
    box.dataset.level = salesAccessLevel();
}

function renderPriceListOptions() {
    const box = document.getElementById('priceListOptions');
    const show = value => Math.round(value).toLocaleString('en-IN');
    box.querySelectorAll('[data-panel]').forEach(input => {
        const [groupKey, techKey, category] = input.dataset.panel.split('.');
        const tech = PRICE_LIST_TECHS.find(t => t.key === techKey);
        const brand = priceListGroupFor(PRICE_LIST_GROUPS.find(g => g.key === groupKey), tech).brand;
        const typed = priceListEdits.panelRates[input.dataset.panel];
        input.value = (typed != null ? typed : rates.solarPanels[brand][techKey][category].pricePerWatt).toFixed(2);
        input.classList.toggle('changed', typed != null);
    });
    box.querySelectorAll('[data-group]').forEach(button => {
        button.classList.toggle('active', button.dataset.group === priceListView.group);
    });
    box.querySelector('[data-plo="view"]').value = `${priceListView.tech}.${priceListView.category}`;

    const changes = priceListEdits.profitChange[priceListView.group];
    const belowCost = [];
    PRICE_LIST_SIZES.forEach(kw => {
        const row = priceListViewRow(kw);
        const profit = box.querySelector(`[data-profit="${kw}"]`);
        const final = box.querySelector(`[data-final="${kw}"]`);
        box.querySelector(`[data-cost="${kw}"]`).textContent = show(row.cost);
        profit.value = show(row.profit);
        final.value = show(row.final);
        [profit, final].forEach(input => {
            input.classList.toggle('changed', changes[kw] != null);
            input.classList.toggle('loss', row.profit < 0);
        });
        if (row.profit < 0) belowCost.push(`${kw} kW`);
    });

    const status = box.querySelector('[data-plo="status"]');
    const count = Object.keys(priceListEdits.panelRates).length
        + Object.values(priceListEdits.profitChange).reduce((sum, sizes) => sum + Object.keys(sizes).length, 0);
    status.classList.toggle('loss', belowCost.length > 0);
    if (belowCost.length) status.textContent = `Selling below costing: ${belowCost.join(', ')}.`;
    else status.textContent = count
        ? `${count} value${count > 1 ? 's' : ''} changed from the live rates.`
        : 'Live rates, nothing changed.';
}

function syncPriceListOptions() {
    const box = document.getElementById('priceListOptions');
    const level = salesAccessLevel();
    box.hidden = !level || !rates;
    if (box.hidden) return;
    if (box.dataset.level !== level) buildPriceListOptions(box);
    renderPriceListOptions();
}

(function wirePriceListOptions() {
    const box = document.getElementById('priceListOptions');
    const number = input => parseFloat(input.value.replace(/[^\d.-]/g, ''));

    box.addEventListener('change', (e) => {
        const input = e.target;
        const value = number(input);
        const size = Number(input.dataset.profit || input.dataset.final);
        if (input.dataset.plo === 'view') {
            [priceListView.tech, priceListView.category] = input.value.split('.');
        } else if (input.dataset.panel) {
            if (value > 0) setPriceListPanelRate(input.dataset.panel, value);
        } else if (input.dataset.profit) {
            if (Number.isFinite(value)) changePriceListProfit(size, Math.round(value) - priceListViewRow(size).profit);
        } else if (input.dataset.final) {
            if (value > 0) setPriceListFinal(size, Math.round(value));
        } else {
            return;
        }
        renderPriceListOptions();
    });

    box.addEventListener('click', (e) => {
        const button = e.target.closest('button');
        if (!button) return;
        const action = button.dataset.plo;
        if (action === 'create') {
            downloadPriceList();
            return;
        }
        if (button.dataset.group) {
            priceListView.group = button.dataset.group;
        } else if (action === 'reset') {
            priceListEdits = { panelRates: {}, profitChange: { adani: {}, ina: {} } };
        } else if (action === 'add' || action === 'reduce') {
            const step = Math.abs(number(box.querySelector('[data-plo="step"]'))) || 0;
            PRICE_LIST_SIZES.forEach(kw => changePriceListProfit(kw, (action === 'add' ? step : -step) * kw));
        }
        renderPriceListOptions();
    });

    // Enter would submit the quotation form
    box.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
        e.preventDefault();
        e.target.blur();
    });
})();

function generatePriceListPDF(generatedOn = new Date(), options = {}) {
    const withProfit = Boolean(options.withProfit);
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const dated = priceListDateParts(generatedOn);
    const sizes = PRICE_LIST_SIZES;
    const techs = priceListTechs(withProfit);
    const edited = priceListIsEdited();

    const money = value => 'Rs ' + Number(value).toLocaleString('en-IN');
    let first = true;

    PRICE_LIST_GROUPS.forEach(mainGroup => {
        techs.forEach(tech => {
            const group = priceListGroupFor(mainGroup, tech);
            let note = edited ? `${group.title} rates` : group.note;
            if (edited && withProfit) {
                const panel = rates.solarPanels[group.brand][tech.key];
                note += `. Panel rate used: DCR Rs ${panel.dcr.pricePerWatt}/W, Non-DCR Rs ${panel.nonDcr.pricePerWatt}/W`;
            }
            if (!first) doc.addPage('a4', 'landscape');
            first = false;

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(16);
            doc.setTextColor(11, 61, 92);
            doc.text(withProfit ? 'Ellipse Solar — Internal Rate List (Costing + Profit)' : 'Ellipse Solar — Telecaller Rate List', 14, 14);
            doc.setFontSize(10);
            doc.text(`Price list as of ${dated.display}`, 283, 14, { align: 'right' });
            doc.setFontSize(12);
            doc.text(`${group.title}  ·  ${tech.title}`, 14, 22);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(70, 70, 70);
            doc.text(note + '. On-grid, GST 8.9% included. No battery. 1 Phase for 3-5 kW, 3 Phase for 6-20 kW.', 14, 28);

            // The costing + profit list shows full DCR and full Non-DCR only, with no mixed column
            const categoryTitles = withProfit
                ? ['Full DCR', 'Full Non-DCR']
                : ['Full DCR', 'Full Non-DCR', '3 kW DCR + rest Non-DCR'];
            const headers = ['Capacity', ...categoryTitles];
            const colW = withProfit ? [35, 39, 39, 39, 39, 39, 39] : [40, 70, 70, 80];
            const startX = 14;
            let y = 36;
            const rowH = withProfit ? 7 : 8;

            const drawRow = (cells, header) => {
                let x = startX;
                cells.forEach((cell, i) => {
                    doc.setFillColor(header ? 11 : (y % 16 < 8 ? 244 : 255), header ? 61 : 248, header ? 92 : 250);
                    if (header) doc.setFillColor(11, 61, 92);
                    doc.rect(x, y, colW[i], rowH, header ? 'F' : 'S');
                    if (header) {
                        doc.setTextColor(255, 255, 255);
                        doc.setFont('helvetica', 'bold');
                    } else if (withProfit && i > 0 && i % 3 === 2) {
                        doc.setTextColor(20, 110, 50);
                        doc.setFont('helvetica', 'bold');
                    } else {
                        doc.setTextColor(30, 30, 30);
                        doc.setFont('helvetica', i === 0 || (withProfit && i > 0 && i % 3 === 0) ? 'bold' : 'normal');
                    }
                    doc.setFontSize(withProfit ? 8 : 9);
                    const label = String(cell);
                    const tx = i === 0 ? x + 3 : x + colW[i] - 3;
                    doc.text(label, tx, y + 5.4, { align: i === 0 ? 'left' : 'right' });
                    x += colW[i];
                });
                y += rowH;
            };

            if (withProfit) {
                // Two header rows: each panel category spans its Costing / Profit / Final columns.
                // jsPDF text changes the fill colour, so each box sets its colours again.
                const headerCell = (cx, cy, w, h, label, textX, textY, align) => {
                    doc.setFillColor(11, 61, 92);
                    doc.setDrawColor(255, 255, 255);
                    doc.rect(cx, cy, w, h, 'FD');
                    doc.setTextColor(255, 255, 255);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(8);
                    doc.text(label, textX, textY, { align });
                };
                let x = startX;
                headerCell(x, y, colW[0], rowH * 2, 'Capacity', x + 3, y + rowH + 1.6, 'left');
                x += colW[0];
                categoryTitles.forEach((title, c) => {
                    const span = colW[1 + c * 3] + colW[2 + c * 3] + colW[3 + c * 3];
                    headerCell(x, y, span, rowH, title, x + span / 2, y + 4.8, 'center');
                    x += span;
                });
                y += rowH;
                x = startX + colW[0];
                categoryTitles.forEach((title, c) => {
                    ['Costing', 'Profit', 'Final'].forEach((label, k) => {
                        const w = colW[1 + c * 3 + k];
                        headerCell(x, y, w, rowH, label, x + w - 3, y + 4.8, 'right');
                        x += w;
                    });
                });
                doc.setDrawColor(0, 0, 0);
                y += rowH;
                sizes.forEach(kw => {
                    const dcr = quoteRateListBreakdown(group.brand, tech.type, 'dcr', kw);
                    const ndcr = quoteRateListBreakdown(group.brand, tech.type, 'nonDcr', kw);
                    const cells = [`${kw} kW`];
                    [dcr, ndcr].forEach(q => {
                        cells.push(money(q.cost), money(q.profit), money(q.final));
                    });
                    drawRow(cells, false);
                });
            } else {
            drawRow(headers, true);
            sizes.forEach(kw => {
                const dcr = quoteRateListAmount(group.brand, tech.type, 'dcr', kw);
                const ndcr = quoteRateListAmount(group.brand, tech.type, 'nonDcr', kw);
                const mixed = kw <= 3 ? dcr : quoteRateListAmount(group.brand, tech.type, 'mixed', kw);
                drawRow([
                    `${kw} kW`,
                    money(dcr),
                    money(ndcr),
                    money(mixed) + (kw === 3 ? ' *' : '')
                ], false);
            });
            }

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(90, 90, 90);
            doc.text(withProfit
                ? `These are the prices as of ${dated.display}. Polycab inverter, TATA structure, 1-floor rooftop, no sales category.`
                : `These are the prices as of ${dated.display}. * 3 kW mixed is the same as full DCR. Polycab inverter, TATA structure, 1-floor rooftop, no sales category.`, 14, y + 8);
            if (withProfit) {
                doc.text('Costing = panels, inverter, structure and other material + transport, commission, DISCOM and civil work, before GST. Final = (Costing + Profit) + 8.9% GST.', 14, y + 13);
            }
        });
    });

    stampPriceListWatermark(doc, dated, withProfit
        ? `Confidential — Ellipse Solar internal costing and profit as of ${dated.display}. Management only. Do not share or reuse.`
        : undefined);
    doc.priceListFileDate = dated.file;
    return doc;
}

function stampPriceListWatermark(doc, dated, footerText) {
    const pageCount = doc.internal.getNumberOfPages();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const mark = 'ELLIPSE SOLAR  •  CONFIDENTIAL  •  INTERNAL USE ONLY';
    const sub = `Not for sharing or reuse  •  ${dated.display}`;
    const canFade = typeof doc.GState === 'function';

    for (let page = 1; page <= pageCount; page++) {
        doc.setPage(page);
        if (canFade) {
            doc.saveGraphicsState();
            doc.setGState(new doc.GState({ opacity: 0.16 }));
            doc.setTextColor(176, 32, 32);
        } else {
            doc.setTextColor(220, 190, 190);
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(26);
        doc.text(mark, pageWidth / 2, pageHeight / 2 - 4, { align: 'center', angle: 28 });
        doc.setFontSize(14);
        doc.text(sub, pageWidth / 2, pageHeight / 2 + 10, { align: 'center', angle: 28 });
        if (canFade) {
            doc.restoreGraphicsState();
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(140, 40, 40);
        doc.text(
            footerText || `Confidential — Ellipse Solar price list as of ${dated.display}. For company telecallers only. Do not share or reuse.`,
            pageWidth / 2,
            pageHeight - 6,
            { align: 'center' }
        );
    }
}

function downloadPriceList() {
    if (!salesAccessLevel()) {
        alert('Enter the sales access code first.');
        return;
    }
    if (!rates) {
        alert('Configuration not loaded. Please refresh the page.');
        return;
    }
    loading.style.display = 'flex';
    setTimeout(() => {
        try {
            const generatedOn = new Date();
            const withProfit = salesAccessLevel() === 'profit';
            const doc = withPriceListRates(() => generatePriceListPDF(generatedOn, { withProfit }));
            const stamp = doc.priceListFileDate || priceListDateParts(generatedOn).file;
            doc.save(withProfit
                ? `Ellipse_Solar_Internal_Rate_List_Costing_Profit_${stamp}.pdf`
                : `Ellipse_Solar_Telecaller_Rate_List_${stamp}.pdf`);
        } catch (error) {
            alert('Error: ' + error.message);
        } finally {
            loading.style.display = 'none';
        }
    }, 50);
}

// Download PDF function
function downloadPDF() {
    if (window.currentPDF && window.currentQuotation) {
        const q = window.currentQuotation;
        const customerTag = q.customerName ? q.customerName.replace(/\s+/g, '_') : 'Customer';
        const capacity = q.systemSize + 'KW';
        const phase = (q.phaseType === '3ph' || q.phaseType === '3phase') ? '3Ph' : '1Ph';
        const filename = `${customerTag}_${capacity}_${phase}_ellipse_solar_quotation.pdf`;
        window.currentPDF.save(filename);
    }
}

// Send to WhatsApp function
function sendToWhatsApp(phoneNumber) {
    if (window.currentQuotation) {
        sendWhatsApp(phoneNumber, window.currentQuotation);
    }
}

// Installed app (tablet or phone) or the Android app, whose WebView does not report
// standalone: Android can keep the app open for days, so look for a newer portal version
// whenever it comes to the front and every 5 minutes. A fresh form reloads by itself;
// once someone has typed, a bar asks first so no entry is lost.
(function keepInstalledAppLatest() {
    if (!window.EllipseApp && !window.matchMedia('(display-mode: standalone)').matches) return;

    const currentVersion = document.getElementById('portalVersion').textContent.trim();
    let formTouched = false;
    ['input', 'change'].forEach(type => document.addEventListener(type, (e) => {
        if (e.isTrusted) formTouched = true;
    }, true));

    function showUpdateBar(version) {
        let bar = document.getElementById('appUpdateBar');
        if (!bar) {
            bar = document.createElement('button');
            bar.id = 'appUpdateBar';
            bar.type = 'button';
            bar.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:9999;padding:16px;'
                + 'border:0;border-radius:10px;background:#2C3345;color:#fff;font-size:16px;font-weight:600;'
                + 'font-family:inherit;box-shadow:0 8px 24px rgba(0,0,0,0.25);cursor:pointer;';
            bar.addEventListener('click', () => window.location.reload());
            document.body.appendChild(bar);
        }
        bar.textContent = `New version ${version} is ready. Finish this quotation, then tap here to update.`;
    }

    async function checkForUpdate() {
        if (document.visibilityState !== 'visible') return;
        try {
            const response = await fetch(window.location.pathname, { cache: 'no-store' });
            if (!response.ok) return;
            const match = (await response.text()).match(/id="portalVersion">\s*([\d.]+)/);
            if (!match || match[1] === currentVersion) return;
            // Reload by itself only once per version, so a slow server copy cannot cause a loop.
            if (!formTouched && sessionStorage.getItem('appReloadedFor') !== match[1]) {
                sessionStorage.setItem('appReloadedFor', match[1]);
                window.location.reload();
            } else {
                showUpdateBar(match[1]);
            }
        } catch (error) {
            // No internet right now: the next check tries again.
        }
    }

    checkForUpdate();
    document.addEventListener('visibilitychange', checkForUpdate);
    setInterval(checkForUpdate, 5 * 60 * 1000);
})();
