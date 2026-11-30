export interface FixedMonthRow {
  month: number;
  due: number;
  duePct: number;
  payout: number;
  payoutPct: number;
  isCompany: boolean;
  payoutDisplay: string;
}

export interface FixedPlanDetails {
  chitValue: number;
  months: number;
  members: number;
  monthlyDue: number;       // Month 1 due (5% of chit value)
  month1Due: number;        // Month 1 due (5% of chit value)
  standardDue: number;      // Months 2-8 due (3.75% of chit value)
  postDrawFee: number;      // 1% of chit value
  postDrawTotalDue: number; // standardDue + postDrawFee
  minPayout: number;        // Month 2 payout (70% of chit value)
  maxPayout: number;        // Month 20 payout (95% of chit value)
  totalDue: number;         // Total dues across 20 months (e.g. 84,350 for 1L)
  schedule: FixedMonthRow[];
}

export interface AuctionMonthRow {
  month: number;
  discountPct: number;
  totalDiscount: number;
  payout: number;
  commission: number;
  dividend: number;
  netDue: number;
}

export interface AuctionPlanDetails {
  chitValue: number;
  months: number;
  members: number;
  grossDue: number;
  commission: number;
  minNetDue: number;
  maxNetDue: number;
  minPayout: number;
  maxPayout: number;
  totalInvested: number;
  totalDividends: number;
  schedule: AuctionMonthRow[];
}

/**
 * Official Jenista Chits Fixed Scheme Schedule (Poster 1)
 * 20 Months - 20 Members
 * Fixed Monthly Due = 5.00% of Chit Value (e.g. ₹5,000 for 1L, ₹10,000 for 2L, ₹25,000 for 5L, ₹50,000 for 10L)
 * Month 1: Due = 5.00%, Payment = Company Chit
 * Month 2: Due = 5.00%, Payment = 95.00% (e.g. ₹95,000 for 1L)
 * Month 3: Due = 5.00%, Payment = 96.00% (e.g. ₹96,000 for 1L)
 * Month 4: Due = 5.00%, Payment = 97.00% (e.g. ₹97,000 for 1L)
 * Month 5: Due = 5.00%, Payment = 98.00% (e.g. ₹98,000 for 1L)
 * Month 6: Due = 5.00%, Payment = 99.00% (e.g. ₹99,000 for 1L)
 * Month 7: Due = 5.00%, Payment = 100.00% (e.g. ₹1,00,000 for 1L)
 * Month 8: Due = 5.00%, Payment = 101.00% (e.g. ₹1,01,000 for 1L)
 * Month 9: Due = 5.00%, Payment = 102.00% (e.g. ₹1,02,000 for 1L)
 * Month 10: Due = 5.00%, Payment = 103.00% (e.g. ₹1,03,000 for 1L)
 * Month 11: Due = 5.00%, Payment = 104.00% (e.g. ₹1,04,000 for 1L)
 * Month 12: Due = 5.00%, Payment = 105.00% (e.g. ₹1,05,000 for 1L)
 * Month 13: Due = 5.00%, Payment = 106.00% (e.g. ₹1,06,000 for 1L)
 * Month 14: Due = 5.00%, Payment = 107.00% (e.g. ₹1,07,000 for 1L)
 * Month 15: Due = 5.00%, Payment = 108.00% (e.g. ₹1,08,000 for 1L)
 * Month 16: Due = 5.00%, Payment = 109.00% (e.g. ₹1,09,000 for 1L)
 * Month 17: Due = 5.00%, Payment = 110.00% (e.g. ₹1,10,000 for 1L)
 * Month 18: Due = 5.00%, Payment = 111.00% (e.g. ₹1,11,000 for 1L)
 * Month 19: Due = 5.00%, Payment = 112.00% (e.g. ₹1,12,000 for 1L)
 * Month 20: Due = 5.00%, Payment = 113.00% (e.g. ₹1,13,000 for 1L)
 *
 * Rule 7: Prized Member Post-Draw Installment:
 * Standard Due (5%) + 1% Post-Draw Fee = 6% of Chit Value
 * ₹1,00,000: ₹5,000 + ₹1,000 = ₹6,000/mo
 * ₹2,00,000: ₹10,000 + ₹2,000 = ₹12,000/mo
 * ₹5,00,000: ₹25,000 + ₹5,000 = ₹30,000/mo
 * ₹10,00,000: ₹50,000 + ₹10,000 = ₹60,000/mo
 */
