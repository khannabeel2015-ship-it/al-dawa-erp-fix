export type PurchasePricingMode = 'AUTO' | 'MANUAL';

export interface PurchaseLineAmountsInput {
  qty: number;
  bonusQty?: number;
  unitCostPaisas: number;
  pricingMode: PurchasePricingMode;
  discountPercent?: number;
  extraDiscountPercent?: number;
  manualDiscountPaisas?: number;
  taxPaisas?: number;
  gstPaisas?: number;
  addGstPaisas?: number;
}

export interface PurchaseLineAmounts {
  grossPaisas: number;
  discountPaisas: number;
  taxPaisas: number;
  gstPaisas: number;
  addGstPaisas: number;
  stockCostPaisas: number;
  lineTotalPaisas: number;
  receivedQty: number;
}

export function calculatePurchaseLineAmounts(input: PurchaseLineAmountsInput): PurchaseLineAmounts {
  const bonusQty = Number(input.bonusQty ?? 0);
  if (!Number.isSafeInteger(input.qty) || input.qty <= 0 || !Number.isSafeInteger(bonusQty) || bonusQty < 0 || !Number.isSafeInteger(input.qty + bonusQty)) {
    throw new Error('Purchase paid and bonus quantities must be whole numbers.');
  }
  const grossPaisas = input.qty * input.unitCostPaisas;
  if (!Number.isSafeInteger(grossPaisas) || grossPaisas < 0) {
    throw new Error('Purchase line gross amount is too large or invalid.');
  }

  const discountPercent = Number(input.discountPercent ?? 0);
  const extraDiscountPercent = Number(input.extraDiscountPercent ?? 0);
  const taxPaisas = Number(input.taxPaisas ?? 0);
  const gstPaisas = Number(input.gstPaisas ?? 0);
  const addGstPaisas = Number(input.addGstPaisas ?? 0);
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100 ||
      !Number.isFinite(extraDiscountPercent) || extraDiscountPercent < 0 || extraDiscountPercent > 100 ||
      !Number.isSafeInteger(taxPaisas) || taxPaisas < 0 || !Number.isSafeInteger(gstPaisas) || gstPaisas < 0 ||
      !Number.isSafeInteger(addGstPaisas) || addGstPaisas < 0) {
    throw new Error('Purchase line discount or tax is invalid.');
  }

  const firstDiscount = input.pricingMode === 'AUTO'
    ? Math.round(grossPaisas * (discountPercent / 100))
    : Number(input.manualDiscountPaisas ?? 0);
  const extraDiscount = input.pricingMode === 'AUTO'
    ? Math.round((grossPaisas - firstDiscount) * (extraDiscountPercent / 100))
    : 0;
  const discountPaisas = firstDiscount + extraDiscount;
  if (!Number.isSafeInteger(discountPaisas) || discountPaisas < 0 || discountPaisas > grossPaisas) {
    throw new Error('Purchase line discount cannot exceed its gross amount.');
  }

  const stockCostPaisas = grossPaisas - discountPaisas;
  const lineTotalPaisas = stockCostPaisas + taxPaisas + gstPaisas + addGstPaisas;
  if (!Number.isSafeInteger(lineTotalPaisas) || lineTotalPaisas < 0) {
    throw new Error('Purchase line total is invalid.');
  }
  return { grossPaisas, discountPaisas, taxPaisas, gstPaisas, addGstPaisas, stockCostPaisas, lineTotalPaisas, receivedQty: input.qty + bonusQty };
}
