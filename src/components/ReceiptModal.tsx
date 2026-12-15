import { Printer, X } from 'lucide-react';
import { formatPkr } from '../lib/api';
import type { AppSettings, Sale } from '../types';

interface ReceiptModalProps {
  sale: Sale;
  previousBalancePaisas: number;
  settings: AppSettings;
  onClose: () => void;
}

export function ReceiptModal({ sale, previousBalancePaisas, settings, onClose }: ReceiptModalProps) {
  const totalCustomerBalancePaisas = previousBalancePaisas + sale.creditPaisas;
  const is58 = settings.receiptSize === '58mm';

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/50 p-4 no-print">
      <div className="bg-white border border-[#E2E8F0] rounded-lg shadow-xl max-h-[90vh] flex flex-col w-full max-w-md">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E2E8F0]">
          <div>
            <h3 className="text-sm font-semibold text-[#172B4D]">Thermal Receipt Preview</h3>
            <p className="text-xs text-[#64748B]">
              {settings.receiptSize} format · {settings.printerName}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Receipt
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-[#64748B] hover:text-[#172B4D] rounded hover:bg-[#F3F5F9] cursor-pointer"
              aria-label="Close receipt preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto p-6 bg-[#F3F5F9] flex justify-center">
          <div
            id="thermal-receipt-sheet"
            className={`bg-white text-black font-mono p-3 border border-[#E2E8F0] shadow-sm ${
              is58 ? 'w-[220px] text-[10px]' : 'w-[300px] text-[11px]'
            } leading-snug`}
          >
            <div className="text-center border-b border-dashed border-slate-400 pb-2 mb-2">
              {settings.pharmacyLogoUrl && (
                <div className="w-12 h-12 rounded-full overflow-hidden mx-auto mb-1.5">
                  <img
                    src={settings.pharmacyLogoUrl}
                    alt={settings.pharmacyName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover scale-[1.06]"
                  />
                </div>
              )}
              <div className="font-bold text-xs tracking-wide">{settings.pharmacyName}</div>
              <div className="text-[10px] leading-tight mt-0.5">{settings.pharmacyAddress}</div>
              {settings.pharmacyPhone && <div className="text-[10px]">Tel: {settings.pharmacyPhone}</div>}
            </div>

            <div className="space-y-0.5 border-b border-dashed border-slate-400 pb-1.5 mb-1.5 text-[10px]">
              <div className="flex justify-between">
                <span>Invoice:</span>
                <span className="font-bold">{sale.invoiceNo}</span>
              </div>
              <div className="flex justify-between">
                <span>Date:</span>
                <span>{new Date(sale.createdAt).toLocaleString('en-PK', { dateStyle: 'short', timeStyle: 'short' })}</span>
              </div>
              <div className="flex justify-between">
                <span>Customer:</span>
                <span className="truncate max-w-[160px] text-right">{sale.customerName}</span>
              </div>
              <div className="flex justify-between">
                <span>Old Balance:</span>
                <span className="text-right">{formatPkr(previousBalancePaisas)}</span>
              </div>
              <div className="flex justify-between">
                <span>Cashier:</span>
                <span className="truncate max-w-[160px] text-right">{sale.cashierName}</span>
              </div>
            </div>

            <table className="w-full border-b border-dashed border-slate-400 pb-1.5 mb-1.5">
              <thead>
                <tr className="border-b border-slate-300 text-left">
                  <th className="py-1 font-bold">Item</th>
                  <th className="py-1 text-right font-bold">Qty</th>
                  <th className="py-1 text-right font-bold">Rate</th>
                  <th className="py-1 text-right font-bold">Amt</th>
                </tr>
              </thead>
              <tbody>
                {(sale.items || []).map((it) => (
                  <tr key={it.id} className="align-top">
                    <td className="py-0.5 pr-1">
                      <div className="font-semibold leading-tight">{it.medicineName}</div>
                      <div className="text-[9px] text-slate-600">{it.unit}</div>
                    </td>
                    <td className="py-0.5 text-right tabular-nums">{it.qty}</td>
                    <td className="py-0.5 text-right tabular-nums">{(it.unitPricePaisas / 100).toFixed(0)}</td>
                    <td className="py-0.5 text-right tabular-nums font-semibold">{(it.lineTotalPaisas / 100).toFixed(0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="space-y-0.5 border-b border-dashed border-slate-400 pb-1.5 mb-1.5 tabular-nums">
              <div className="flex justify-between">
                <span>Subtotal:</span>
                <span>{formatPkr(sale.subtotalPaisas)}</span>
              </div>
              {sale.discountPaisas > 0 && (
                <div className="flex justify-between">
                  <span>Discount ({sale.discountPercent}%):</span>
                  <span>-{formatPkr(sale.discountPaisas)}</span>
                </div>
              )}
              {sale.taxPaisas > 0 && (
                <div className="flex justify-between">
                  <span>Tax:</span>
                  <span>{formatPkr(sale.taxPaisas)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-xs pt-0.5 border-t border-slate-300">
                <span>GRAND TOTAL:</span>
                <span>{formatPkr(sale.grandTotalPaisas)}</span>
              </div>
            </div>

            <div className="space-y-0.5 tabular-nums text-[10px]">
              <div className="flex justify-between">
                <span>Paid ({sale.paymentMethod}):</span>
                <span>{formatPkr(sale.paidPaisas)}</span>
              </div>
              {sale.changePaisas > 0 && (
                <div className="flex justify-between font-bold">
                  <span>Change Returned:</span>
                  <span>{formatPkr(sale.changePaisas)}</span>
                </div>
              )}
              {sale.creditPaisas > 0 && (
                <div className="flex justify-between">
                  <span>Udhar on This Bill:</span>
                  <span>{formatPkr(sale.creditPaisas)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold border-t border-dashed border-slate-400 pt-1 mt-1">
                <span>New Customer Balance:</span>
                <span>{formatPkr(totalCustomerBalancePaisas)}</span>
              </div>
            </div>

            <div className="text-center border-t border-dashed border-slate-400 mt-2 pt-2 text-[9px] text-slate-700">
              <div>Thank you for choosing {settings.pharmacyName}</div>
              <div>No return without original receipt within 7 days</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