export const fixedScheduleRatioMatrix: { month: number; duePct: number; paymentPct: number; isCompany?: boolean }[] = [
  { month: 1, duePct: 0.05, paymentPct: 0, isCompany: true },
  { month: 2, duePct: 0.05, paymentPct: 0.95 },
  { month: 3, duePct: 0.05, paymentPct: 0.96 },
  { month: 4, duePct: 0.05, paymentPct: 0.97 },
  { month: 5, duePct: 0.05, paymentPct: 0.98 },
  { month: 6, duePct: 0.05, paymentPct: 0.99 },
  { month: 7, duePct: 0.05, paymentPct: 1.00 },
  { month: 8, duePct: 0.05, paymentPct: 1.01 },
  { month: 9, duePct: 0.05, paymentPct: 1.02 },
  { month: 10, duePct: 0.05, paymentPct: 1.03 },
  { month: 11, duePct: 0.05, paymentPct: 1.04 },
  { month: 12, duePct: 0.05, paymentPct: 1.05 },
  { month: 13, duePct: 0.05, paymentPct: 1.06 },
  { month: 14, duePct: 0.05, paymentPct: 1.07 },
  { month: 15, duePct: 0.05, paymentPct: 1.08 },
  { month: 16, duePct: 0.05, paymentPct: 1.09 },
  { month: 17, duePct: 0.05, paymentPct: 1.10 },
  { month: 18, duePct: 0.05, paymentPct: 1.11 },
  { month: 19, duePct: 0.05, paymentPct: 1.12 },
  { month: 20, duePct: 0.05, paymentPct: 1.13 },
];

/**
 * Auto-calculates the complete schedule for a Fixed Chit Plan (20, 25, or custom months).
 */
export const calculateFixedPlanSchedule = (chitValue: number, months: number = 20): FixedPlanDetails => {
  const members = months;
  const postDrawFee = Math.round(chitValue * 0.01);
  const monthlyDue = Math.round(chitValue / months);
  let totalDue = 0;

  const schedule: FixedMonthRow[] = [];

  for (let m = 1; m <= months; m++) {
    const isCompany = m === 1;
    // Payout starts at 95% at Month 2, incrementing by 1% each month up to month N
    const payoutPct = isCompany ? 0 : 0.95 + ((m - 2) * 0.01);
    const duePct = 1 / months;
    const due = monthlyDue;
    const payout = isCompany ? 0 : Math.round(chitValue * payoutPct);
    const payoutDisplay = isCompany ? 'Company' : payout.toLocaleString('en-IN');

    totalDue += due;

    schedule.push({
      month: m,
      due,
      duePct,
      payout,
      payoutPct,
      isCompany,
      payoutDisplay,
    });
  }

  const eligiblePayouts = schedule.filter(r => !r.isCompany).map(r => r.payout);

  return {
    chitValue,
    months,
    members,
    monthlyDue,
    month1Due: monthlyDue,
    standardDue: monthlyDue,
    postDrawFee,
    postDrawTotalDue: monthlyDue + postDrawFee,
    minPayout: eligiblePayouts.length > 0 ? Math.min(...eligiblePayouts) : Math.round(chitValue * 0.95),
    maxPayout: eligiblePayouts.length > 0 ? Math.max(...eligiblePayouts) : Math.round(chitValue * (0.95 + ((months - 2) * 0.01))),
    totalDue,
    schedule,
  };
};

// Standard Tamil Nadu 20-Month Reverse Auction Discount percentages
const defaultDiscountSchedule = [
  5,   // Month 1 (Foreman Chit: 5% commission, full net payout)
  30,  // Month 2 (Max Auction Cap: 30%)
  28,  // Month 3
  26,  // Month 4
  24,  // Month 5
  22,  // Month 6
  20,  // Month 7
  18,  // Month 8
  16,  // Month 9
  15,  // Month 10
  14,  // Month 11
  13,  // Month 12
  12,  // Month 13
  11,  // Month 14
  10,  // Month 15
  9,   // Month 16
  8,   // Month 17
  7,   // Month 18
  6,   // Month 19
  5,   // Month 20 (Foreman commission only)
];

