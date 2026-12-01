import { AlertTriangle, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  Ingredient,
  MenuItem,
  PurchaseRecord,
  RecipeEntry,
  RestaurantSettings,
  StockMovement,
  Supplier,
} from '../types/pos';
import { apiFetch, subscribeCloudSync } from '../utils/api';
import { formatINR } from '../utils/export';

interface InventoryViewProps {
  settings: RestaurantSettings;
}

export function InventoryView({ settings }: InventoryViewProps) {
  const [subTab, setSubTab] = useState<'stock' | 'recipes' | 'purchases' | 'ledger'>('stock');
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [recipes, setRecipes] = useState<RecipeEntry[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);

  // Modals
  const [showAddIng, setShowAddIng] = useState(false);
  const [ingName, setIngName] = useState('');
  const [ingUnit, setIngUnit] = useState<'kg' | 'gram' | 'litre' | 'ml' | 'piece'>('kg');
  const [ingStock, setIngStock] = useState('');
  const [ingAlert, setIngAlert] = useState('5');
  const [ingCost, setIngCost] = useState('');
  const [ingExpiry, setIngExpiry] = useState('');
  const [ingSupplierId, setIngSupplierId] = useState('');

  const [adjustTarget, setAdjustTarget] = useState<Ingredient | null>(null);
  const [adjType, setAdjType] = useState<'Adjustment' | 'Wastage'>('Wastage');
  const [adjQty, setAdjQty] = useState('');
  const [adjNotes, setAdjNotes] = useState('');

  // Purchase form
  const [showPurchase, setShowPurchase] = useState(false);
  const [purSupplierId, setPurSupplierId] = useState('');
  const [purInvoice, setPurInvoice] = useState('');
  const [purDate, setPurDate] = useState(new Date().toISOString().slice(0, 10));
  const [purPaid, setPurPaid] = useState('');
  const [purMode, setPurMode] = useState('Cash');
  const [purIngId, setPurIngId] = useState('');
  const [purQty, setPurQty] = useState('');
  const [purCost, setPurCost] = useState('');

  // Recipe form
  const [recMenuId, setRecMenuId] = useState<number>(0);
  const [recPortion, setRecPortion] = useState<'Full' | 'Half'>('Full');
  const [recIngId, setRecIngId] = useState<number>(0);
  const [recQty, setRecQty] = useState('');

  const sym = settings.currency_symbol || '₹';

  const loadAll = async () => {
    const [ings, sups, menu, recs, purs, movs] = await Promise.all([
      apiFetch<Ingredient[]>('/api/ingredients'),
      apiFetch<Supplier[]>('/api/suppliers'),
      apiFetch<MenuItem[]>('/api/menu-items'),
      apiFetch<RecipeEntry[]>('/api/recipes'),
      apiFetch<PurchaseRecord[]>('/api/purchases'),
      apiFetch<StockMovement[]>('/api/stock-movements'),
    ]);
    setIngredients(ings);
    setSuppliers(sups);
    setMenuItems(menu);
    setRecipes(recs);
    setPurchases(purs);
    setMovements(movs);
    if (!recMenuId && menu.length > 0) setRecMenuId(menu[0].id);
    if (!recIngId && ings.length > 0) setRecIngId(ings[0].id);
  };

  useEffect(() => {
    void loadAll();
    return subscribeCloudSync(
      ['ingredients', 'suppliers', 'menu_items', 'recipes', 'purchases', 'stock_movements'],
      () => {
        void loadAll();
      }
    );
  }, []);

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/ingredients', {
      method: 'POST',
      body: JSON.stringify({
        name: ingName,
        unit: ingUnit,
        current_stock: Number(ingStock || 0),
        min_stock_alert: Number(ingAlert || 5),
        cost_per_unit: Number(ingCost || 0),
        expiry_date: ingExpiry || null,
        supplier_id: ingSupplierId ? Number(ingSupplierId) : null,
      }),
    });
    setShowAddIng(false);
    setIngName('');
    setIngStock('');
    await loadAll();
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    await apiFetch(`/api/ingredients/${adjustTarget.id}/adjust`, {
      method: 'POST',
      body: JSON.stringify({ movement_type: adjType, quantity: Number(adjQty), notes: adjNotes }),
    });
    setAdjustTarget(null);
    setAdjQty('');
    setAdjNotes('');
    await loadAll();
  };

  const handlePurchaseEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/purchases', {
      method: 'POST',
      body: JSON.stringify({
        supplier_id: Number(purSupplierId),
        invoice_no: purInvoice,
        purchase_date: purDate,
        paid_amount: Number(purPaid || 0),
        payment_mode: purMode,
        items: [{ ingredient_id: Number(purIngId), quantity: Number(purQty), unit_cost: Number(purCost) }],
      }),
    });
    setShowPurchase(false);
    setPurQty('');
    setPurCost('');
    await loadAll();
  };

  const handleAddRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/recipes', {
      method: 'POST',
      body: JSON.stringify({
        menu_item_id: recMenuId,
        portion: recPortion,
        ingredient_id: recIngId,
        quantity_required: Number(recQty),
      }),
    });
    setRecQty('');
    await loadAll();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Inventory, Purchases &amp; Recipes
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track raw materials, purchase entries, wastage, expiry alerts, and automatic recipe stock deductions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setPurSupplierId(String(suppliers[0]?.id || ''));
              setPurIngId(String(ingredients[0]?.id || ''));
              setShowPurchase(true);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            + Purchase Entry
          </button>
          <button
            onClick={() => setShowAddIng(true)}
            className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
          >
            <Plus className="h-3.5 w-3.5" /> Add Ingredient
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 w-fit dark:bg-slate-800">
        {(
          [
            ['stock', `Raw Material Stock (${ingredients.length})`],
            ['recipes', `Food Recipes (${recipes.length})`],
            ['purchases', `Purchase History (${purchases.length})`],
            ['ledger', 'Stock-In / Out Ledger'],
          ] as [typeof subTab, string][]
        ).map(([k, lbl]) => (
          <button
            key={k}
            onClick={() => setSubTab(k)}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              subTab === k
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {subTab === 'stock' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Ingredient</th>
                <th className="px-4 py-3 font-semibold text-right">Opening</th>
                <th className="px-4 py-3 font-semibold text-right">Closing / Current</th>
                <th className="px-4 py-3 font-semibold text-right">Min Alert</th>
                <th className="px-4 py-3 font-semibold text-right">Cost / Unit</th>
                <th className="px-4 py-3 font-semibold">Expiry</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
              {ingredients.map((ing) => {
                const isLow = ing.current_stock <= ing.min_stock_alert;
                return (
                  <tr key={ing.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        {isLow && <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />}
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">{ing.name}</div>
                          <div className="text-[11px] text-slate-500">{ing.supplier_name || 'No default supplier'}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600 dark:text-slate-300">
                      {ing.opening_stock} {ing.unit}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono font-bold ${isLow ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {ing.current_stock} {ing.unit}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-500">
                      {ing.min_stock_alert} {ing.unit}
                    </td>
                    <td className="px-4 py-3 text-right font-mono">{formatINR(ing.cost_per_unit, sym)}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{ing.expiry_date || '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => {
                          setAdjustTarget(ing);
                          setAdjType('Wastage');
                        }}
                        className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                      >
                        Adjust / Wastage
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'recipes' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <form
            onSubmit={handleAddRecipe}
            className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3 h-fit"
          >
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Map Recipe Ingredient
            </h2>
            <p className="text-xs text-slate-500">
              When a dish is billed, mapped ingredients are automatically deducted from inventory.
            </p>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Menu Dish</label>
              <select
                value={recMenuId}
                onChange={(e) => setRecMenuId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {menuItems.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Portion</label>
                <select
                  value={recPortion}
                  onChange={(e) => setRecPortion(e.target.value as 'Full' | 'Half')}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="Full">Full Portion</option>
                  <option value="Half">Half Portion</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">Ingredient</label>
                <select
                  value={recIngId}
                  onChange={(e) => setRecIngId(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {ingredients.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.unit})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Quantity Used per Serving
              </label>
              <input
                type="number"
                required
                step="0.001"
                min="0.001"
                value={recQty}
                onChange={(e) => setRecQty(e.target.value)}
                placeholder="e.g. 0.25 for 250g"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Add to Recipe
            </button>
          </form>

          <div className="lg:col-span-2 overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">Menu Item</th>
                  <th className="px-4 py-3 font-semibold">Portion</th>
                  <th className="px-4 py-3 font-semibold">Ingredient</th>
                  <th className="px-4 py-3 font-semibold text-right">Qty / Dish</th>
                  <th className="px-4 py-3 font-semibold text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recipes.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{r.menu_item_name}</td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{r.portion}</td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">{r.ingredient_name}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {r.quantity_required} {r.ingredient_unit}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/recipes/${r.id}`, { method: 'DELETE' });
                          await loadAll();
                        }}
                        className="text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'purchases' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Invoice No</th>
                <th className="px-4 py-3 font-semibold">Supplier</th>
                <th className="px-4 py-3 font-semibold">Mode</th>
                <th className="px-4 py-3 font-semibold text-right">Total</th>
                <th className="px-4 py-3 font-semibold text-right">Paid</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
              {purchases.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    No purchase entries recorded yet.
                  </td>
                </tr>
              ) : (
                purchases.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3">{p.purchase_date}</td>
                    <td className="px-4 py-3 font-mono">{p.invoice_no}</td>
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">{p.supplier_name}</td>
                    <td className="px-4 py-3">{p.payment_mode}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">{formatINR(p.total_amount, sym)}</td>
                    <td className="px-4 py-3 text-right font-mono">{formatINR(p.paid_amount, sym)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'ledger' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Timestamp</th>
                <th className="px-4 py-3 font-semibold">Ingredient</th>
                <th className="px-4 py-3 font-semibold">Type</th>
                <th className="px-4 py-3 font-semibold text-right">Qty Delta</th>
                <th className="px-4 py-3 font-semibold">Reference / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
              {movements.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                    No stock movements recorded yet.
                  </td>
                </tr>
              ) : (
                movements.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5 text-slate-500">{m.created_at}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{m.ingredient_name}</td>
                    <td className="px-4 py-2.5">{m.movement_type}</td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono font-semibold ${
                        m.quantity_delta >= 0 ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {m.quantity_delta >= 0 ? `+${m.quantity_delta}` : m.quantity_delta} {m.ingredient_unit}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500">
                      {m.reference_id} · {m.notes}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal: Add Ingredient */}
      {showAddIng && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleAddIngredient}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Add Raw Material / Ingredient</h3>
              <button type="button" onClick={() => setShowAddIng(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <input
              type="text"
              required
              value={ingName}
              onChange={(e) => setIngName(e.target.value)}
              placeholder="Ingredient Name"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={ingUnit}
                onChange={(e) => setIngUnit(e.target.value as typeof ingUnit)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="kg">Kilogram (kg)</option>
                <option value="gram">Gram (gram)</option>
                <option value="litre">Litre (litre)</option>
                <option value="ml">Millilitre (ml)</option>
                <option value="piece">Piece (piece)</option>
              </select>
              <input
                type="number"
                step="0.01"
                value={ingStock}
                onChange={(e) => setIngStock(e.target.value)}
                placeholder="Opening Stock"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.01"
                value={ingAlert}
                onChange={(e) => setIngAlert(e.target.value)}
                placeholder="Low Stock Alert Level"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <input
                type="number"
                step="0.01"
                value={ingCost}
                onChange={(e) => setIngCost(e.target.value)}
                placeholder="Cost per Unit (₹)"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={ingExpiry}
                onChange={(e) => setIngExpiry(e.target.value)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <select
                value={ingSupplierId}
                onChange={(e) => setIngSupplierId(e.target.value)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="">Default Supplier...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Save Ingredient
            </button>
          </form>
        </div>
      )}

      {/* Modal: Stock Adjustment / Wastage */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleAdjustStock}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {adjustTarget.name} ({adjustTarget.current_stock} {adjustTarget.unit})
              </h3>
              <button type="button" onClick={() => setAdjustTarget(null)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <select
              value={adjType}
              onChange={(e) => setAdjType(e.target.value as 'Adjustment' | 'Wastage')}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="Wastage">Record Wastage / Spoilage (-)</option>
              <option value="Adjustment">Manual Stock Adjustment (+/-)</option>
            </select>
            <input
              type="number"
              required
              step="0.01"
              value={adjQty}
              onChange={(e) => setAdjQty(e.target.value)}
              placeholder={`Quantity (${adjustTarget.unit})`}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="text"
              value={adjNotes}
              onChange={(e) => setAdjNotes(e.target.value)}
              placeholder="Reason / Notes"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Update Stock
            </button>
          </form>
        </div>
      )}

      {/* Modal: Purchase Entry */}
      {showPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handlePurchaseEntry}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Record Stock Purchase</h3>
              <button type="button" onClick={() => setShowPurchase(false)}>
                <X className="h-4 w-4 text-slate-400" />
              </button>
            </div>
            <select
              required
              value={purSupplierId}
              onChange={(e) => setPurSupplierId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={purInvoice}
                onChange={(e) => setPurInvoice(e.target.value)}
                placeholder="Supplier Invoice #"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <input
                type="date"
                value={purDate}
                onChange={(e) => setPurDate(e.target.value)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <select
              required
              value={purIngId}
              onChange={(e) => setPurIngId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {ingredients.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.unit})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                required
                step="0.01"
                value={purQty}
                onChange={(e) => setPurQty(e.target.value)}
                placeholder="Quantity Purchased"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <input
                type="number"
                required
                step="0.01"
                value={purCost}
                onChange={(e) => setPurCost(e.target.value)}
                placeholder="Rate / Unit (₹)"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.01"
                value={purPaid}
                onChange={(e) => setPurPaid(e.target.value)}
                placeholder="Paid Amount (₹)"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <select
                value={purMode}
                onChange={(e) => setPurMode(e.target.value)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Credit">On Credit</option>
              </select>
            </div>
            <button type="submit" className="w-full rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white">
              Save Purchase &amp; Update Stock
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
