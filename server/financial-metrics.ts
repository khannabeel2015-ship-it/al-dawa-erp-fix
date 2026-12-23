export interface ProfitCalculationInput {
  salesSubtotalPaisas: number;
  salesDiscountPaisas: number;
  returnedNetSalesPaisas: number;
  salesCogsPaisas: number;
  reversedCogsPaisas: number;
}

export interface ProfitCalculationResult {
  netSalesPaisas: number;
  netCogsPaisas: number;
  grossProfitPaisas: number;
}

export function calculateProfitSummary(input: ProfitCalculationInput): ProfitCalculationResult {
  const values = Object.values(input);
  if (values.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error('Profit calculation inputs must be non-negative whole-number paisas.');
  }

  const netSalesPaisas = input.salesSubtotalPaisas - input.salesDiscountPaisas - input.returnedNetSalesPaisas;
  const netCogsPaisas = input.salesCogsPaisas - input.reversedCogsPaisas;
  if (netSalesPaisas < 0 || netCogsPaisas < 0) {
    throw new Error('Profit calculation contains returns or discounts greater than the original sales.');
  }

  return {
    netSalesPaisas,
    netCogsPaisas,
    grossProfitPaisas: netSalesPaisas - netCogsPaisas,
  };
}