/**
 * Auto-calculates the complete schedule for an Auction Chit Plan (20, 25, or custom months).
 * Rule:
 * - Gross Due = Chit Value / months
 * - Foreman Commission = 5% of Chit Value
 * - Divisible discount = Total Bid Discount - Foreman Commission
 * - Dividend per member = Divisible discount / members
 * - Net Due = Gross Due - Dividend per member
 * - Payout = Chit Value - Total Bid Discount
 */
export const calculateAuctionPlanSchedule = (chitValue: number, months: number = 20): AuctionPlanDetails => {
  const members = months;
  const grossDue = Math.round(chitValue / months);
  const commission = Math.round(chitValue * 0.05);

  const schedule: AuctionMonthRow[] = [];
  let totalInvested = 0;
  let totalDividends = 0;

  const maxCapEnd = Math.round(months * 0.4);

  for (let m = 1; m <= months; m++) {
    let discountPct = 5;
    if (months === 20 && defaultDiscountSchedule[m - 1] !== undefined) {
      discountPct = defaultDiscountSchedule[m - 1];
    } else {
      if (m === 1) {
        discountPct = 5;
      } else if (m <= maxCapEnd) {
        discountPct = 30;
      } else if (m === months) {
        discountPct = 5;
      } else {
        const t = (m - (maxCapEnd + 1)) / Math.max(1, (months - (maxCapEnd + 1)));
        discountPct = Math.round(28 - t * 23);
      }
    }

    const totalDiscount = Math.round(chitValue * (discountPct / 100));
    const payout = chitValue - totalDiscount;

    let dividend = 0;
    if (m === 1 || discountPct <= 5) {
      dividend = 0;
    } else {
      const divisibleDiscount = Math.max(0, totalDiscount - commission);
      dividend = Math.round(divisibleDiscount / members);
    }

    const netDue = grossDue - dividend;
    totalInvested += netDue;
    totalDividends += dividend;

    schedule.push({
      month: m,
      discountPct,
      totalDiscount,
      payout,
      commission,
      dividend,
      netDue,
    });
  }

  const netDues = schedule.map(r => r.netDue);
  const payouts = schedule.map(r => r.payout);

  return {
    chitValue,
    months,
    members,
    grossDue,
    commission,
    minNetDue: Math.min(...netDues),
    maxNetDue: Math.max(...netDues),
    minPayout: Math.min(...payouts),
    maxPayout: Math.max(...payouts),
    totalInvested,
    totalDividends,
    schedule,
  };
};

export interface RegularMonthRow {
  month: number;
  duePct: number;
  due: number;
  paymentPct: number;
  payment: number;
  isCompany: boolean;
  paymentDisplay: string;
  dividend: number;
  bidDiscountPct: number;
}

export interface RegularPlanDetails {
  chitValue: number;
  months: number;
  members: number;
  grossDue: number;
  firstMonthDue: number;
  minDue: number;
  maxDue: number;
  totalDue: number;
  minPayout: number;
  maxPayout: number;
  totalDividends: number;
  foremanCommission: number;
  schedule: RegularMonthRow[];
}

export const defaultRegularCategories = [
  { id: 1, value: 100000 },
  { id: 2, value: 200000 },
  { id: 3, value: 500000 },
  { id: 4, value: 1000000 },
];

