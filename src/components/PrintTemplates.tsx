import { Printer, X } from 'lucide-react';
import { useState } from 'react';
import type { OrderItem, OrderRecord, RestaurantSettings } from '../types/pos';
import { exportToPdf, formatINR } from '../utils/export';

export type PrintDocumentMode = '80mm' | '58mm' | 'a4' | 'kot' | 'duplicate';

interface PrintModalProps {
  order: OrderRecord;
  settings: RestaurantSettings;
  initialMode?: PrintDocumentMode;
  kotNumberFilter?: number;
  stationFilter?: string;
  onClose: () => void;
}

export function PrintModal({
  order,
  settings,
  initialMode,
  kotNumberFilter,
  stationFilter,
  onClose,
}: PrintModalProps) {
  const [mode, setMode] = useState<PrintDocumentMode>(initialMode || settings.printer_type || '80mm');
  const [station, setStation] = useState<string>(stationFilter || 'All');

  const items: OrderItem[] = (order.items || []).filter((it) => {
    if (it.kot_status === 'Cancelled') return false;
    if (mode === 'kot') {
      if (kotNumberFilter && it.kot_number !== kotNumberFilter) return false;
      if (station !== 'All' && it.printer_station !== station) return false;
    }
    return true;
  });

  const handleDownloadA4Pdf = () => {
    const rows = items.map((it, idx) => [
      idx + 1,
      `${it.item_name}${it.portion !== 'Full' ? ` (${it.portion})` : ''}`,
      it.quantity,
      it.unit_price.toFixed(2),
      it.discount_amount.toFixed(2),
      `${it.gst_rate}%`,
      it.line_total.toFixed(2),
    ]);
    exportToPdf(
      `Invoice-${order.bill_number}`,
      `${settings.restaurant_name} — Tax Invoice`,
      `Bill No: ${order.bill_number} | Date: ${order.created_at} | GSTIN: ${settings.gstin || 'N/A'} | Total: ${formatINR(order.grand_total, settings.currency_symbol)}`,
      ['#', 'Item', 'Qty', 'Rate', 'Disc', 'GST', 'Amount'],
      rows
    );
  };

  const widthClass =
    mode === '58mm' ? 'w-[240px] text-[11px]' : mode === '80mm' || mode === 'kot' || mode === 'duplicate' ? 'w-[320px] text-[12px]' : 'w-full max-w-[760px] text-sm';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Modal Toolbar (no-print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 mr-2">
              Print Format
            </span>
            {(
              [
                ['80mm', '80mm Thermal'],
                ['58mm', '58mm Thermal'],
                ['a4', 'A4 GST Invoice'],
                ['duplicate', 'Duplicate Bill'],
                ['kot', 'Kitchen KOT'],
              ] as [PrintDocumentMode, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setMode(k)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === k
                    ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
            {mode === 'kot' && (
              <select
                value={station}
                onChange={(e) => setStation(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="All">All Stations</option>
                <option value="Kitchen">Kitchen ({settings.kitchen_printer})</option>
                <option value="Drinks">Drinks ({settings.bar_printer})</option>
                <option value="Counter">Counter ({settings.counter_printer})</option>
              </select>
            )}
          </div>
          <div className="flex items-center gap-2">
            {mode === 'a4' && (
              <button
                onClick={handleDownloadA4Pdf}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Save A4 PDF
              </button>
            )}
            <button
              onClick={() => window.print()}
              className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5" />
              Print Now
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close print preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Document Preview */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-6 dark:bg-slate-950">
          <div
            id="pos-print-root"
            className={`mx-auto bg-white p-5 text-slate-950 shadow-sm ${widthClass} ${
              mode === 'a4' ? 'rounded-md border border-slate-200 p-8' : 'font-mono'
            }`}
          >
            {mode === 'kot' ? (
              <div>
                <div className="border-b-2 border-dashed border-slate-900 pb-2 text-center">
                  <div className="text-sm font-bold tracking-wide">KITCHEN ORDER TICKET</div>
                  <div className="text-xs font-semibold">
                    {station === 'All' ? 'ALL STATIONS' : `${station.toUpperCase()} STATION`}
                    {kotNumberFilter ? ` · KOT #${kotNumberFilter}` : ''}
                  </div>
                </div>
                <div className="my-2 space-y-0.5 border-b border-dashed border-slate-400 pb-2 text-[11px]">
                  <div className="flex justify-between">
                    <span>Bill: {order.bill_number}</span>
                    <span>{order.order_type}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{order.table_name ? `Table: ${order.table_name}` : 'Counter Order'}</span>
                    <span>{order.created_at.slice(11, 16)}</span>
                  </div>
                  <div>Steward/Cashier: {order.staff_name || 'Staff'}</div>
                </div>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-900 text-[11px]">
                      <th className="py-1">Item</th>
                      <th className="py-1 text-right">Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dashed divide-slate-300">
                    {items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-1.5 pr-2">
                          <div className="font-bold">
                            {it.item_name} {it.portion !== 'Full' ? `(${it.portion})` : ''}
                          </div>
                          {it.variant_name && <div className="text-[10px]">Var: {it.variant_name}</div>}
                          {it.notes && <div className="text-[10px] font-semibold">Note: {it.notes}</div>}
                        </td>
                        <td className="py-1.5 text-right text-sm font-bold tabular-nums">{it.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-3 border-t border-dashed border-slate-400 pt-2 text-center text-[10px]">
                  Printed at {new Date().toLocaleTimeString('en-IN')}
                </div>
              </div>
            ) : mode === 'a4' ? (
              <div className="space-y-6">
                <div className="flex items-start justify-between border-b border-slate-300 pb-5">
                  <div className="flex items-start gap-4">
                    {settings.show_logo_on_bill === 1 && settings.logo_url && (
                      <img
                        src={settings.logo_url}
                        alt={settings.restaurant_name}
                        referrerPolicy="no-referrer"
                        className="h-16 w-16 rounded-lg object-cover border border-slate-200"
                      />
                    )}
                    <div>
                      <h1 className="font-display text-2xl font-bold text-slate-900">{settings.restaurant_name}</h1>
                      {settings.show_address_on_bill === 1 && (
                        <p className="text-xs text-slate-600 max-w-sm mt-1">{settings.address}</p>
                      )}
                      <p className="text-xs text-slate-600 mt-0.5">Ph: {settings.phone}</p>
                      {settings.show_gstin_on_bill === 1 && settings.gstin && (
                        <p className="text-xs font-semibold text-slate-800 mt-0.5">GSTIN: {settings.gstin}</p>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-bold tracking-tight text-slate-900">TAX INVOICE</div>
                    <div className="mt-1 font-mono text-xs text-slate-700">Bill No: {order.bill_number}</div>
                    <div className="font-mono text-xs text-slate-600">Date: {order.created_at}</div>
                    <div className="mt-1 text-xs font-medium text-slate-700">
                      {order.order_type} {order.table_name ? `· Table ${order.table_name}` : ''}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 rounded-lg bg-slate-50 p-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-700">Billed To</div>
                    <div className="mt-0.5 text-slate-900 font-medium">{order.customer_name || 'Walk-in Guest'}</div>
                    {order.customer_phone && <div className="text-slate-600">Ph: {order.customer_phone}</div>}
                    {order.delivery_address && <div className="text-slate-600">Addr: {order.delivery_address}</div>}
                  </div>
                  <div className="text-right">
                    <div className="font-semibold text-slate-700">Cashier &amp; Status</div>
                    <div className="mt-0.5 text-slate-900">Cashier: {order.staff_name || 'Staff'}</div>
                    <div className="text-slate-600">Payment: {order.payment_status}</div>
                  </div>
                </div>

                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-y border-slate-300 bg-slate-100 text-left font-semibold text-slate-800">
                      <th className="py-2 px-2">#</th>
                      <th className="py-2 px-2">Description</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Rate</th>
                      <th className="py-2 px-2 text-right">Disc</th>
                      <th className="py-2 px-2 text-right">GST</th>
                      <th className="py-2 px-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 tabular-nums">
                    {items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-2">{idx + 1}</td>
                        <td className="py-2 px-2">
                          <div className="font-medium text-slate-900">
                            {it.item_name} {it.portion !== 'Full' ? `(${it.portion})` : ''}
                          </div>
                          {it.variant_name && <div className="text-[11px] text-slate-500">{it.variant_name}</div>}
                        </td>
                        <td className="py-2 px-2 text-right">{it.quantity}</td>
                        <td className="py-2 px-2 text-right">{it.unit_price.toFixed(2)}</td>
                        <td className="py-2 px-2 text-right">{it.discount_amount.toFixed(2)}</td>
                        <td className="py-2 px-2 text-right">{it.gst_rate}%</td>
                        <td className="py-2 px-2 text-right font-semibold">{it.line_total.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="flex justify-between border-t border-slate-300 pt-4">
                  <div className="w-1/2 pr-6 text-xs">
                    {settings.show_payment_breakup === 1 && order.payments && order.payments.length > 0 && (
                      <div>
                        <div className="font-semibold text-slate-800 mb-1">Payment Breakup</div>
                        {order.payments.map((p, i) => (
                          <div key={i} className="flex justify-between py-0.5 text-slate-600">
                            <span>
                              {p.payment_mode}
                              {p.reference_no ? ` (${p.reference_no})` : ''}
                            </span>
                            <span className="tabular-nums font-medium">{formatINR(p.amount, settings.currency_symbol)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="w-64 space-y-1 text-xs tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Subtotal</span>
                      <span>{formatINR(order.subtotal, settings.currency_symbol)}</span>
                    </div>
                    {(order.item_discount_total + order.bill_discount_amount) > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>Total Discount</span>
                        <span>-{formatINR(order.item_discount_total + order.bill_discount_amount, settings.currency_symbol)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-slate-600">Taxable Value</span>
                      <span>{formatINR(order.taxable_amount, settings.currency_symbol)}</span>
                    </div>
                    {order.igst_amount > 0 ? (
                      <div className="flex justify-between">
                        <span className="text-slate-600">IGST</span>
                        <span>{formatINR(order.igst_amount, settings.currency_symbol)}</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between">
                          <span className="text-slate-600">CGST</span>
                          <span>{formatINR(order.cgst_amount, settings.currency_symbol)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600">SGST</span>
                          <span>{formatINR(order.sgst_amount, settings.currency_symbol)}</span>
                        </div>
                      </>
                    )}
                    <div className="flex justify-between border-t border-slate-300 pt-2 text-base font-bold text-slate-900">
                      <span>Grand Total</span>
                      <span>{formatINR(order.grand_total, settings.currency_symbol)}</span>
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-200 pt-4 text-center text-xs text-slate-600">
                  {settings.bill_footer}
                </div>
              </div>
            ) : (
              /* 58mm / 80mm / Duplicate Thermal Receipt */
              <div>
                <div className="text-center border-b border-dashed border-slate-800 pb-2">
                  {mode === 'duplicate' && (
                    <div className="mb-1 border border-slate-900 py-0.5 text-[10px] font-bold">
                      DUPLICATE CUSTOMER COPY
                    </div>
                  )}
                  {settings.show_logo_on_bill === 1 && settings.logo_url && (
                    <img
                      src={settings.logo_url}
                      alt={settings.restaurant_name}
                      referrerPolicy="no-referrer"
                      className="mx-auto mb-1.5 h-12 w-12 rounded-full object-cover"
                    />
                  )}
                  <div className="text-sm font-bold">{settings.restaurant_name}</div>
                  {settings.show_address_on_bill === 1 && <div className="text-[10px] leading-tight mt-0.5">{settings.address}</div>}
                  <div className="text-[10px] mt-0.5">Ph: {settings.phone}</div>
                  {settings.show_gstin_on_bill === 1 && settings.gstin && (
                    <div className="text-[10px] font-semibold">GSTIN: {settings.gstin}</div>
                  )}
                </div>

                <div className="my-2 border-b border-dashed border-slate-500 pb-2 text-[10px] space-y-0.5">
                  <div className="flex justify-between">
                    <span>Bill: {order.bill_number}</span>
                    <span>{order.order_type}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Date: {order.created_at.slice(0, 16)}</span>
                    <span>{order.table_name ? `Tbl: ${order.table_name}` : ''}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Cashier: {order.staff_name || 'Staff'}</span>
                    <span>{order.customer_name ? order.customer_name : 'Walk-in'}</span>
                  </div>
                </div>

                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-800">
                      <th className="py-1">Item</th>
                      <th className="py-1 text-right">Qty</th>
                      <th className="py-1 text-right">Rate</th>
                      <th className="py-1 text-right">Amt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dotted divide-slate-300 tabular-nums">
                    {items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-1 pr-1">
                          <div>
                            {it.item_name}
                            {it.portion !== 'Full' ? ` (${it.portion})` : ''}
                          </div>
                          {it.discount_amount > 0 && (
                            <div className="text-[9px]">Disc: -{it.discount_amount.toFixed(2)}</div>
                          )}
                        </td>
                        <td className="py-1 text-right">{it.quantity}</td>
                        <td className="py-1 text-right">{it.unit_price.toFixed(0)}</td>
                        <td className="py-1 text-right font-semibold">{it.line_total.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="mt-2 border-t border-dashed border-slate-800 pt-2 text-[11px] space-y-0.5 tabular-nums">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>{formatINR(order.subtotal, settings.currency_symbol)}</span>
                  </div>
                  {(order.item_discount_total + order.bill_discount_amount) > 0 && (
                    <div className="flex justify-between">
                      <span>Discount</span>
                      <span>-{formatINR(order.item_discount_total + order.bill_discount_amount, settings.currency_symbol)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-[10px]">
                    <span>Taxable Value</span>
                    <span>{formatINR(order.taxable_amount, settings.currency_symbol)}</span>
                  </div>
                  {order.igst_amount > 0 ? (
                    <div className="flex justify-between text-[10px]">
                      <span>IGST</span>
                      <span>{formatINR(order.igst_amount, settings.currency_symbol)}</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-between text-[10px]">
                        <span>CGST</span>
                        <span>{formatINR(order.cgst_amount, settings.currency_symbol)}</span>
                      </div>
                      <div className="flex justify-between text-[10px]">
                        <span>SGST</span>
                        <span>{formatINR(order.sgst_amount, settings.currency_symbol)}</span>
                      </div>
                    </>
                  )}
                  {order.round_off !== 0 && (
                    <div className="flex justify-between text-[10px]">
                      <span>Round Off</span>
                      <span>{order.round_off.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-900 pt-1 text-sm font-bold">
                    <span>NET PAYABLE</span>
                    <span>{formatINR(order.grand_total, settings.currency_symbol)}</span>
                  </div>
                </div>

                {settings.show_payment_breakup === 1 && order.payments && order.payments.length > 0 && (
                  <div className="mt-2 border-t border-dashed border-slate-400 pt-1.5 text-[10px] tabular-nums">
                    <div className="font-semibold">Payment Details ({order.payment_status}):</div>
                    {order.payments.map((p, i) => (
                      <div key={i} className="flex justify-between">
                        <span>{p.payment_mode}</span>
                        <span>{formatINR(p.amount, settings.currency_symbol)}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-3 border-t border-dashed border-slate-800 pt-2 text-center text-[10px]">
                  {settings.bill_footer}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