export const fixedPlanTerms = [
  {
    id: 1,
    tamil: '1. பிரதிமாதம் 10/15 ம் தேதி மாலை 6.00 மணி முதல் 7.00 மணி வரை ஏலம் விடப்படும்.',
    english: '1. Auction/Draw is conducted on the 10th/15th of every month from 6:00 PM to 7:00 PM.',
  },
  {
    id: 2,
    tamil: '2. ஏலம் நடைபெற்று முடிந்து 3 நாட்களுக்குள் சீட்டுத்தொகையை கண்டிப்பாக செலுத்த வேண்டும்.',
    english: '2. Chit installment must be paid strictly within 3 days after auction completion.',
  },
  {
    id: 3,
    tamil: '3. தொடர்ந்து 3 மாதங்கள் சீட்டு கட்ட தவறினால் சீட்டிலிருந்து நீக்கப்படுவர், சீட்டு முடிந்தவுடன் கட்டிய பணம் வழங்கப்படும்.',
    english: '3. Members failing to pay chit installments for 3 consecutive months will be removed from the chit; paid amount refunded upon chit completion.',
  },
  {
    id: 4,
    tamil: '4. சீட்டு எடுத்தவருக்கு ஜாமீன்தாரரும் Co.Applicant-ம் முழுப் பொறுப்பு.',
    english: '4. The Guarantor and Co-Applicant bear full responsibility for the member receiving the prize money.',
  },
  {
    id: 5,
    tamil: '5. குலுக்கல் சீட்டு வாடிக்கையாளர்கள் குலுக்கல் நேரத்திற்கு முன்பாக சீட்டு தொகையை கண்டிப்பாக செலுத்த வேண்டும்.',
    english: '5. Lucky draw chit subscribers must pay their installment before the draw time.',
  },
  {
    id: 6,
    tamil: '6. சீட்டு எடுத்த நபர் ஜாமீன்தாரருடன் சேர்ந்து Co.Applicant உடன் வந்து, முத்திரைத்தாள் (பத்திரம்), அடையாள அட்டை நகல் வங்கி காசோலை (Cheque) இவைகளை சமர்ப்பித்து சீட்டு முடிந்து 10 நாட்களுக்குள் பணம் பெற்றுக் கொள்ளலாம்.',
    english: '6. Prized subscriber must visit with Guarantor & Co-Applicant, submit stamped bond, ID copies, and bank cheque, and receive prize amount within 10 days.',
  },
  {
    id: 7,
    tamil: '7. சீட்டு வேண்டுபவர்களை மட்டுமே குலுக்கலில் சேர்த்துக்கொள்ளப்படும். சீட்டு எடுத்த நபர் சீட்டு எடுத்த அடுத்த மாதத்திலிருந்து கீழ்கண்டவாறு பணம் செலுத்தவேண்டும்: 1,00,000 சீட்டுக்கு ரூ. 5,000 + 1,000/- = ரூ. 6,000; 2,00,000 சீட்டுக்கு ரூ. 10,000 + 2,000/- = ரூ. 12,000; 5,00,000 சீட்டுக்கு ரூ. 25,000 + 5,000/- = ரூ. 30,000; 10,00,000 சீட்டுக்கு ரூ. 50,000 + 10,000/- = ரூ. 60,000 கட்டவேண்டும்.',
    english: '7. Only members requesting the chit are included in draw. Prized subscriber must pay installment + 1% extra from next month: ₹1L: ₹6,000/mo, ₹2L: ₹12,000/mo, ₹5L: ₹30,000/mo, ₹10L: ₹60,000/mo.',
  },
];

export const regularPlanTerms = [
  {
    id: 1,
    tamil: '1. பிரதிமாதம் 10 /15 ம் தேதி மாலை 6.00 மணி முதல் 7.00 மணி வரை ஏலம் விடப்படும்.',
    english: '1. Auction is conducted on the 10th / 15th of every month from 6:00 PM to 7:00 PM.',
  },
  {
    id: 2,
    tamil: '2. ஏலம் நடைபெற்று முடிந்து 3 நாட்களுக்குள் சீட்டுத்தொகையை கண்டிப்பாக செலுத்த வேண்டும்.',
    english: '2. Chit installment must be paid strictly within 3 days after auction completion.',
  },
  {
    id: 3,
    tamil: '3. தொடர்ந்து 3 மாதங்கள் சீட்டு கட்ட தவறினால் சீட்டிலிருந்து நீக்கப்படுவர், சீட்டு முடிந்தவுடன் கட்டிய பணம் வழங்கப்படும்.',
    english: '3. Members failing to pay chit installments for 3 consecutive months will be removed from the chit; paid amount refunded upon chit completion.',
  },
  {
    id: 4,
    tamil: '4. சீட்டு எடுத்தவருக்கு ஜாமீன்தாரரும் Co.Applicant-ம் முழுப் பொறுப்பு.',
    english: '4. The Guarantor and Co-Applicant bear full responsibility for the member receiving the prize money.',
  },
  {
    id: 5,
    tamil: '5. குலுக்கல் சீட்டு வாடிக்கையாளர்கள் குலுக்கல் நேரத்திற்கு முன்பாக சீட்டுதொகையை கண்டிப்பாக செலுத்த வேண்டும்.',
    english: '5. Chit subscribers must pay the chit installment before the auction/draw time.',
  },
  {
    id: 6,
    tamil: '6. சீட்டு எடுத்த நபர் ஜாமீன்தாரருடன் சேர்ந்து Co.Applicant உடன் வந்து, முத்திரைத்தாள் (பத்திரம்/சீட்டுத் தொகைக்கு ஏற்றார் போல் நில பத்திர பதிவு அல்லது ஏதேனும் ஒரு உடைமை), அடையாள அட்டை நகல், வங்கி காசோலை (cheque) இவைகளை சமர்ப்பித்து சீட்டு முடிந்து 10 நாட்களுக்குள் பணம் பெற்றுக் கொள்ளலாம்.',
    english: '6. Prized subscriber must visit with Guarantor & Co-Applicant, submit stamped bond / property deed / security document, ID proofs, and signed cheques to receive payment within 10 days.',
  },
];

/**
 * Standard Jenista Chits 20 Months - 20 Members Regular Plan Schedule Ratio Map (Poster 2)
 * Month 1: 5.00% Due, COMPANY payout
 * Months 2-8: 3.75% Due, 70% Payout (30% bid discount)
 * Month 9: 3.85% Due, 72% Payout (28% bid discount)
 * Month 10: 3.95% Due, 74% Payout (26% bid discount)
 * Month 11: 4.05% Due, 76% Payout (24% bid discount)
 * Month 12: 4.15% Due, 78% Payout (22% bid discount)
 * Month 13: 4.25% Due, 80% Payout (20% bid discount)
 * Month 14: 4.35% Due, 82% Payout (18% bid discount)
 * Month 15: 4.50% Due, 85% Payout (15% bid discount)
 * Month 16: 4.60% Due, 87% Payout (13% bid discount)
 * Month 17: 4.70% Due, 89% Payout (11% bid discount)
 * Month 18: 4.80% Due, 91% Payout (9% bid discount)
 * Month 19: 4.90% Due, 93% Payout (7% bid discount)
 * Month 20: 5.00% Due, 95% Payout (5% bid discount / Foreman Comm)
 * Total Due: 84.35% (e.g. ₹84,350 for 1L)
 * Final Payment: 95.00% (e.g. ₹95,000 for 1L)
 */
export const regularScheduleRatioMatrix: { month: number; duePct: number; paymentPct: number; isCompany?: boolean }[] = [
  { month: 1, duePct: 0.05, paymentPct: 0, isCompany: true },
  { month: 2, duePct: 0.0375, paymentPct: 0.70 },
  { month: 3, duePct: 0.0375, paymentPct: 0.70 },
  { month: 4, duePct: 0.0375, paymentPct: 0.70 },
  { month: 5, duePct: 0.0375, paymentPct: 0.70 },
  { month: 6, duePct: 0.0375, paymentPct: 0.70 },
  { month: 7, duePct: 0.0375, paymentPct: 0.70 },
  { month: 8, duePct: 0.0375, paymentPct: 0.70 },
  { month: 9, duePct: 0.0385, paymentPct: 0.72 },
  { month: 10, duePct: 0.0395, paymentPct: 0.74 },
  { month: 11, duePct: 0.0405, paymentPct: 0.76 },
  { month: 12, duePct: 0.0415, paymentPct: 0.78 },
  { month: 13, duePct: 0.0425, paymentPct: 0.80 },
  { month: 14, duePct: 0.0435, paymentPct: 0.82 },
  { month: 15, duePct: 0.0450, paymentPct: 0.85 },
  { month: 16, duePct: 0.0460, paymentPct: 0.87 },
  { month: 17, duePct: 0.0470, paymentPct: 0.89 },
  { month: 18, duePct: 0.0480, paymentPct: 0.91 },
  { month: 19, duePct: 0.0490, paymentPct: 0.93 },
  { month: 20, duePct: 0.0500, paymentPct: 0.95 },
];

/**
 * Auto-calculates the complete schedule for a Regular Chit Plan (20, 25, or custom months).
 * - For 20 Months: uses the official Jenista Chits Standard Brochure poster ratio matrix.
 * - For 25 Months / custom: dynamically generates exact installments, dividends, and payouts
 *   with max 30% bid discount cap tapering to 5% foreman commission at the final month.
 */
export const calculateRegularPlanSchedule = (chitValue: number, months: number = 20): RegularPlanDetails => {
  const members = months;
  const grossDue = Math.round(chitValue / months);
  const foremanCommission = Math.round(chitValue * 0.05);

  let totalDue = 0;
  let totalDividends = 0;

  let schedule: RegularMonthRow[] = [];

  if (months === 20) {
    schedule = regularScheduleRatioMatrix.map((item) => {
      const due = Math.round(chitValue * item.duePct);
      const payment = Math.round(chitValue * item.paymentPct);
      const isCompany = !!item.isCompany;
      const paymentDisplay = isCompany ? 'COMPANY' : payment.toLocaleString('en-IN');
      
      const totalDiscount = isCompany ? foremanCommission : chitValue - payment;
      const bidDiscountPct = isCompany ? 0 : Math.round((totalDiscount / chitValue) * 100);
      const dividend = isCompany ? 0 : Math.max(0, grossDue - due);

      totalDue += due;
      totalDividends += dividend;

      return {
        month: item.month,
        duePct: item.duePct,
        due,
        paymentPct: item.paymentPct,
        payment,
        isCompany,
        paymentDisplay,
        dividend,
        bidDiscountPct,
      };
    });
  } else {
    // Dynamic calculation for 25 months or custom duration
    const maxCapEnd = Math.round(months * 0.4); // Months 2-10 for 25M
    for (let m = 1; m <= months; m++) {
      const isCompany = m === 1;

      let bidDiscountPct = 0;
      let totalDiscount = 0;
      let payment = 0;
      let paymentPct = 0;
      let dividend = 0;
      let due = grossDue;

      if (isCompany) {
        bidDiscountPct = 0;
        totalDiscount = foremanCommission;
        payment = 0;
        paymentPct = 0;
        dividend = 0;
        due = grossDue;
      } else if (m <= maxCapEnd) {
        bidDiscountPct = 30;
        totalDiscount = Math.round(chitValue * 0.30);
        payment = chitValue - totalDiscount;
        paymentPct = 0.70;
        const divisibleDiscount = Math.max(0, totalDiscount - foremanCommission);
        dividend = Math.round(divisibleDiscount / members);
        due = grossDue - dividend;
      } else if (m === months) {
        bidDiscountPct = 5;
        totalDiscount = foremanCommission;
        payment = chitValue - totalDiscount;
        paymentPct = 0.95;
        dividend = 0;
        due = grossDue;
      } else {
        const t = (m - (maxCapEnd + 1)) / Math.max(1, (months - (maxCapEnd + 1)));
        bidDiscountPct = Math.round(28 - t * 23);
        totalDiscount = Math.round(chitValue * (bidDiscountPct / 100));
        payment = chitValue - totalDiscount;
        paymentPct = Number((payment / chitValue).toFixed(4));
        const divisibleDiscount = Math.max(0, totalDiscount - foremanCommission);
        dividend = Math.round(divisibleDiscount / members);
        due = grossDue - dividend;
      }

      const duePct = Number((due / chitValue).toFixed(4));
      const paymentDisplay = isCompany ? 'COMPANY' : payment.toLocaleString('en-IN');

      totalDue += due;
      totalDividends += dividend;

      schedule.push({
        month: m,
        duePct,
        due,
        paymentPct,
        payment,
        isCompany,
        paymentDisplay,
        dividend,
        bidDiscountPct,
      });
    }
  }

  const dues = schedule.map(r => r.due);
  const eligiblePayouts = schedule.filter(r => !r.isCompany).map(r => r.payment);

  return {
    chitValue,
    months,
    members,
    grossDue,
    firstMonthDue: schedule[0]?.due || grossDue,
    minDue: Math.min(...dues),
    maxDue: Math.max(...dues),
    totalDue,
    minPayout: Math.min(...eligiblePayouts),
    maxPayout: Math.max(...eligiblePayouts),
    totalDividends,
    foremanCommission,
    schedule,
  };
};
